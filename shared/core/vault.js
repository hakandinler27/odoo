import { isCanvasPath, remapCanvasFiles } from '../canvas.js';
import { isEncrypted } from '../crypt.js';
import { L } from '../i18n.js';
import { isNotePath, linkMention } from '../links.js';
import { isMediaPath } from '../media.js';
import { planReplace, replaceTarget } from '../replace.js';
import { setProperty } from '../table-view.js';
import { VaultIndex } from '../../electron/vault-index.js';
import { History } from './history.js';
import { dirname, extname, normalize } from './path.js';

export const isIgnoredName = (name) => name.startsWith('.') || name === 'node_modules';
/** Şifreli notlar önce bu ekle biten geçici dosyaya yazılır (`.Not.md.defter-yeni`), sonra asıl adını alır. */
const TEMP = '.defter-yeni';
const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });

/** Çöp kutusu klasörü (kasa içinde, gizli). Sistem çöp kutusu olmayan ortamlarda `trash()` buraya taşır. */
export const TRASH_DIR = '.trash';

/**
 * Bir not kasası: dosya işlemleri ve indeks. Diske yalnız verilen dosya sistemi arayüzüyle
 * (shared/core/fs.js) dokunur; Node'a bağımlı değildir. Masaüstü bunu electron/vault.js içinde
 * node:fs ve dosya izleyiciyle, mobil sürüm src/mobile/backend.ts içinde Capacitor ile kullanır.
 *
 * Olay: 'changed' (yollar dizisi). İzleyici olan ortamda izleyici `notify` çağırır; izleyici yoksa
 * `selfNotify: true` verilir ve kasa kendi yazdığı her yolu kendisi duyurur.
 */
export class VaultCore {
  index = new VaultIndex();
  #listeners = new Map();
  #pending = new Set();
  #timer = null;
  /** rel → "mtime:boyut" (yalnız klasör listesi bu bilgiyi veriyorsa). */
  #stamps = new Map();

  /**
   * @param {object} opts
   * @param {import('./fs.js').VaultFs} opts.fs kasa köküne bağlı dosya sistemi
   * @param {string} opts.root kasanın adresi (yalnız gösterim ve ayar anahtarı)
   * @param {string} opts.name
   * @param {boolean} [opts.selfNotify] dosya izleyici yoksa: yazılan yollar için 'changed' olayı üret
   */
  constructor({ fs, root, name, selfNotify = false }) {
    this.fs = fs;
    this.root = root;
    this.name = name;
    this.selfNotify = selfNotify;
    /** Dosya kurtarma: notların eski sürümleri (.defter/history). */
    this.history = new History(fs);
  }

  on(event, fn) {
    if (!this.#listeners.has(event)) this.#listeners.set(event, new Set());
    this.#listeners.get(event).add(fn);
    return this;
  }

  off(event, fn) {
    this.#listeners.get(event)?.delete(fn);
    return this;
  }

  emit(event, ...args) {
    for (const fn of [...(this.#listeners.get(event) ?? [])]) fn(...args);
  }

  /** Kasa içi göreli yolu doğrular; dosya sistemine verilecek (sadeleşmiş) yolu döndürür. */
  check(rel) {
    const raw = String(rel);
    const norm = normalize(raw);
    if (!norm || raw.startsWith('/') || norm === '..' || norm.startsWith('../')) throw new Error(L`Geçersiz yol: ${rel}`);
    if (norm.split('/').some(isIgnoredName)) throw new Error(L`Gizli yol kullanılamaz: ${rel}`);
    return norm;
  }

  async open() {
    this.index.clear();
    await this.#scan('');
    return this;
  }

  async close() {
    clearTimeout(this.#timer);
  }

  /** Bir yolun değiştiğini (kısa bir gecikmeyle, toplu olarak) 'changed' olayıyla duyurur. */
  notify(rel) {
    this.#pending.add(rel);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      const paths = [...this.#pending];
      this.#pending.clear();
      this.emit('changed', paths);
    }, 150);
  }

  /** Kasanın kendi yazdığı yol: izleyici yoksa duyurulur. */
  #touched(...rels) {
    for (const rel of rels) this.#stamps.delete(rel);
    if (this.selfNotify) for (const rel of rels) this.notify(rel);
  }

  /** İndeksi diskten baştan kurar ve (önceki + yeni) bütün yolları değişmiş sayar. Dosya izleyici olmayan ortamlar için "Yenile". */
  async rescan() {
    const before = this.index.allPaths();
    // Dosya sistemi klasör listesinde boyut ve değişiklik zamanı veriyorsa (Capacitor) değişmemiş notlar yeniden okunmaz.
    const reuse = { notes: new Map(this.index.notes), stamps: this.#stamps };
    this.#stamps = new Map();
    this.index.clear();
    await this.#scan('', reuse);
    for (const p of new Set([...before, ...this.index.allPaths()])) this.notify(p);
    this.notify('');
  }

  async #scan(dir, reuse = null) {
    const entries = await this.fs.readdir(dir);
    // Yarıda kalmış şifreli kayıt: asıl dosya yoksa geçici dosya tamdır (silme, yazma doğrulandıktan sonra olur).
    for (const e of [...entries]) {
      if (!e.isFile || !e.name.startsWith('.') || !e.name.endsWith(TEMP)) continue;
      const name = e.name.slice(1, -TEMP.length);
      const at = (n) => (dir ? `${dir}/${n}` : n);
      if (entries.some((x) => x.name === name)) await this.fs.remove(at(e.name)).catch(() => {});
      else if (await this.fs.rename(at(e.name), at(name)).then(() => true, () => false)) entries.push({ name, isDir: false, isFile: true });
    }
    await Promise.all(
      entries.map(async (e) => {
        if (isIgnoredName(e.name)) return;
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.isDir) return this.#scan(rel, reuse);
        if (!e.isFile) return;
        const stamp = e.mtime != null && e.size != null ? `${e.mtime}:${e.size}` : null;
        if (stamp) this.#stamps.set(rel, stamp);
        const old = stamp && reuse?.stamps.get(rel) === stamp ? reuse.notes.get(rel) : null;
        if (old) this.index.keep(rel, old);
        else await this.indexFile(rel);
      }),
    );
  }

  /** Dosyayı diskten okuyup indekse alır (not ise içeriğiyle); dosya yoksa indeksten düşürür. */
  async indexFile(rel) {
    if (!isNotePath(rel)) return this.index.addFile(rel);
    try {
      this.index.setNote(rel, await this.fs.readText(rel));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      this.index.remove(rel);
    }
  }

  async tree(dir = '') {
    const entries = await this.fs.readdir(dir);
    // Dosyaların zamanları (ağaç sıralaması için) koşut okunur; okunamayan dosya 0 alır.
    const file = async (name, rel) => {
      const st = await this.fs.stat(rel).catch(() => null);
      return { type: 'file', name, path: rel, mtime: st?.mtime ?? 0, ctime: st?.ctime ?? 0 };
    };
    const out = (
      await Promise.all(
        entries.map((e) => {
          if (isIgnoredName(e.name)) return null;
          const rel = dir ? `${dir}/${e.name}` : e.name;
          if (e.isDir) return this.tree(rel).then((children) => ({ type: 'dir', name: e.name, path: rel, children }));
          if (e.isFile && isNotePath(e.name)) return file(e.name.slice(0, -3), rel);
          if (e.isFile && isCanvasPath(e.name)) return file(e.name.slice(0, -7), rel);
          // Görsel, ses, video ve PDF dosyaları uzantılarıyla listelenir (sekmede görüntüleyiciyle açılır).
          if (e.isFile && isMediaPath(e.name)) return file(e.name, rel);
          return null;
        }),
      )
    ).filter(Boolean);
    return out.sort((a, b) => (a.type === b.type ? collator.compare(a.name, b.name) : a.type === 'dir' ? -1 : 1));
  }

  async snapshot() {
    return {
      tree: await this.tree(),
      notes: [...this.index.notes].map(([p, n]) => ({ path: p, tags: n.tags, aliases: n.aliases, ...(n.encrypted && { encrypted: true }) })),
      files: [...this.index.files],
    };
  }

  async read(rel) {
    return this.fs.readText(this.check(rel));
  }

  /**
   * Şifreli bir notun üzerine düz metin yazılmaz (eski metni tutan başka bir pencere, eklenti…): yalnız
   * kullanıcı şifreyi kaldırırken `decrypt: true` verilir.
   * @param {{ decrypt?: boolean }} [opts]
   */
  async write(rel, content, { decrypt = false } = {}) {
    if (!isNotePath(rel) && !isCanvasPath(rel)) throw new Error(L('Yalnızca .md ve .canvas dosyaları yazılabilir'));
    const file = this.check(rel);
    const sealed = isEncrypted(content);
    const wasSealed = !!this.index.notes.get(rel)?.encrypted;
    if (wasSealed && !sealed && !decrypt) throw new Error(L('Bu not şifreli; üzerine şifresiz metin yazılmadı.'));
    await this.fs.mkdir(dirname(file));
    await this.history.beforeWrite(rel, content); // Hata fırlatmaz; kayıt geçmiş yüzünden bozulmaz.
    if (sealed || wasSealed) await this.#replace(file, content);
    else await this.fs.writeText(file, content);
    // Canvas not değildir: indekste "dosya" olarak kalır (bağlantıları ve araması yoktur).
    if (isCanvasPath(rel)) this.index.addFile(rel);
    else this.index.setNote(rel, content);
    this.#touched(rel);
  }

  /** Dosyayı, yazma yarıda kalsa da eskisi ya da yenisi bütün duracak biçimde değiştirir (şifreli notlar). */
  async #replace(file, content) {
    if (this.fs.replaceText) return this.fs.replaceText(file, content);
    const name = file.split('/').pop();
    const temp = file.slice(0, file.length - name.length) + `.${name}${TEMP}`;
    try {
      await this.fs.writeText(temp, content);
      if ((await this.fs.readText(temp)) !== content) throw new Error(L('Kayıt doğrulanamadı; eski dosya korunuyor.'));
      // Var olan dosyanın üstüne adlandırmayan sistemlerde (bazı Android sürümleri) önce eski dosya kaldırılır;
      // tam ortada kesilirse doğrulanmış geçici dosyayı bir sonraki açılış (#scan) yerine koyar.
      await this.fs.rename(temp, file).catch(async (err) => {
        if (!(await this.fs.exists(temp)) || !(await this.fs.exists(file))) throw err;
        await this.fs.remove(file);
        await this.fs.rename(temp, file).catch(() => this.fs.writeText(file, content));
      });
      await this.fs.remove(temp).catch(() => {});
    } catch (err) {
      if (await this.fs.exists(file).catch(() => false)) await this.fs.remove(temp).catch(() => {});
      throw err;
    }
  }

  /**
   * Bir bağlantısız anmayı `[[bağlantı]]`ya çevirir. Dosya diskten yeniden okunur; anma artık
   * aynı yerde değilse (not bu arada değişmişse) hiçbir şey yazılmaz.
   * @param {string} rel anmanın geçtiği not
   * @param {string} text satırın start..end aralığında beklenen metin
   * @param {string} link bağlantı hedefi ("Ad" ya da "klasör/Ad")
   */
  async linkMention(rel, line, start, end, text, link) {
    const at = { line: Number(line), start: Number(start), end: Number(end), text: String(text) };
    const next = linkMention(await this.read(rel), at, String(link));
    if (next == null) throw new Error(L('Not bu arada değişmiş; anma artık aynı yerde değil.'));
    await this.write(rel, next);
  }

  /** Tablo görünümü satırları: indeksteki özelliklere dosyanın oluşturma/değişiklik zamanları eklenir. */
  async tableRows(query, opts) {
    const rows = this.index.tableRows(query, opts);
    await Promise.all(
      rows.map(async (row) => {
        const st = await this.fs.stat(row.path).catch(() => null);
        row.mtime = st ? st.mtime : null;
        row.ctime = st ? st.ctime : null;
      }),
    );
    return rows;
  }

  /**
   * Tablo görünümünde hücre düzenleme: notun frontmatter'ında tek bir özelliği yazar (null: siler).
   * Dosya diskten yeniden okunur; yalnız o anahtarın satırları değişir (shared/table-view.js).
   */
  async setProperty(rel, key, value) {
    if (!isNotePath(rel)) throw new Error(L('Yalnızca notların özellikleri düzenlenebilir'));
    const scalar = (v) => v == null || ['string', 'number', 'boolean'].includes(typeof v);
    if (!(scalar(value) || (Array.isArray(value) && value.every(scalar)))) throw new Error(L('Geçersiz özellik değeri'));
    const old = await this.read(rel);
    if (isEncrypted(old)) throw new Error(L('Bu not şifreli; özellikleri tablodan değiştirilemez.'));
    const next = setProperty(old, String(key), value);
    if (next !== old) await this.write(rel, next);
  }

  /** Not yoksa oluşturur; varsa dokunmaz. */
  async create(rel, content = '') {
    if (!isNotePath(rel) && !isCanvasPath(rel)) rel += '.md';
    const file = this.check(rel);
    await this.fs.mkdir(dirname(file));
    try {
      await this.fs.writeText(file, content, { exclusive: true });
      if (isCanvasPath(rel)) this.index.addFile(rel);
      else this.index.setNote(rel, content);
      this.#touched(rel);
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    return rel;
  }

  /** Yapıştırılan/bırakılan eki (görsel, ses, video, PDF) kasaya yazar; ad çakışırsa numara ekler. Göreli yolu döndürür. */
  async saveAttachment(name, data, dir = 'Ekler') {
    const clean = String(name).split(/[\\/]/).pop().replace(/[\\/:*?"<>|#^[\]]/g, '').trim();
    if (!isMediaPath(clean)) throw new Error(L`Desteklenmeyen dosya türü: ${name}`);
    const ext = extname(clean);
    const stem = clean.slice(0, -ext.length) || 'dosya';
    await this.fs.mkdir(this.check(dir));
    for (let i = 0; ; i++) {
      const rel = `${dir}/${stem}${i ? ` ${i}` : ''}${ext}`;
      try {
        await this.fs.writeBytes(this.check(rel), data, { exclusive: true });
        this.index.addFile(rel);
        this.#touched(rel);
        return rel;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  }

  async mkdir(rel) {
    await this.fs.mkdir(this.check(rel));
    this.#touched(rel);
  }

  /** Dosya ya da klasörü taşır ve ona işaret eden bağlantıları günceller. */
  async rename(from, to) {
    const fileFrom = this.check(from);
    const fileTo = this.check(to);
    if (from === to) return;
    if (from.toLowerCase() !== to.toLowerCase() && (await this.fs.exists(fileTo))) {
      throw new Error(L`Zaten var: ${to}`);
    }
    if ((to + '/').startsWith(from + '/')) throw new Error(L('Klasör kendi içine taşınamaz'));

    const mapping = new Map();
    for (const p of this.index.allPaths()) {
      if (p === from) mapping.set(p, to);
      else if (p.startsWith(from + '/')) mapping.set(p, to + p.slice(from.length));
    }
    const edits = this.index.planRename(mapping);

    await this.fs.mkdir(dirname(fileTo));
    await this.fs.rename(fileFrom, fileTo);
    await this.history.rename(from, to);
    this.index.applyRename(mapping);
    this.#touched(from, to, ...mapping.keys(), ...mapping.values());
    for (const [oldPath, content] of edits) {
      await this.write(mapping.get(oldPath) ?? oldPath, content);
    }
    return [...[...edits.keys()].map((p) => mapping.get(p) ?? p), ...(await this.#remapCanvases(mapping))];
  }

  /** Taşınan dosyaları gösteren canvas kartlarının `file` yollarını günceller; değişen canvas yollarını döndürür. */
  async #remapCanvases(mapping) {
    const changed = [];
    for (const rel of [...this.index.files].filter(isCanvasPath)) {
      try {
        const next = remapCanvasFiles(await this.read(rel), mapping);
        if (next == null) continue;
        await this.write(rel, next);
        changed.push(rel);
      } catch {
        // Okunamayan canvas taşımayı engellemesin.
      }
    }
    return changed;
  }

  /**
   * Kasa genelinde bul ve değiştir. Hangi notların etkileneceği indeksten, eşleşmeler ise yazmadan
   * hemen önce diskten okunan içerikten hesaplanır; böylece eskimiş bir önizleme uygulanamaz.
   * @param {{caseSensitive?: boolean, paths?: string[] | null}} [opts] paths: yalnız bu notlar
   * @returns {Promise<{notes: number, matches: number, changed: string[], failed: {path: string, error: string}[], reason?: string}>}
   */
  async replaceAll(query, replacement, { caseSensitive = false, paths = null } = {}) {
    const result = { notes: 0, matches: 0, changed: [], failed: [] };
    const plan = this.index.replacePlan(query, replacement, { caseSensitive, paths, maxLines: 0 });
    if (plan.reason) return { ...result, reason: plan.reason };
    const { clause } = replaceTarget(String(query));
    for (const { path: rel } of plan.notes) {
      try {
        const next = planReplace(await this.read(rel), clause, String(replacement), { caseSensitive, maxLines: 0 });
        if (!next.count) continue;
        await this.write(rel, next.content);
        result.notes++;
        result.matches += next.count;
        result.changed.push(rel);
      } catch (err) {
        result.failed.push({ path: rel, error: String(err?.message ?? err) });
      }
    }
    return result;
  }

  /** İndeksten düşürür; dosyanın kendisini çağıran taraf (çöp kutusu) kaldırır. */
  forget(rel) {
    const gone = this.index.allPaths().filter((p) => p === rel || p.startsWith(rel + '/'));
    this.index.remove(rel);
    this.index.removeTree(rel);
    this.#touched(rel, ...gone);
  }

  /**
   * Sistem çöp kutusu olmayan ortamlar için silme: dosya ya da klasör kasadaki `.trash/` klasörüne
   * taşınır (aynı adda bir şey varsa zaman damgası eklenir). Notların son hâli önce geçmişe alınır.
   * @returns {Promise<string>} çöp kutusundaki yol
   */
  async trash(rel, now = Date.now()) {
    const file = this.check(rel);
    await this.history.snapshotTree(rel); // Silinen notlar “Dosya kurtarma”dan geri getirilebilsin.
    const name = file.split('/').pop();
    const ext = extname(name);
    let target = `${TRASH_DIR}/${name}`;
    if (await this.fs.exists(target)) {
      const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
      target = `${TRASH_DIR}/${ext ? name.slice(0, -ext.length) : name} ${stamp}${ext}`;
    }
    await this.fs.mkdir(TRASH_DIR);
    await this.fs.rename(file, target);
    this.forget(rel);
    return target;
  }
}
