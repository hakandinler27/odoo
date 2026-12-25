// Kasayı git ile eşitleme. Sistemdeki `git` çalıştırılır (kabuk yok, argümanlar dizi olarak);
// kimlik doğrulama tümüyle git'in kendi ayarlarına bırakılır, uygulama parola/anahtar saklamaz.
// Yıkıcı komutlar (reset --hard, clean, push --force, checkout -- .) hiçbir yerde kullanılmaz.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  classifyGitError,
  commitMessage,
  conflictCopyName,
  DEFAULT_GITIGNORE,
  describeResult,
  maskRemoteUrl,
  parseStatus,
  shortenStderr,
  validateRemoteUrl,
} from '../shared/gitsync.js';
import { mergeStores } from '../shared/cards.js';
import { L } from '../shared/i18n.js';

const LOCAL_TIMEOUT = 30_000;
const NETWORK_TIMEOUT = 120_000;
const CARDS_FILE = '.defter/cards.json';
const STATE_FILE = 'defter-sync.json'; // .git/ içinde durur; depoya girmez.

/** Git for Windows'un olağan kurulum yerleri (PATH'te yoksa denenir). */
function windowsCandidates(env = process.env) {
  const dirs = [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')];
  return [...new Set(dirs.filter(Boolean))].flatMap((d) => [path.join(d, 'Git', 'cmd', 'git.exe'), path.join(d, 'Git', 'bin', 'git.exe')]);
}

function run(file, args, { cwd, timeout = LOCAL_TIMEOUT, env, buffer = false } = {}) {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { cwd, timeout, env, windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: buffer ? 'buffer' : 'utf8' },
      (err, stdout, stderr) => {
        const missing = err?.code === 'ENOENT';
        resolve({
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout,
          stderr: String(stderr ?? '') || (err && !missing && typeof err.code !== 'number' ? String(err.message) : ''),
          timedOut: !!err?.killed,
          missing,
        });
      },
    );
    child.stdin?.end(); // Git hiçbir zaman girdi bekleyip asılı kalmasın.
  });
}

/** Durum dosyasındaki son sonuç; sayıları saklanmışsa ileti geçerli dilde yeniden kurulur. */
function savedResult(saved) {
  if (!saved) return null;
  const { counts: c, ...result } = saved;
  if (c) result.message = describeResult({ ...c, outcome: saved.outcome, files: { length: c.files }, conflicts: { length: c.conflicts } });
  return result;
}

/** Bir kasanın git işlemleri. Değiştiren işlemler tek bir kilit ardında sırayla değil, "meşgulse reddet" kuralıyla çalışır. */
export class GitSync {
  #git = null;
  #busy = false;

  /**
   * @param {string} root kasa kökü
   * @param {{gitPath?: string, allowLocal?: boolean, now?: () => Date,
   *   flush?: (block: boolean) => Promise<void>, merged?: (files: string[]) => Promise<void>,
   *   onState?: (busy: boolean) => void, otherMethod?: () => Promise<boolean>}} [opts]
   *   otherMethod: kasa GitHub yöntemiyle eşitleniyorsa true; o zaman bu yöntem hiçbir şey değiştirmez.
   *   flush: açık notları kaydettirir; block=true ise birleştirme bitene kadar düzenleme de durdurulur.
   *   merged: birleştirme bitti (files: değişen dosyalar; başarısızsa boş); düzenleme yeniden açılır.
   */
  constructor(root, opts = {}) {
    this.root = path.resolve(root);
    this.opts = opts;
    this.now = opts.now ?? (() => new Date());
  }

  get allowLocal() {
    return this.opts.allowLocal ?? process.env.DEFTER_GIT_ALLOW_LOCAL === '1';
  }

  /** Git'in yolu; kurulu değilse null. Olumsuz sonuç saklanmaz (kullanıcı bu arada kurmuş olabilir). */
  async findGit() {
    if (this.#git) return this.#git;
    const wanted = this.opts.gitPath ?? process.env.DEFTER_GIT;
    const candidates = wanted ? [wanted] : ['git', ...(process.platform === 'win32' ? windowsCandidates() : [])];
    for (const file of candidates) {
      const res = await run(file, ['--version'], { timeout: 10_000 });
      if (res.code === 0 && /git version/i.test(res.stdout)) return (this.#git = file);
    }
    return null;
  }

  #env() {
    return {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0', // Parola sormak için uçbirimi bekleyip asılı kalmasın.
      GIT_OPTIONAL_LOCKS: '0',
      // Üst klasör bir depo olsa bile yalnız kasanın kendi deposu kullanılır.
      GIT_CEILING_DIRECTORIES: path.dirname(this.root),
      // Hata iletileri sınıflandırılabilsin diye İngilizce.
      LC_ALL: 'C',
      LANGUAGE: 'C',
    };
  }

  /** git çalıştırır; hata fırlatmaz, {code, stdout, stderr, timedOut} döndürür. */
  async git(args, opts = {}) {
    const file = await this.findGit();
    if (!file) return { code: 127, stdout: '', stderr: L('git bulunamadı'), timedOut: false, missing: true };
    return run(file, ['-c', 'core.quotepath=false', ...args], { cwd: this.root, env: this.#env(), ...opts });
  }

  async #out(args) {
    const res = await this.git(args);
    return res.code === 0 ? String(res.stdout).trim() : '';
  }

  async #isRepo() {
    // --show-cdup boşsa kasa deponun köküdür (bir üst deponun alt klasörü değil).
    const res = await this.git(['rev-parse', '--is-inside-work-tree', '--show-cdup']);
    return res.code === 0 && res.stdout.trim() === 'true';
  }

  async #gitPath(name) {
    const rel = await this.#out(['rev-parse', '--git-path', name]);
    return rel ? path.resolve(this.root, rel) : null;
  }

  async #exists(name) {
    const p = await this.#gitPath(name);
    return !!p && fs.access(p).then(() => true, () => false);
  }

  async #readState() {
    try {
      return JSON.parse(await fs.readFile(await this.#gitPath(STATE_FILE), 'utf8'));
    } catch {
      return {};
    }
  }

  async #writeState(result) {
    try {
      const prev = await this.#readState();
      const ok = result.outcome === 'synced' || result.outcome === 'up-to-date';
      // Sayılar da saklanır: ileti gösterilirken geçerli dilde yeniden kurulur (status).
      const counts = { committed: result.committed, pushed: result.pushed, pulled: result.pulled, files: result.files.length, conflicts: result.conflicts.length, merging: !!result.merging };
      const next = { lastSync: ok ? this.now().toISOString() : (prev.lastSync ?? null), lastResult: { outcome: result.outcome, message: result.message, at: this.now().toISOString(), counts } };
      await fs.writeFile(await this.#gitPath(STATE_FILE), JSON.stringify(next));
    } catch {
      // Durum dosyası yazılamasa da eşitleme sonucu geçerlidir.
    }
  }

  /** Değiştiren işlemler aynı anda çalışmaz; ikinci çağrı beklemeden "busy" alır. */
  async #locked(fn) {
    if (this.#busy) return this.#result({ outcome: 'busy' });
    this.#busy = true;
    this.opts.onState?.(true);
    try {
      if (await this.opts.otherMethod?.()) return this.#result({ outcome: 'other-method' });
      return await fn();
    } finally {
      this.#busy = false;
      this.opts.onState?.(false);
    }
  }

  get busy() {
    return this.#busy;
  }

  #result(r, raw = '') {
    const res = { committed: 0, pushed: 0, pulled: 0, files: [], conflicts: [], ...r };
    res.ok = ['synced', 'up-to-date', 'aborted', 'done'].includes(res.outcome);
    res.detail = shortenStderr(raw);
    res.message = res.message ?? describeResult(res);
    return res;
  }

  /** Başarısız git çağrısını sonuca çevirir. */
  #failure(res, extra = {}) {
    return this.#result({ outcome: classifyGitError(res.stderr + '\n' + res.stdout, res), ...extra }, res.stderr || String(res.stdout));
  }

  // ---------- Durum ----------

  async status() {
    const base = {
      git: false, repo: false, blocked: false, busy: this.#busy, branch: null, detached: false, unborn: false, remote: null, upstream: null,
      ahead: null, behind: null, changed: 0, files: [], conflicts: [], merging: false, rebasing: false, lastSync: null, lastResult: null,
    };
    base.blocked = !!(await this.opts.otherMethod?.());
    if (!(await this.findGit())) return base;
    base.git = true;
    if (!(await this.#isRepo())) return base;
    const res = await this.git(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
    if (res.code !== 0) return { ...base, repo: true, error: shortenStderr(res.stderr) };
    const st = parseStatus(res.stdout);
    const remoteName = await this.#remoteName(st.branch);
    const url = remoteName ? await this.#out(['config', '--get', `remote.${remoteName}.url`]) : '';
    const state = await this.#readState();
    return {
      ...base,
      repo: true,
      branch: st.branch,
      detached: st.detached,
      unborn: st.unborn,
      remote: url ? maskRemoteUrl(url) : null,
      upstream: st.upstream,
      ahead: st.ahead,
      behind: st.behind,
      changed: st.files.length,
      files: st.files.slice(0, 200),
      conflicts: st.conflicts,
      merging: await this.#exists('MERGE_HEAD'),
      rebasing: (await this.#exists('rebase-merge')) || (await this.#exists('rebase-apply')),
      lastSync: state.lastSync ?? null,
      lastResult: savedResult(state.lastResult),
    };
  }

  /** Dalın izlediği uzak depo; yoksa "origin" (tanımlıysa). */
  async #remoteName(branch) {
    const tracked = branch ? await this.#out(['config', '--get', `branch.${branch}.remote`]) : '';
    if (tracked && tracked !== '.') return tracked;
    return (await this.#out(['config', '--get', 'remote.origin.url'])) ? 'origin' : null;
  }

  // ---------- Kurulum ----------

  /** Kasayı depoya çevirir: git init, (yoksa) .gitignore ve ilk kayıt. Zaten depoysa dokunmaz. */
  init() {
    return this.#locked(async () => {
      if (!(await this.findGit())) return this.#result({ outcome: 'no-git' });
      if (await this.#isRepo()) return this.#result({ outcome: 'done', message: L('Bu kasa zaten bir git deposu.') });
      let res = await this.git(['init']);
      if (res.code !== 0) return this.#failure(res);
      await this.git(['symbolic-ref', 'HEAD', 'refs/heads/main']);
      // Notlar her makinede bayt bayt aynı kalsın (Windows'ta satır sonu çevirisi yapılmasın).
      await this.git(['config', 'core.autocrlf', 'false']);
      const ignore = path.join(this.root, '.gitignore');
      await fs.writeFile(ignore, DEFAULT_GITIGNORE, { flag: 'wx' }).catch((err) => {
        if (err.code !== 'EEXIST') throw err;
      });
      await this.#ensureIdentity();
      res = await this.git(['add', '-A']);
      if (res.code !== 0) return this.#failure(res);
      res = await this.git(['commit', '--allow-empty', '-m', 'Onedaisy Note: ilk kayıt']); // i18n-ignore (depoda saklanır)
      if (res.code !== 0) return this.#failure(res);
      return this.#result({ outcome: 'done', message: L('Depo başlatıldı ve ilk kayıt yapıldı.') });
    });
  }

  /** user.name / user.email hiç ayarlı değilse yalnız bu depo için varsayılan yazar. */
  async #ensureIdentity() {
    if (!(await this.#out(['config', '--get', 'user.name']))) await this.git(['config', 'user.name', 'Onedaisy Note']);
    if (!(await this.#out(['config', '--get', 'user.email']))) await this.git(['config', 'user.email', 'defter@localhost']);
  }

  /** origin adresini ayarlar (boş metin: kaldırır). Adres doğrulanır ve git'e `--` ardından verilir. */
  setRemote(url) {
    return this.#locked(async () => {
      if (!(await this.findGit())) return this.#result({ outcome: 'no-git' });
      if (!(await this.#isRepo())) return this.#result({ outcome: 'no-repo' });
      const has = !!(await this.#out(['config', '--get', 'remote.origin.url']));
      if (typeof url === 'string' && !url.trim()) {
        if (!has) return this.#result({ outcome: 'done', message: L('Uzak depo adresi yok.') });
        const res = await this.git(['remote', 'remove', 'origin']);
        return res.code === 0 ? this.#result({ outcome: 'done', message: L('Uzak depo adresi kaldırıldı.') }) : this.#failure(res);
      }
      const check = validateRemoteUrl(url, { allowLocal: this.allowLocal });
      if (!check.ok) return this.#result({ outcome: 'invalid', error: check.error });
      const res = await this.git(has ? ['remote', 'set-url', '--', 'origin', check.url] : ['remote', 'add', '--', 'origin', check.url]);
      return res.code === 0 ? this.#result({ outcome: 'done', message: L('Uzak depo adresi kaydedildi.') }) : this.#failure(res);
    });
  }

  // ---------- Eşitleme ----------

  /** Çalışma ağacındaki her değişikliği kaydeder; kaydedilen dosya sayısını döndürür (hata: git sonucu). */
  async #commitAll() {
    let res = await this.git(['add', '-A']);
    if (res.code !== 0) return res;
    res = await this.git(['diff', '--cached', '--name-only', '-z']);
    if (res.code !== 0) return res;
    const count = res.stdout.split('\0').filter(Boolean).length;
    if (!count) return 0;
    await this.#ensureIdentity();
    res = await this.git(['commit', '-m', commitMessage(count, this.now())]);
    return res.code === 0 ? count : res;
  }

  async #head() {
    return (await this.#out(['rev-parse', '-q', '--verify', 'HEAD'])) || null;
  }

  /** Eşitlemeye başlamadan önceki denetimler; sorun varsa sonuç, yoksa {st} döner. */
  async #precheck() {
    if (!(await this.findGit())) return { stop: this.#result({ outcome: 'no-git' }) };
    if (!(await this.#isRepo())) return { stop: this.#result({ outcome: 'no-repo' }) };
    const res = await this.git(['status', '--porcelain=v2', '--branch', '-z']);
    if (res.code !== 0) return { stop: this.#failure(res) };
    const st = parseStatus(res.stdout);
    if ((await this.#exists('rebase-merge')) || (await this.#exists('rebase-apply'))) return { stop: this.#result({ outcome: 'rebase' }) };
    if (st.detached || !st.branch) return { stop: this.#result({ outcome: 'detached' }) };
    return { st };
  }

  /**
   * Kaydet -> getir -> birleştir -> gönder. Çakışma çıkarsa birleştirme hemen geri alınır
   * (kasa eşitleme öncesindeki haliyle kalır) ve çakışan dosyalar bildirilir; seçimler `resolve` ile uygulanır.
   */
  sync() {
    return this.#locked(async () => {
      const result = await this.#sync(null);
      await this.#writeState(result);
      return result;
    });
  }

  /**
   * Çakışmaları seçimlere göre çözer: {yol: 'mine' | 'theirs' | 'both'}.
   * Yarım bir birleştirme yoksa birleştirme yeniden yapılır; seçimi olmayan bir çakışma çıkarsa yine geri alınır.
   */
  resolve(choices) {
    return this.#locked(async () => {
      const map = new Map(Object.entries(choices && typeof choices === 'object' ? choices : {}).filter(([, v]) => ['mine', 'theirs', 'both'].includes(v)));
      const result = await this.#sync(map);
      await this.#writeState(result);
      return result;
    });
  }

  /** Yarım kalmış birleştirmeyi geri alır (git merge --abort): kasa birleştirme öncesindeki haline döner. */
  abort() {
    return this.#locked(async () => {
      if (!(await this.findGit())) return this.#result({ outcome: 'no-git' });
      if (!(await this.#isRepo())) return this.#result({ outcome: 'no-repo' });
      if (!(await this.#exists('MERGE_HEAD'))) return this.#result({ outcome: 'aborted' });
      const res = await this.git(['merge', '--abort']);
      return res.code === 0 ? this.#result({ outcome: 'aborted' }) : this.#failure(res);
    });
  }

  /** @param {Map<string, string> | null} choices null: olağan eşitleme (çakışmada geri al ve bildir) */
  async #sync(choices) {
    const pre = await this.#precheck();
    if (pre.stop) return pre.stop;
    const branch = pre.st.branch;
    await this.opts.flush?.(false);

    // Yarım kalmış bir birleştirme (uygulama dışında başlamış ya da yarıda kesilmiş): önce o çözülür.
    if (await this.#exists('MERGE_HEAD')) {
      const pending = await this.#mergeCards(await this.#unmerged());
      if (pending.length) {
        if (!choices) return this.#result({ outcome: 'conflict', conflicts: pending, merging: true });
        const missing = pending.filter((c) => !choices.has(c.path));
        if (missing.length) return this.#result({ outcome: 'conflict', conflicts: pending, merging: true });
        const applied = await this.#applyChoices(pending, choices);
        if (applied) return applied;
      }
      await this.#ensureIdentity();
      let res = await this.git(['add', '-A']);
      if (res.code === 0) res = await this.git(['commit', '--no-edit']);
      if (res.code !== 0) return this.#failure(res);
    }

    let committed = await this.#commitAll();
    if (typeof committed !== 'number') return this.#failure(committed);

    const remote = await this.#remoteName(branch);
    if (!remote) return this.#result({ outcome: 'no-remote', committed });

    // Gönderim reddedilirse (getirme ile gönderme arasında uzak depo değiştiyse) bir kez daha denenir.
    let pulled = 0;
    const files = new Set();
    for (let attempt = 0; ; attempt++) {
      let res = await this.git(['fetch', '--', remote], { timeout: NETWORK_TIMEOUT });
      if (res.code !== 0) return this.#failure(res, { committed });

      const mergeRef = (await this.#out(['config', '--get', `branch.${branch}.merge`])) || `refs/heads/${branch}`;
      const hasUpstream = !!(await this.#out(['config', '--get', `branch.${branch}.remote`]));
      const theirs = `refs/remotes/${remote}/${mergeRef.replace(/^refs\/heads\//, '')}`;
      const theirsOid = await this.#out(['rev-parse', '-q', '--verify', theirs]);
      const head = await this.#head();

      if (theirsOid && theirsOid !== head) {
        const behind = Number(await this.#out(['rev-list', '--count', head ? `${head}..${theirsOid}` : theirsOid])) || 0;
        if (behind > 0) {
          // Birleştirme çalışma ağacını değiştirir: önce pencereler kaydeder ve düzenleme durur;
          // bitince (başarısız olsa da) pencereler değişen notları yeniden okuyup düzenlemeyi açar.
          await this.opts.flush?.(true);
          let merged = null;
          try {
            const again = await this.#commitAll();
            if (typeof again !== 'number') return this.#failure(again, { committed });
            committed += again;
            merged = await this.#merge(theirsOid, choices);
          } finally {
            await this.opts.merged?.(merged?.files ?? []);
          }
          if (merged.stop) return this.#result({ ...merged.stop, committed }, merged.raw);
          pulled += behind;
          for (const f of merged.files) files.add(f);
        }
      }

      const after = await this.#head();
      if (!after) return this.#result({ outcome: 'up-to-date', committed }); // Boş depo, gönderecek bir şey yok.
      const current = await this.#out(['rev-parse', '-q', '--verify', theirs]);
      const ahead = current ? Number(await this.#out(['rev-list', '--count', `${current}..${after}`])) || 0 : Number(await this.#out(['rev-list', '--count', after])) || 0;
      if (!ahead && hasUpstream) {
        return this.#result({ outcome: pulled ? 'synced' : 'up-to-date', committed, pulled, files: [...files] });
      }
      res = await this.git(['push', ...(hasUpstream ? [] : ['-u']), '--', remote, `HEAD:${mergeRef}`], { timeout: NETWORK_TIMEOUT });
      if (res.code === 0) return this.#result({ outcome: ahead || pulled ? 'synced' : 'up-to-date', committed, pulled, pushed: ahead, files: [...files] });
      const kind = classifyGitError(res.stderr, res);
      if (kind !== 'rejected' || attempt >= 1) return this.#failure(res, { committed, pulled, files: [...files] });
    }
  }

  /** Çakışan yollar ve türleri (indeksteki aşamalardan). */
  async #unmerged() {
    const res = await this.git(['status', '--porcelain=v2', '-z']);
    return res.code === 0 ? parseStatus(res.stdout).conflicts : [];
  }

  /**
   * Kart tekrarı kayıtları (`.defter/cards.json`) satır satır çakışsa da kart kart birleştirilebilir: kullanıcıya
   * sorulmaz. Birleştirilemezse (bozuk dosya, tek tarafta silinmiş) olağan çakışma olarak kalır.
   * @returns {Promise<{path: string, kind: string}[]>} hâlâ çözülmesi gereken çakışmalar
   */
  async #mergeCards(conflicts) {
    const cards = conflicts.find((c) => c.path === CARDS_FILE && ['both-modified', 'both-added'].includes(c.kind));
    if (!cards) return conflicts;
    try {
      const stage = async (n) => {
        const res = await this.git(['show', `:${n}:${CARDS_FILE}`]);
        return res.code === 0 ? JSON.parse(res.stdout) : null;
      };
      const [base, mine, theirs] = [cards.kind === 'both-added' ? null : await stage(1), await stage(2), await stage(3)];
      if (!mine || !theirs) return conflicts;
      await fs.writeFile(path.join(this.root, CARDS_FILE), JSON.stringify(mergeStores(base, mine, theirs), null, 2) + '\n');
      return (await this.git(['add', '--', CARDS_FILE])).code === 0 ? conflicts.filter((c) => c !== cards) : conflicts;
    } catch {
      return conflicts;
    }
  }

  /**
   * Uzak dalı birleştirir. Çakışma çıkarsa: seçimler tamsa uygulanıp birleştirme kaydı yapılır,
   * değilse `git merge --abort` ile önceki duruma dönülür.
   * @returns {Promise<{files: string[]} | {stop: object, raw?: string}>}
   */
  async #merge(theirsOid, choices) {
    const before = await this.#head();
    const related = !before || (await this.git(['merge-base', before, theirsOid])).code === 0;
    const res = await this.git(['merge', '--no-edit', ...(related ? [] : ['--allow-unrelated-histories']), theirsOid]);
    const changed = async () => {
      if (!before) return (await this.#out(['ls-tree', '-r', '--name-only', '-z', 'HEAD'])).split('\0').filter(Boolean);
      return (await this.git(['diff', '--name-only', '-z', before, 'HEAD'])).stdout.split('\0').filter(Boolean);
    };
    if (res.code === 0) return { files: await changed() };

    const all = await this.#unmerged();
    const conflicts = await this.#mergeCards(all);
    const merging = await this.#exists('MERGE_HEAD');
    const raw = res.stdout + '\n' + res.stderr;
    const undo = async () => {
      if (!merging) return null;
      const back = await this.git(['merge', '--abort']);
      return back.code === 0 ? null : back;
    };
    if (!all.length) {
      // Çakışma dışı bir neden (ör. izlenmeyen dosyanın üzerine yazılacaktı): birleştirme başlamadıysa bir şey değişmemiştir.
      const back = await undo();
      return { stop: { outcome: classifyGitError(raw, res) }, raw: back ? raw + '\n' + back.stderr : raw };
    }
    if (conflicts.some((c) => !choices?.has(c.path))) {
      const back = await undo();
      if (back) return { stop: { outcome: 'error', conflicts, merging: true }, raw: back.stderr };
      return { stop: { outcome: 'conflict', conflicts }, raw };
    }
    const failed = conflicts.length ? await this.#applyChoices(conflicts, choices) : null;
    if (failed) {
      await undo();
      return { stop: { outcome: 'error', conflicts }, raw: failed.detail };
    }
    await this.#ensureIdentity();
    const commit = await this.git(['commit', '--no-edit']);
    if (commit.code !== 0) {
      await undo();
      return { stop: { outcome: 'error', conflicts }, raw: commit.stderr || commit.stdout };
    }
    return { files: await changed() };
  }

  /**
   * Her çakışan dosyaya seçimini uygular ve indekse ekler. Hata olursa sonuç döner, yoksa null.
   * mine: benim sürümüm; theirs: uzaktaki; both: benimki yerinde kalır, uzaktaki yanına `Ad (çakışma tarih).md` olarak yazılır.
   * Taraflardan biri dosyayı silmişse "both" kalan sürümü korur.
   */
  async #applyChoices(conflicts, choices) {
    const ls = await this.git(['ls-files', '-u', '-z']);
    if (ls.code !== 0) return this.#failure(ls);
    /** @type {Map<string, Set<string>>} yol -> indeksteki aşamalar (2: benim, 3: uzaktaki) */
    const stages = new Map();
    for (const rec of ls.stdout.split('\0').filter(Boolean)) {
      const [meta, file] = rec.split('\t');
      if (!stages.has(file)) stages.set(file, new Set());
      stages.get(file).add(meta.split(' ')[2]);
    }
    const take = async (side, rel) => {
      const res = await this.git(['checkout', side, '--', rel]);
      return res.code === 0 ? this.git(['add', '--', rel]) : res;
    };
    for (const { path: rel } of conflicts) {
      const has = stages.get(rel) ?? new Set();
      const [mine, theirs] = [has.has('2'), has.has('3')];
      let choice = choices.get(rel);
      if (choice === 'both' && !(mine && theirs)) choice = mine ? 'mine' : 'theirs';
      let res;
      if (choice === 'both') {
        const blob = await this.git(['show', `:3:${rel}`], { buffer: true });
        if (blob.code !== 0) return this.#failure({ ...blob, stdout: '' });
        const taken = new Set();
        let copy;
        for (;;) {
          copy = conflictCopyName(rel, this.now(), (c) => taken.has(c));
          try {
            await fs.writeFile(path.join(this.root, copy), blob.stdout, { flag: 'wx' }); // Var olan dosyanın üzerine yazılmaz.
            break;
          } catch (err) {
            if (err.code !== 'EEXIST') return this.#result({ outcome: 'error' }, String(err.message));
            taken.add(copy);
          }
        }
        res = await this.git(['add', '--', copy]);
        if (res.code === 0) res = await take('--ours', rel);
      } else if (choice === 'mine') res = mine ? await take('--ours', rel) : await this.git(['rm', '-q', '-f', '--', rel]);
      else res = theirs ? await take('--theirs', rel) : await this.git(['rm', '-q', '-f', '--', rel]);
      if (res.code !== 0) return this.#failure(res);
    }
    return null;
  }
}

/**
 * IPC kaydı (electron/main.js çağırır). Açık kasa başına tek bir GitSync tutulur; kilit oradadır.
 * @param {{ipcMain: import('electron').IpcMain, getRoot: () => string | null,
 *   windows: () => import('electron').BrowserWindow[], broadcast: (channel: string, payload: unknown) => void,
 *   otherMethod?: () => Promise<boolean>}} deps
 * @returns GitHub yönteminin (electron/github.js) kullandığı kaydet/yeniden oku istekleri ve "git ile eşitleniyor mu"
 */
export function registerGitSyncIpc({ ipcMain, getRoot, windows, broadcast, otherMethod }) {
  let current = null;
  let flushId = 0;
  const waiting = new Map();

  /** Bütün pencerelere bir istek yollar ve yanıtlarını bekler (yanıtsız pencere için kısa bir süre sınırı). */
  const ask = (channel, payload) =>
    Promise.all(
      windows().map(
        (w) =>
          new Promise((resolve) => {
            if (w.isDestroyed()) return resolve();
            const id = ++flushId;
            const timer = setTimeout(() => (waiting.delete(id), resolve()), 4000);
            waiting.set(id, () => (clearTimeout(timer), waiting.delete(id), resolve()));
            w.webContents.send(channel, { id, ...payload });
          }),
      ),
    ).then(() => {});
  const flush = (block) => ask('gitsync:flush', { block });
  const merged = (files) => ask('gitsync:merged', { files });

  const get = () => {
    const root = getRoot();
    if (!root) throw new Error(L('Açık kasa yok'));
    if (current?.root !== path.resolve(root)) {
      current = new GitSync(root, { flush, merged, otherMethod, onState: (busy) => broadcast('gitsync:state', { busy }) });
    }
    return current;
  };
  // .defter/ izleyicinin dışındadır: çekilen yer imleri / çalışma alanları pencerelere ayrıca duyurulur.
  const announce = (result) => {
    for (const name of ['bookmarks.json', 'workspaces.json', 'cards.json']) {
      if (result?.files?.includes(`.defter/${name}`)) broadcast('data:changed', name);
    }
    return result;
  };

  ipcMain.handle('gitsync:status', () => get().status());
  ipcMain.handle('gitsync:init', () => get().init());
  ipcMain.handle('gitsync:setRemote', (_e, url) => get().setRemote(String(url ?? '')));
  ipcMain.handle('gitsync:sync', () => get().sync().then(announce));
  ipcMain.handle('gitsync:resolve', (_e, choices) => get().resolve(choices).then(announce));
  ipcMain.handle('gitsync:abort', () => get().abort());
  ipcMain.handle('gitsync:flushed', (_e, id) => void waiting.get(Number(id))?.());
  return {
    flush,
    merged,
    active: async () => {
      const root = getRoot();
      if (!root || !(await fs.access(path.join(root, '.git')).then(() => true, () => false))) return false;
      const s = await get().status();
      return !!s.remote || s.busy;
    },
  };
}
