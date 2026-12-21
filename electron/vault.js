import fs from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import chokidar from 'chokidar';
import { isCanvasPath, remapCanvasFiles } from '../shared/canvas.js';
import { isNotePath, linkMention } from '../shared/links.js';
import { isMediaPath } from '../shared/media.js';
import { History } from './history.js';
import { planReplace, replaceTarget } from '../shared/replace.js';
import { setProperty } from '../shared/table-view.js';
import { VaultIndex } from './vault-index.js';

const isIgnoredName = (name) => name.startsWith('.') || name === 'node_modules';
const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });

/** Diskteki bir not klasörü: dosya işlemleri, indeks ve dosya izleyici. */
export class Vault extends EventEmitter {
  index = new VaultIndex();
  #watcher = null;
  #pending = new Set();
  #timer = null;

  constructor(root) {
    super();
    this.root = path.resolve(root);
    this.name = path.basename(this.root);
    /** Dosya kurtarma: notların eski sürümleri (.defter/history). */
    this.history = new History(this.root);
  }

  /** Kasa içi göreli yolu doğrular ve mutlak yola çevirir. */
  abs(rel) {
    const abs = path.resolve(this.root, rel);
    const back = path.relative(this.root, abs);
    if (!back || back.startsWith('..') || path.isAbsolute(back)) {
      throw new Error(`Geçersiz yol: ${rel}`);
    }
    if (back.split(path.sep).some(isIgnoredName)) throw new Error(`Gizli yol kullanılamaz: ${rel}`);
    return abs;
  }

  rel(abs) {
    return path.relative(this.root, abs).split(path.sep).join('/');
  }

  async open({ watch = true } = {}) {
    this.index.clear();
    await this.#scan('');
    if (watch) this.#watch();
    return this;
  }

  async close() {
    clearTimeout(this.#timer);
    await this.#watcher?.close();
    this.#watcher = null;
  }

  async #scan(dir) {
    const entries = await fs.readdir(path.join(this.root, dir), { withFileTypes: true });
    await Promise.all(
      entries.map(async (e) => {
        if (isIgnoredName(e.name)) return;
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.isDirectory()) await this.#scan(rel);
        else if (e.isFile()) await this.#indexFile(rel);
      }),
    );
  }

  async #indexFile(rel) {
    if (!isNotePath(rel)) return this.index.addFile(rel);
    try {
      this.index.setNote(rel, await fs.readFile(path.join(this.root, rel), 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      this.index.remove(rel);
    }
  }

  #watch() {
    this.#watcher = chokidar.watch(this.root, {
      ignoreInitial: true,
      ignored: (p) => this.rel(p).split('/').some(isIgnoredName),
    });
    const notify = (rel) => {
      this.#pending.add(rel);
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => {
        const paths = [...this.#pending];
        this.#pending.clear();
        this.emit('changed', paths);
      }, 150);
    };
    const upsert = async (p) => {
      const rel = this.rel(p);
      await this.#indexFile(rel).catch(() => {});
      notify(rel);
    };
    this.#watcher
      .on('add', upsert)
      .on('change', upsert)
      .on('unlink', (p) => {
        this.index.remove(this.rel(p));
        notify(this.rel(p));
      })
      .on('addDir', (p) => notify(this.rel(p)))
      .on('unlinkDir', (p) => {
        this.index.removeTree(this.rel(p));
        notify(this.rel(p));
      })
      .on('error', () => {});
  }

  async tree(dir = '') {
    const entries = await fs.readdir(path.join(this.root, dir), { withFileTypes: true });
    // Dosyaların zamanları (ağaç sıralaması için) koşut okunur; okunamayan dosya 0 alır.
    const file = async (name, rel) => {
      const st = await fs.stat(path.join(this.root, rel)).catch(() => null);
      return { type: 'file', name, path: rel, mtime: st?.mtimeMs ?? 0, ctime: (st?.birthtimeMs || st?.ctimeMs) ?? 0 };
    };
    const out = (
      await Promise.all(
        entries.map((e) => {
          if (isIgnoredName(e.name)) return null;
          const rel = dir ? `${dir}/${e.name}` : e.name;
          if (e.isDirectory()) return this.tree(rel).then((children) => ({ type: 'dir', name: e.name, path: rel, children }));
          if (e.isFile() && isNotePath(e.name)) return file(e.name.slice(0, -3), rel);
          if (e.isFile() && isCanvasPath(e.name)) return file(e.name.slice(0, -7), rel);
          // Görsel, ses, video ve PDF dosyaları uzantılarıyla listelenir (sekmede görüntüleyiciyle açılır).
          if (e.isFile() && isMediaPath(e.name)) return file(e.name, rel);
          return null;
        }),
      )
    ).filter(Boolean);
    return out.sort((a, b) => (a.type === b.type ? collator.compare(a.name, b.name) : a.type === 'dir' ? -1 : 1));
  }

  async snapshot() {
    return {
      tree: await this.tree(),
      notes: [...this.index.notes].map(([p, n]) => ({ path: p, tags: n.tags, aliases: n.aliases })),
      files: [...this.index.files],
    };
  }

  async read(rel) {
    return fs.readFile(this.abs(rel), 'utf8');
  }

  async write(rel, content) {
    if (!isNotePath(rel) && !isCanvasPath(rel)) throw new Error('Yalnızca .md ve .canvas dosyaları yazılabilir');
    const abs = this.abs(rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await this.history.beforeWrite(rel, content); // Hata fırlatmaz; kayıt geçmiş yüzünden bozulmaz.
    await fs.writeFile(abs, content, 'utf8');
    // Canvas not değildir: indekste "dosya" olarak kalır (bağlantıları ve araması yoktur).
    if (isCanvasPath(rel)) this.index.addFile(rel);
    else this.index.setNote(rel, content);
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
    if (next == null) throw new Error('Not bu arada değişmiş; anma artık aynı yerde değil.');
    await this.write(rel, next);
  }

  /** Tablo görünümü satırları: indeksteki özelliklere dosyanın oluşturma/değişiklik zamanları eklenir. */
  async tableRows(query, opts) {
    const rows = this.index.tableRows(query, opts);
    await Promise.all(
      rows.map(async (row) => {
        const st = await fs.stat(path.join(this.root, row.path)).catch(() => null);
        row.mtime = st ? st.mtimeMs : null;
        row.ctime = st ? st.birthtimeMs || st.ctimeMs : null;
      }),
    );
    return rows;
  }

  /**
   * Tablo görünümünde hücre düzenleme: notun frontmatter'ında tek bir özelliği yazar (null: siler).
   * Dosya diskten yeniden okunur; yalnız o anahtarın satırları değişir (shared/table-view.js).
   */
  async setProperty(rel, key, value) {
    if (!isNotePath(rel)) throw new Error('Yalnızca notların özellikleri düzenlenebilir');
    const scalar = (v) => v == null || ['string', 'number', 'boolean'].includes(typeof v);
    if (!(scalar(value) || (Array.isArray(value) && value.every(scalar)))) throw new Error('Geçersiz özellik değeri');
    const old = await this.read(rel);
    const next = setProperty(old, String(key), value);
    if (next !== old) await this.write(rel, next);
  }

  /** Not yoksa oluşturur; varsa dokunmaz. */
  async create(rel, content = '') {
    if (!isNotePath(rel) && !isCanvasPath(rel)) rel += '.md';
    const abs = this.abs(rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    try {
      await fs.writeFile(abs, content, { encoding: 'utf8', flag: 'wx' });
      if (isCanvasPath(rel)) this.index.addFile(rel);
      else this.index.setNote(rel, content);
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    return rel;
  }

  /** Yapıştırılan/bırakılan eki (görsel, ses, video, PDF) kasaya yazar; ad çakışırsa numara ekler. Göreli yolu döndürür. */
  async saveAttachment(name, data, dir = 'Ekler') {
    const clean = path.basename(String(name)).replace(/[\\/:*?"<>|#^[\]]/g, '').trim();
    if (!isMediaPath(clean)) throw new Error(`Desteklenmeyen dosya türü: ${name}`);
    const ext = path.extname(clean);
    const stem = clean.slice(0, -ext.length) || 'dosya';
    await fs.mkdir(this.abs(dir), { recursive: true });
    for (let i = 0; ; i++) {
      const rel = `${dir}/${stem}${i ? ` ${i}` : ''}${ext}`;
      try {
        await fs.writeFile(this.abs(rel), data, { flag: 'wx' });
        this.index.addFile(rel);
        return rel;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  }

  async mkdir(rel) {
    await fs.mkdir(this.abs(rel), { recursive: true });
  }

  /** Dosya ya da klasörü taşır ve ona işaret eden bağlantıları günceller. */
  async rename(from, to) {
    const absFrom = this.abs(from);
    const absTo = this.abs(to);
    if (from === to) return;
    if (from.toLowerCase() !== to.toLowerCase() && (await exists(absTo))) {
      throw new Error(`Zaten var: ${to}`);
    }
    if ((to + '/').startsWith(from + '/')) throw new Error('Klasör kendi içine taşınamaz');

    const mapping = new Map();
    for (const p of this.index.allPaths()) {
      if (p === from) mapping.set(p, to);
      else if (p.startsWith(from + '/')) mapping.set(p, to + p.slice(from.length));
    }
    const edits = this.index.planRename(mapping);

    await fs.mkdir(path.dirname(absTo), { recursive: true });
    await fs.rename(absFrom, absTo);
    await this.history.rename(from, to);
    this.index.applyRename(mapping);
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
    this.index.remove(rel);
    this.index.removeTree(rel);
  }
}

async function exists(p) {
  return fs.access(p).then(
    () => true,
    () => false,
  );
}
