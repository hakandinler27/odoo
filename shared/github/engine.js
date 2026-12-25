// GitHub eşitleme motoru: kasayı (VaultFs, shared/core/fs.js) git kurulu olmadan bir GitHub deposuyla iki yönlü eşitler.
// Masaüstü (electron/github.js) ve telefon (src/mobile/github.ts) aynı motoru kullanır.
//
// ÜÇ YÖNLÜ KARŞILAŞTIRMA. `state.files` son eşitlemedeki ortak durumdur (yol → blob özeti; "taban"). Bir dosya bir
// tarafta yoksa ve tabanda varsa silinmiştir, tabanda da yoksa öteki tarafta yenidir. Taban yanlışsa dosya silinirdi;
// bu yüzden taban yalnız iki tarafta da var olduğu bilinen içeriği söyler:
//
//   1. ÇEKME  Uzaktaki her değişiklik kasaya işlenir (gerekirse birleştirilerek). Bitince taban = uzak ağaç.
//   2. GÖNDERME  Kasanın tabandan farkı tek kayıt olarak, zorlamadan gönderilir. Dal bu arada ilerlediyse baştan.
//
// YARIDA KESİLME (çökme, ağ kopması, telefonun uygulamayı kapatması) her noktada zararsızdır:
//   - `state.incoming` kasaya yazmaya başlamadan önce saklanır: "bu yolda şu içerik varsa tabanı budur".
//   - `state.outgoing` dal ilerletilmeden önce saklanır: kayıt dala girmişse (yanıtı alınamamış olsa bile) taban ona çekilir.
//   - Dosyalar önce .defter/sync/ altına bütün yazılır, sonra yerine taşınır.
//   - Kasadaki .defter/sync/id ile durumdaki kimlik tutmuyorsa (klasör silinmiş, değişmiş, takılı değil) taban yok
//     sayılır: iki taraf birleştirilir, hiçbir şey silinmez.
//   - Okunamayan klasör ya da dosya eşitlemeyi durdurur; "silinmiş" sayılmaz.
import { mergeStores } from '../cards.js';
import { dirname, extname } from '../core/path.js';
import { isEncrypted } from '../crypt.js';
import { commitMessage, conflictCopyName, DEFAULT_GITIGNORE } from '../gitsync.js';
import { SyncError } from './client.js';
import { merge3 } from './merge.js';
import { caseKey, isExcluded, parseGitignore, pathProblem, SYNC_DIR } from './paths.js';

const CARDS_FILE = '.defter/cards.json';
const ID_FILE = `${SYNC_DIR}/id`;
const TRASH = '.trash';
const MAX_ATTEMPTS = 5;
/** Ağaç isteğine metin olarak gömülen dosyalar (ayrı blob isteği gerekmez; ilk eşitlemede istek sınırına takılmaz). */
const INLINE_MAX = 512 * 1024;
const TREE_BYTES = 3 * 1024 * 1024;
const TREE_ENTRIES = 250;
const BATCH_FILES = 40;
const BATCH_BYTES = 16 * 1024 * 1024;
const PARALLEL = 5;
/** Bir seferde bu kadar (ya da kasanın yarısından çok) dosya silinecekse önce sorulur. */
const MANY = 20;
/** Uzak dalın az önceki hâli dönerse (gecikmeli kopya) bu süre boyunca güvenilmez. */
const STALE_WINDOW = 10 * 60 * 1000;

/** Git blob özeti (`git hash-object`). */
export async function blobSha(bytes) {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', all)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Baytlar kayıpsız UTF-8 metin mi? Değilse (görsel, PDF…) null. */
export function asText(bytes) {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * İki tarafta da değişmiş dosyayı birleştirir; güvenle birleşmiyorsa null (iki sürüm de saklanır).
 * @param {string} path @param {Uint8Array | null} base @param {Uint8Array} mine @param {Uint8Array} theirs
 * @returns {Uint8Array | null}
 */
export function mergeContent(path, base, mine, theirs) {
  const [o, a, b] = [base && asText(base), asText(mine), asText(theirs)];
  if (a == null || b == null) return null;
  const encode = (text) => new TextEncoder().encode(text);
  if (path === CARDS_FILE) {
    try {
      return encode(JSON.stringify(mergeStores(o == null ? null : JSON.parse(o), JSON.parse(a), JSON.parse(b)), null, 2) + '\n');
    } catch {
      return null;
    }
  }
  if (o == null || [o, a, b].some(isEncrypted)) return null;
  const merged = merge3(o, a, b);
  if (merged == null) return null;
  if (/\.(json|canvas)$/i.test(path)) {
    try {
      JSON.parse(merged); // Satırlar birleşse de dosya bozulabilir (ör. eksik virgül).
    } catch {
      return null;
    }
  }
  return encode(merged);
}

/** Bir taraftaki adlar: büyük/küçük harf ve dosya/klasör çakışmalarını bulur. */
class Names {
  #map = new Map();
  constructor(files = [], dirs = []) {
    for (const f of files) this.add(f);
    for (const d of dirs) this.#dirs(d + '/');
  }
  #put(path, kind) {
    const key = caseKey(path);
    if (!this.#map.has(key)) this.#map.set(key, new Map());
    this.#map.get(key).set(path, kind);
  }
  #dirs(path) {
    for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) this.#put(path.slice(0, i), 'dir');
  }
  add(path) {
    this.#dirs(path);
    this.#put(path, 'file');
  }
  /** Bu yolda yeni dosya açılırsa var olan bir adla çakışır mı? */
  clash(path) {
    for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) {
      const at = this.#map.get(caseKey(path.slice(0, i)));
      if (at && at.get(path.slice(0, i)) !== 'dir') return true;
    }
    return this.#map.has(caseKey(path));
  }
}

const ancestors = function* (path) {
  yield path;
  for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) yield path.slice(0, i);
};

async function pool(items, run) {
  let next = 0;
  let failed = null;
  const worker = async () => {
    while (next < items.length && !failed) {
      const i = next++;
      await run(items[i], i).catch((err) => (failed ??= { err }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  if (failed) throw failed.err;
}

/** Boş durum. files: taban; stats: dosya zamanı:boyutu → özet (yeniden okumamak için); blobs: yüklenmiş ama henüz kayda girmemiş. */
export const emptyState = () => ({ version: 1, vaultId: null, repoId: null, head: null, headAt: 0, seen: [], files: {}, incoming: {}, outgoing: null, stats: {}, blobs: [] });

/**
 * @typedef {object} EngineOptions
 * @property {import('../core/fs.js').VaultFs & { syncFile?: (p: string) => Promise<void>, removeEmptyDir?: (p: string) => Promise<void> }} fs
 * @property {import('./client.js').GitHubClient} client
 * @property {string} branch
 * @property {() => Promise<any>} load  saklanan durum (yoksa null)
 * @property {(state: any) => Promise<void>} save  durumu bölünmeden yazar
 * @property {(block: boolean) => Promise<void>} [flush] açık notları kaydettirir; block: `merged` gelene kadar düzenleme de durur
 * @property {(files: string[]) => Promise<void>} [merged] kasadaki şu dosyalar değişti; düzenleme yeniden açılır
 * @property {import('../core/history.js').History | null} [history] silinen/değişen notların son hâli Dosya kurtarma'ya da girer
 * @property {(p: { phase: 'download' | 'upload', done: number, total: number }) => void} [progress]
 * @property {number} [maxSize] bundan büyük dosyalar eşitlenmez
 * @property {() => number} [now]
 * @property {(ms: number) => Promise<void>} [sleep]
 */
export class SyncEngine {
  /** @param {EngineOptions} opts */
  constructor(opts) {
    this.fs = opts.fs;
    this.client = opts.client;
    this.branch = opts.branch;
    this.opts = opts;
    this.maxSize = opts.maxSize ?? 40 * 1024 * 1024;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.state = null;
  }

  async #load() {
    this.state = { ...emptyState(), ...((await this.opts.load()) ?? {}) };
  }

  async #save() {
    await this.opts.save(this.state);
  }

  /** Kısa süreli sınır ve sunucu hatalarında bekleyip yeniden dener (yalnız tekrarlanması zararsız istekler için). */
  async #net(run) {
    for (let i = 0; ; i++) {
      try {
        return await run();
      } catch (err) {
        const wait = err.kind === 'rate' ? err.retryAt - this.now() : err.kind === 'server' && i < 2 ? 1000 * (i + 1) : Infinity;
        if (i >= 5 || !(wait <= 65_000)) throw err;
        await this.sleep(Math.max(wait, 500));
      }
    }
  }

  /** Dosyanın özeti; dosya yoksa null. Başka okuma hatası fırlatılır. */
  async #shaOf(path) {
    try {
      return await blobSha(await this.fs.readBytes(path));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  // ---------- Kimlik ve kurtarma ----------

  /**
   * Yarıda kesilmiş yazmayı tamamlar ve geçici dosyaları temizler. Ağ gerekmez; kasa açılırken de çağrılır.
   * Üstüne adlandırmayı desteklemeyen dosya sisteminde eski dosya kaldırılıp yenisi henüz taşınmamış olabilir.
   */
  async recover() {
    await this.#load();
    const entries = await this.fs.readdir(SYNC_DIR).catch(() => []);
    const temps = new Set(entries.filter((e) => e.isFile && e.name !== 'id').map((e) => e.name));
    if (!temps.size) return;
    if (await this.#sameVault()) {
      for (const [path, job] of Object.entries(this.state.incoming)) {
        if (!job.had || !job.sha || !temps.has(job.sha) || (await this.fs.exists(path))) continue;
        const temp = `${SYNC_DIR}/${job.sha}`;
        if ((await this.#shaOf(temp)) !== job.sha) continue;
        await this.fs.mkdir(dirname(path));
        await this.fs.rename(temp, path);
        temps.delete(job.sha);
      }
    }
    for (const name of temps) await this.fs.remove(`${SYNC_DIR}/${name}`).catch(() => {});
  }

  async #vaultId() {
    try {
      return (await this.fs.readText(ID_FILE)).trim();
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async #sameVault() {
    return !!this.state.vaultId && (await this.#vaultId()) === this.state.vaultId;
  }

  /** Durum bu klasöre ait değilse taban unutulur: sonraki eşitleme ilk bağlantı gibi birleştirir. */
  async #identify() {
    if (await this.#sameVault()) return;
    // Klasör yerinde değilse (çıkarılmış disk) onu yeniden oluşturmayalım.
    if (!(await this.fs.exists(''))) throw new SyncError('no-vault');
    const id = crypto.randomUUID();
    await this.fs.mkdir(SYNC_DIR);
    await this.fs.writeText(ID_FILE, id + '\n');
    this.state = { ...emptyState(), vaultId: id, repoId: this.state.repoId };
    await this.#save();
  }

  // ---------- İki tarafın durumu ----------

  async #scan() {
    const files = new Map();
    const odd = new Map();
    const dirs = [];
    const list = [];
    const walk = async (dir) => {
      for (const e of await this.fs.readdir(dir)) {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (isExcluded(rel)) continue;
        if (e.isDir) {
          dirs.push(rel);
          await walk(rel);
        } else if (!e.isFile) odd.set(rel, 'link');
        else if (pathProblem(rel)) odd.set(rel, pathProblem(rel));
        else list.push([rel, e]);
      }
    };
    const stats = {};
    try {
      await walk('');
      await pool(list, async ([rel, e]) => {
        const st = e.size != null && e.mtime != null ? e : await this.fs.stat(rel);
        if (st.size > this.maxSize) return void odd.set(rel, 'size');
        const stamp = `${st.mtime}:${st.size}`;
        const known = this.state.stats[rel];
        const sha = known?.[0] === stamp ? known[1] : await blobSha(await this.fs.readBytes(rel));
        files.set(rel, sha);
        // Az önce yazılmış dosya aynı zaman damgasıyla yeniden değişebilir; özeti ancak "soğuyunca" saklanır.
        if (st.mtime && this.now() - st.mtime > 3000) stats[rel] = [stamp, sha];
      });
    } catch (err) {
      if (err.code === 'ENOENT') throw new SyncError('retry', { detail: String(err.message) }); // Tarama sırasında taşındı/silindi.
      throw err;
    }
    this.state.stats = stats;
    const ignored = parseGitignore(files.has('.gitignore') ? await this.fs.readText('.gitignore') : '');
    return { files, odd, dirs, ignored, all: [...files.keys(), ...odd.keys()] };
  }

  async #remote() {
    const info = await this.#net(() => this.client.repo());
    if (info.private !== true) throw new SyncError('public');
    if (info.archived) throw new SyncError('archived');
    const { state } = this;
    if (state.repoId != null && state.repoId !== info.id) {
      // Aynı adla yeniden oluşturulmuş depo: eski taban onu anlatmaz.
      Object.assign(state, { files: {}, incoming: {}, outgoing: null, head: null, seen: [], blobs: [] });
    }
    state.repoId = info.id;
    let head = await this.#net(() => this.client.head(this.branch));
    if (!head) {
      Object.assign(state, { files: {}, incoming: {}, outgoing: null, head: null, seen: [], blobs: [] });
      await this.#save();
      const own = await this.fs.readBytes('.gitignore').catch(() => null);
      await this.client.putFirstFile('.gitignore', own?.length ? own : new TextEncoder().encode(DEFAULT_GITIGNORE), 'Onedaisy Note: ilk kayıt'); // i18n-ignore (depoda saklanır)
      head = await this.#net(() => this.client.head(this.branch));
      if (!head) throw new SyncError('server', { detail: 'empty' });
    }
    if (head !== state.head && state.seen.includes(head) && this.now() - state.headAt < STALE_WINDOW) {
      throw new SyncError('server', { detail: 'stale head' });
    }
    const tree = await this.#net(() => this.client.commitTree(head));
    const files = new Map();
    const modes = new Map();
    const odd = new Map();
    const all = [];
    for (const e of await this.#net(() => this.client.tree(tree))) {
      all.push(e.path);
      if (isExcluded(e.path)) continue;
      const problem = e.type !== 'blob' || e.mode === '120000' ? 'link' : (pathProblem(e.path) ?? (e.size > this.maxSize ? 'size' : null));
      if (problem) odd.set(e.path, problem);
      else {
        files.set(e.path, { sha: e.sha, size: e.size ?? 0 });
        modes.set(e.path, e.mode);
      }
    }
    return { head, tree, files, modes, odd, all };
  }

  /** Sonucu bilinmeyen gönderim: kayıt dala girmişse taban ona çekilir. */
  async #settleOutgoing(head) {
    const out = this.state.outgoing;
    if (!out) return;
    let landed = head === out.commit ? 'yes' : head === out.parent ? 'no' : null; // i18n-ignore
    for (let page = 1; !landed && page <= 3; page++) {
      const list = await this.#net(() => this.client.commits(head, page));
      if (list.includes(out.commit)) landed = 'yes';
      else if (list.length < 100) landed = 'no';
    }
    for (const [path, sha] of Object.entries(out.files)) {
      if (landed === 'no') break;
      // Bilinemiyorsa o yolların tabanı bırakılır: ilk bağlantı gibi birleştirilir, silinmez.
      if (landed === 'yes' && sha) this.state.files[path] = sha;
      else delete this.state.files[path];
    }
    this.state.outgoing = null;
  }

  // ---------- Eşitleme ----------

  /**
   * @param {{ confirm?: { key: string, choice: 'delete' | 'restore' } | null }} [opts] confirm: toplu silme sorusunun yanıtı
   * @returns {Promise<{ outcome: 'synced' | 'up-to-date' | 'confirm', pulled: string[], pushed: number, conflicts: { path: string, copy: string }[],
   *   skipped: { path: string, reason: string }[], confirm?: { key: string, here: string[], there: string[], total: number } }>}
   */
  async sync({ confirm = null } = {}) {
    await this.recover();
    await this.#identify();
    const result = { outcome: 'up-to-date', pulled: [], pushed: 0, conflicts: [], skipped: [] };
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        await this.opts.flush?.(false);
        const remote = await this.#remote();
        await this.#settleOutgoing(remote.head);
        const local = await this.#scan();
        const skipped = new Map();
        const plan = this.#plan(local, remote, skipped);
        const ask = this.#guard(plan, local, confirm);
        if (ask === 'again') plan.ops = this.#plan(local, remote, skipped).ops;
        else if (ask) return { ...result, outcome: 'confirm', confirm: ask };
        const settled = await this.#pull(plan.ops, local, remote, skipped, result);
        result.skipped = [...skipped].map(([path, reason]) => ({ path, reason })).sort((a, b) => a.path.localeCompare(b.path));
        if (!settled) continue; // Bir dosya bu arada yerelde değişti: baştan karşılaştır.
        this.#seen(remote.head);
        const pushed = await this.#push(local, remote, skipped);
        result.skipped = [...skipped].map(([path, reason]) => ({ path, reason })).sort((a, b) => a.path.localeCompare(b.path));
        if (pushed == null) continue; // Dal ilerlemiş.
        result.pushed += pushed;
        if (result.pushed || result.pulled.length || result.conflicts.length) result.outcome = 'synced';
        return result;
      }
      throw new SyncError('retry');
    } catch (err) {
      err.partial = result;
      throw err;
    } finally {
      await this.#save();
    }
  }

  #seen(head) {
    const { state } = this;
    if (state.head === head) return;
    if (state.head) state.seen = [...state.seen, state.head].slice(-10);
    state.head = head;
    state.headAt = this.now();
  }

  /** Karşılaştırma: tabanı ilerletir, kasaya işlenecekleri döndürür. Yan etkisi yalnız `state.files`tedir. */
  #plan(local, remote, skipped) {
    const { state } = this;
    const base = state.files;
    const setBase = (path, sha) => void (sha ? (base[path] = sha) : delete base[path]);
    const blocked = (path) => {
      for (const p of ancestors(path)) {
        const reason = local.odd.get(p) ?? remote.odd.get(p);
        if (reason) return reason;
      }
      return null;
    };
    for (const [path, job] of Object.entries(state.incoming)) {
      if (!blocked(path) && (local.files.get(path) ?? null) === job.sha) setBase(path, job.base);
    }
    state.incoming = {};
    for (const [path, reason] of [...local.odd, ...remote.odd]) skipped.set(path, reason);

    const ops = [];
    const gone = [];
    for (const path of new Set([...Object.keys(base), ...local.files.keys(), ...remote.files.keys()])) {
      const reason = blocked(path);
      if (reason) {
        skipped.set(path, reason);
        continue;
      }
      const o = base[path] ?? null;
      const r = remote.files.get(path)?.sha ?? null;
      let l = local.files.get(path) ?? null;
      if (l && !o && !r && local.ignored(path)) {
        local.files.delete(path);
        l = null;
      }
      if (l === r) setBase(path, l);
      else if (r === o) {
        if (!l) gone.push(path);
      } else if (l === o) ops.push(r ? { type: l ? 'update' : 'create', path, expect: l, sha: r } : { type: 'delete', path, expect: l, sha: null });
      else if (!l) ops.push({ type: 'create', path, expect: null, sha: r }); // Bende silinmiş, uzakta düzenlenmiş: düzenleme kazanır.
      else if (!r) setBase(path, null); // Uzakta silinmiş, bende düzenlenmiş: yeniden gönderilir.
      else ops.push({ type: 'merge', path, expect: l, sha: r, base: o });
    }
    return { ops, gone };
  }

  /** Toplu silme denetimi. Soru gerekiyorsa sorunun içeriği; "geri getir" yanıtı uygulandıysa 'again'; sorun yoksa null. */
  #guard({ ops, gone }, local, confirm) {
    const base = this.state.files;
    // Taşınan dosya (aynı içerik başka yolda yeni) silme sayılmaz.
    const arriving = new Set(ops.filter((op) => op.type === 'create').map((op) => op.sha));
    const added = new Set([...local.files].filter(([p]) => !base[p]).map(([, sha]) => sha));
    const here = ops.filter((op) => op.type === 'delete' && !arriving.has(op.expect)).map((op) => op.path).sort();
    const there = gone.filter((p) => !added.has(base[p])).sort();
    const total = Object.keys(base).length;
    const many = (n) => n >= MANY || (n >= 3 && n * 2 > total);
    if (!many(here.length) && !many(there.length)) return null;
    const key = JSON.stringify([here, there]);
    if (confirm?.key !== key) return { key, here, there, total };
    if (confirm.choice !== 'restore') return null;
    for (const p of [...here, ...there]) delete base[p];
    return 'again';
  }

  // ---------- Çekme ----------

  /** Uzaktaki değişiklikleri kasaya işler. false: bazı dosyalar bu arada yerelde değişmiş, yeniden karşılaştırılmalı. */
  async #pull(ops, local, remote, skipped, result) {
    if (!ops.length) return true;
    const { state } = this;
    const bySha = new Map([...local.files].map(([p, sha]) => [sha, p]));
    let settled = true;
    let done = 0;
    const total = ops.filter((op) => op.type !== 'delete').length;

    const fetchBlob = async (sha) => {
      const bytes = await this.#net(() => this.client.blob(sha));
      if ((await blobSha(bytes)) !== sha) throw new SyncError('server', { detail: `blob ${sha}` });
      return bytes;
    };
    /** Ağ işleri: içerik indirilir, birleştirme hesaplanır. Kasaya dokunmaz. */
    const prepare = async (op) => {
      if (op.type === 'delete') return;
      const twin = bySha.get(op.sha);
      const copy = twin ? await this.fs.readBytes(twin).catch(() => null) : null;
      const theirs = copy && (await blobSha(copy)) === op.sha ? copy : await fetchBlob(op.sha);
      op.write = { bytes: theirs, sha: op.sha };
      if (op.type === 'merge') {
        const mine = await this.fs.readBytes(op.path).catch(() => null);
        if (!mine || (await blobSha(mine)) !== op.expect) op.late = true;
        else {
          const base = op.base ? await fetchBlob(op.base).catch((err) => (['not-found', 'rejected'].includes(err.kind) ? null : Promise.reject(err))) : null;
          const merged = mergeContent(op.path, base, mine, theirs);
          op.write = merged && { bytes: merged, sha: await blobSha(merged) };
          op.theirs = theirs;
        }
      }
      this.opts.progress?.({ phase: 'download', done: ++done, total });
    };
    const run = async (list) => {
      for (let i = 0; i < list.length; ) {
        const batch = [];
        for (let size = 0; i < list.length && batch.length < BATCH_FILES && (!batch.length || size < BATCH_BYTES); i++) {
          size += remote.files.get(list[i].path)?.size ?? 0;
          batch.push(list[i]);
        }
        await pool(batch, prepare);
        const jobs = batch.filter((op) => !op.late && (op.type === 'delete' || op.write));
        for (const op of jobs) state.incoming[op.path] = { sha: op.write?.sha ?? null, base: op.sha, had: !!op.expect };
        await this.#save();
        const changed = [];
        // Buradan sonrası kısadır: pencereler kaydeder ve düzenleme durur, dosyalar yazılır, pencereler yeniden okur.
        await this.opts.flush?.(true);
        try {
          for (const op of batch) {
            if (op.late || !(await this.#apply(op, local, changed, result))) settled = false;
            else {
              if (op.sha) state.files[op.path] = op.sha;
              else delete state.files[op.path];
            }
            op.write = op.theirs = null;
          }
        } finally {
          result.pulled.push(...changed);
          await this.opts.merged?.(changed);
        }
      }
    };

    // Yeni dosyalar önce, silmeler sonra: taşınan not arada (ağ koparsa) ortadan kaybolmasın. Yalnız büyük/küçük harfi
    // değişen adlar ve klasöre dönüşen dosyalar ancak eskisi silinince yazılabilir.
    const names = new Names(local.all, local.dirs);
    const free = (list) => {
      const [ok, clash] = [[], []];
      for (const op of list) {
        if (names.clash(op.path)) clash.push(op);
        else (names.add(op.path), ok.push(op));
      }
      return [ok, clash];
    };
    const [creates, later] = free(ops.filter((op) => op.type === 'create'));
    await run(creates);
    await run(ops.filter((op) => op.type === 'update' || op.type === 'merge'));
    await run(ops.filter((op) => op.type === 'delete'));
    if (later.length) {
      const again = new Names(local.all, local.dirs);
      const ready = [];
      for (const op of later) {
        if (again.clash(op.path)) skipped.set(op.path, 'case');
        else (again.add(op.path), ready.push(op));
      }
      await run(ready);
    }
    if (settled) state.incoming = {};
    await this.#save();
    return settled;
  }

  /** Tek bir işlemi kasaya uygular; dosya karşılaştırmadan sonra değişmişse dokunmaz ve false döner. */
  async #apply(op, local, changed, result) {
    if ((await this.#shaOf(op.path)) !== op.expect) return false;
    if (op.type === 'delete') {
      await this.#trash(op.path, local);
      local.files.delete(op.path);
      local.all = local.all.filter((p) => p !== op.path);
      changed.push(op.path);
      return true;
    }
    if (op.write) {
      if (op.write.sha !== op.expect) {
        await this.#write(op.path, op.write, op.expect);
        local.files.set(op.path, op.write.sha);
        if (!op.expect) local.all.push(op.path);
        changed.push(op.path);
      }
      return true;
    }
    // İki tarafta da değişmiş ve birleşmiyor: benimki yerinde kalır, uzaktaki yanına yazılır.
    const taken = new Set();
    for (;;) {
      const copy = conflictCopyName(op.path, new Date(this.now()), (c) => taken.has(c));
      const there = local.odd.has(copy) ? 'odd' : await this.#shaOf(copy);
      if (there && there !== op.sha) {
        taken.add(copy);
        continue;
      }
      if (!there) {
        await this.#write(copy, { bytes: op.theirs, sha: op.sha }, null);
        changed.push(copy);
      }
      local.files.set(copy, op.sha);
      if (!there) local.all.push(copy);
      result.conflicts.push({ path: op.path, copy });
      return true;
    }
  }

  /** Dosyayı önce geçici adla bütün yazar, sonra yerine taşır. */
  async #write(path, { bytes, sha }, expect) {
    const temp = `${SYNC_DIR}/${sha}`;
    await this.fs.mkdir(SYNC_DIR);
    await this.fs.writeBytes(temp, bytes);
    await this.fs.syncFile?.(temp);
    await this.fs.mkdir(dirname(path));
    const text = expect && /\.md$/i.test(path) ? asText(bytes) : null;
    if (text != null) await this.opts.history?.beforeWrite(path, text);
    try {
      await this.fs.rename(temp, path);
    } catch (err) {
      // Var olanın üstüne adlandırmayan sistem: önce eskisi kaldırılır. Tam arada kesilirse recover() tamamlar.
      if (!expect || !(await this.fs.exists(temp)) || !(await this.fs.exists(path)) || (await this.#shaOf(temp)) !== sha) throw err;
      await this.fs.remove(path);
      await this.fs.rename(temp, path);
    }
  }

  /** Eşitlemenin sildiği dosya .trash/ klasörüne taşınır; içi boşalan klasörler kaldırılır. */
  async #trash(path, local) {
    if (/\.md$/i.test(path)) await this.opts.history?.snapshotTree(path);
    const name = path.split('/').pop();
    const ext = extname(name);
    const stem = ext ? name.slice(0, -ext.length) : name;
    const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-');
    await this.fs.mkdir(TRASH);
    let target = `${TRASH}/${name}`;
    for (let i = 1; await this.fs.exists(target); i++) target = `${TRASH}/${stem} ${stamp}${i > 1 ? ` ${i}` : ''}${ext}`;
    await this.fs.rename(path, target);
    for (let dir = dirname(path); dir && dir !== '.defter'; dir = dirname(dir)) {
      if ((await this.fs.readdir(dir)).length) break;
      if (!(await (this.fs.removeEmptyDir ?? this.fs.remove).call(this.fs, dir).then(() => true, () => false))) break;
      local.dirs = local.dirs.filter((d) => d !== dir);
    }
  }

  // ---------- Gönderme ----------

  /** Kasanın tabandan farkını tek kayıt olarak gönderir. Gönderilen dosya sayısı; dal ilerlediyse null. */
  async #push(local, remote, skipped) {
    const { state } = this;
    const puts = [];
    const drops = [];
    for (const [path, sha] of local.files) if (!skipped.has(path) && state.files[path] !== sha) puts.push(path);
    for (const path of Object.keys(state.files)) {
      if (skipped.has(path) || local.files.has(path)) continue;
      if (remote.files.has(path)) drops.push(path);
      else delete state.files[path];
    }
    // Depoda büyük/küçük harf ikizi ya da aynı adda klasör oluşturacak dosya gönderilmez (başkasını ezerdi).
    const dropping = new Set(drops);
    const names = new Names(remote.all.filter((p) => !dropping.has(p)));
    const sending = puts.filter((path) => {
      if (remote.files.has(path)) return true;
      if (names.clash(path)) return skipped.set(path, 'case'), false;
      names.add(path);
      return true;
    });
    if (!sending.length && !drops.length) return 0;

    const known = new Set([...remote.files.values()].map((f) => f.sha));
    const wanted = new Map(remote.all.map((p) => [p, remote.files.get(p)?.sha ?? null])); // null: içeriği bizi ilgilendirmeyen yol
    for (const p of drops) wanted.delete(p);
    const outgoing = Object.fromEntries(drops.map((p) => [p, null]));
    let entries = [];
    let size = 0;
    let tree = remote.tree;
    const inline = new Map();
    let done = 0;
    const total = sending.length + drops.length;
    const sendTree = async () => {
      if (!entries.length) return;
      tree = await this.#createTree(tree, entries);
      entries = [];
      size = 0;
    };
    const mode = (path) => remote.modes.get(path) ?? '100644';
    for (const path of drops) {
      entries.push({ path, mode: mode(path), type: 'blob', sha: null });
      this.opts.progress?.({ phase: 'upload', done: ++done, total });
      if (entries.length >= TREE_ENTRIES && wanted.size) await sendTree();
    }
    // Bir dosyanın yerini aynı adda klasör alıyorsa (ya da tersi) silme ayrı istekte önce gider.
    const dropNames = new Names(drops);
    if (entries.length && wanted.size && sending.some((p) => dropNames.clash(p))) await sendTree();

    for (let i = 0; i < sending.length; i += BATCH_FILES) {
      const ready = [];
      await pool(sending.slice(i, i + BATCH_FILES), async (path) => {
        const bytes = await this.fs.readBytes(path).catch((err) => {
          if (err.code === 'ENOENT') throw new SyncError('retry', { detail: path });
          throw err;
        });
        if (bytes.length > this.maxSize) return void skipped.set(path, 'size');
        const sha = await blobSha(bytes); // Taramadan sonra değişmiş olabilir: gönderilen neyse o yazılır.
        this.opts.progress?.({ phase: 'upload', done: ++done, total });
        if (sha === state.files[path]) return;
        const text = bytes.length && bytes.length <= INLINE_MAX ? asText(bytes) : null;
        const have = known.has(sha) || state.blobs.includes(sha);
        if (!have && text == null) {
          const id = await this.#net(() => this.client.createBlob(bytes)).catch((err) => {
            if (err.kind !== 'rejected') throw err;
            skipped.set(path, 'refused'); // Tek bir dosya bütün eşitlemeyi durdurmasın.
            return null;
          });
          if (!id) return;
          if (id !== sha) throw new SyncError('server', { detail: `blob ${path}` });
          state.blobs.push(sha);
        }
        ready.push({ path, sha, bytes: have || text == null ? 0 : bytes.length, text: have ? null : text });
      });
      for (const { path, sha, bytes, text } of ready) {
        if (size + bytes > TREE_BYTES || entries.length >= TREE_ENTRIES) await sendTree();
        entries.push({ path, mode: mode(path), type: 'blob', ...(text == null ? { sha } : { content: text }) });
        if (text != null) inline.set(path, sha);
        size += bytes;
        outgoing[path] = sha;
        wanted.set(path, sha);
      }
    }
    if (!Object.keys(outgoing).length) return 0;
    if (!wanted.size) {
      // GitHub dosyasız ağaç kabul etmez.
      entries.push({ path: '.gitignore', mode: '100644', type: 'blob', content: DEFAULT_GITIGNORE });
      wanted.set('.gitignore', null);
      delete outgoing['.gitignore'];
    }
    await sendTree();

    // Kayıttan önce ağaç geri okunup denetlenir: metin olarak gönderilen içerik bayt bayt aynı mı, başka dosya eksilmiş mi?
    let wrong = await this.#compareTree(tree, wanted);
    if (wrong.length && wrong.every((p) => inline.has(p))) {
      const fix = [];
      await pool(wrong, async (path) => {
        const bytes = await this.fs.readBytes(path);
        if ((await blobSha(bytes)) !== inline.get(path)) throw new SyncError('retry', { detail: path });
        fix.push({ path, mode: mode(path), type: 'blob', sha: await this.#net(() => this.client.createBlob(bytes)) });
      });
      tree = await this.#createTree(tree, fix);
      wrong = await this.#compareTree(tree, wanted);
    }
    if (wrong.length) throw new SyncError('error', { detail: `tree: ${wrong.slice(0, 5).join(', ')}` });

    const count = Object.keys(outgoing).length;
    const commit = await this.#net(() => this.client.createCommit(commitMessage(count, new Date(this.now())), tree, remote.head));
    state.outgoing = { commit, parent: remote.head, files: outgoing };
    await this.#save();
    try {
      await this.client.updateHead(this.branch, commit);
    } catch (err) {
      if (err.kind === 'moved') return null; // outgoing kalır; baştan okununca sonucu kesinleşir.
      throw err;
    }
    for (const [path, sha] of Object.entries(outgoing)) {
      if (sha) state.files[path] = sha;
      else delete state.files[path];
    }
    state.outgoing = null;
    state.blobs = [];
    this.#seen(commit);
    await this.#save();
    return count;
  }

  async #createTree(base, entries) {
    try {
      return await this.#net(() => this.client.createTree(base, entries));
    } catch (err) {
      // Önceki denemede yüklenen bloblar sunucuda temizlenmiş olabilir: bir sonraki denemede yeniden yüklenir.
      if (err.kind === 'rejected' || err.kind === 'not-found') this.state.blobs = [];
      throw err;
    }
  }

  /** Ağacın beklenenden farklı yolları. */
  async #compareTree(tree, wanted) {
    const got = new Map((await this.#net(() => this.client.tree(tree))).map((e) => [e.path, e.sha]));
    const wrong = [];
    for (const [path, sha] of wanted) if (!got.has(path) || (sha && got.get(path) !== sha)) wrong.push(path);
    for (const path of got.keys()) if (!wanted.has(path)) wrong.push(path);
    return wrong;
  }
}
