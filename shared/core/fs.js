// Kasa dosya sistemi arayüzü. Çekirdek (shared/core) diske yalnız bu arayüzle dokunur:
//   masaüstü → electron/node-fs.js (node:fs), mobil → src/mobile/capfs.ts (Capacitor Filesystem),
//   tarayıcı/sınama → aşağıdaki MemoryFs.
//
// Bütün yollar kasa köküne göredir, `/` ayraçlıdır ve başında `/` yoktur ('' = kök).
// Hatalar Node'daki gibi `code` taşır: en az 'ENOENT' (yok) ve 'EEXIST' (özel yazmada var).
//
/**
 * @typedef {{ name: string, isDir: boolean, isFile: boolean, size?: number, mtime?: number }} DirEntry  size/mtime isteğe bağlı (ucuzsa)
 * @typedef {{ isDir: boolean, isFile: boolean, size: number, mtime: number, ctime: number }} FileStat  zamanlar epoch ms
 * @typedef {object} VaultFs
 * @property {(p: string) => Promise<string>} readText  UTF-8
 * @property {(p: string) => Promise<Uint8Array>} readBytes
 * @property {(p: string, text: string, opts?: { exclusive?: boolean }) => Promise<void>} writeText  üst klasör var olmalı
 * @property {(p: string, bytes: Uint8Array, opts?: { exclusive?: boolean }) => Promise<void>} writeBytes
 * @property {(p: string, text: string) => Promise<void>} [replaceText]  bölünmez değiştirme (varsa); yoksa çekirdek geçici dosya + rename kullanır
 * @property {(p: string) => Promise<DirEntry[]>} readdir
 * @property {(p: string) => Promise<FileStat>} stat
 * @property {(p: string) => Promise<void>} mkdir  üst klasörlerle birlikte; varsa hata vermez
 * @property {(from: string, to: string) => Promise<void>} rename  dosya ya da klasör
 * @property {(p: string) => Promise<void>} remove  dosya ya da klasör (içiyle); yoksa hata vermez
 * @property {(p: string) => Promise<boolean>} exists
 * @property {(p: string, ms: number) => Promise<void>} [utimes] değişiklik zamanını ayarlar (içe aktarma; isteğe bağlı)
 */

import { dirname, normalize } from './path.js';

export function fsError(code, message) {
  return Object.assign(new Error(`${code}: ${message}`), { code });
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Bellekte dosya sistemi. Sınamalarda ve tarayıcıda (src/mobile/webfs.ts bunu IndexedDB'ye yazarak
 * kalıcı kılar) kullanılır. `onChange` her değişiklikten sonra çağrılır:
 *   { type: 'put', path, file } | { type: 'del', path } | { type: 'mkdir', path }
 * @implements {VaultFs}
 */
export class MemoryFs {
  /** @type {Map<string, { bytes: Uint8Array, mtime: number, ctime: number }>} */
  files = new Map();
  /** @type {Set<string>} */
  dirs = new Set(['']);
  now = Date.now;
  /** @type {(change: { type: string, path: string, file?: { bytes: Uint8Array, mtime: number, ctime: number } }) => void} */
  onChange = () => {};

  /** @param {Record<string, string | Uint8Array>} [initial] */
  constructor(initial = {}) {
    for (const [p, content] of Object.entries(initial)) {
      const path = normalize(p);
      this.#mkdirs(dirname(path));
      const t = this.now();
      this.files.set(path, { bytes: typeof content === 'string' ? encoder.encode(content) : content, mtime: t, ctime: t });
    }
  }

  #mkdirs(p) {
    for (let d = p; d && !this.dirs.has(d); d = dirname(d)) {
      if (this.files.has(d)) throw fsError('ENOTDIR', d);
      this.dirs.add(d);
      this.onChange({ type: 'mkdir', path: d });
    }
  }

  #file(p) {
    const f = this.files.get(normalize(p));
    if (!f) throw fsError(this.dirs.has(normalize(p)) ? 'EISDIR' : 'ENOENT', p);
    return f;
  }

  async readText(p) {
    return decoder.decode(this.#file(p).bytes);
  }

  async readBytes(p) {
    return this.#file(p).bytes;
  }

  async writeText(p, text, opts) {
    return this.writeBytes(p, encoder.encode(String(text)), opts);
  }

  async writeBytes(p, bytes, { exclusive = false } = {}) {
    const path = normalize(p);
    if (!path || this.dirs.has(path)) throw fsError('EISDIR', p);
    if (!this.dirs.has(dirname(path))) throw fsError('ENOENT', p);
    const old = this.files.get(path);
    if (old && exclusive) throw fsError('EEXIST', p);
    const t = this.now();
    const file = { bytes: new Uint8Array(bytes), mtime: t, ctime: old?.ctime ?? t };
    this.files.set(path, file);
    this.onChange({ type: 'put', path, file });
  }

  async readdir(p) {
    const dir = normalize(p);
    if (!this.dirs.has(dir)) throw fsError(this.files.has(dir) ? 'ENOTDIR' : 'ENOENT', p);
    const prefix = dir ? dir + '/' : '';
    const direct = (path) => path.startsWith(prefix) && path.length > prefix.length && !path.includes('/', prefix.length);
    return [
      ...[...this.dirs].filter(direct).map((d) => ({ name: d.slice(prefix.length), isDir: true, isFile: false })),
      ...[...this.files.keys()].filter(direct).map((f) => ({ name: f.slice(prefix.length), isDir: false, isFile: true })),
    ];
  }

  async stat(p) {
    const path = normalize(p);
    if (this.dirs.has(path)) return { isDir: true, isFile: false, size: 0, mtime: 0, ctime: 0 };
    const f = this.#file(p);
    return { isDir: false, isFile: true, size: f.bytes.length, mtime: f.mtime, ctime: f.ctime };
  }

  async mkdir(p) {
    this.#mkdirs(normalize(p));
  }

  async rename(from, to) {
    const a = normalize(from);
    const b = normalize(to);
    if (a === b) return;
    if (!this.dirs.has(dirname(b))) throw fsError('ENOENT', to);
    if (this.files.has(a)) {
      if (this.dirs.has(b)) throw fsError('EISDIR', to);
      const file = this.files.get(a);
      this.files.delete(a);
      this.onChange({ type: 'del', path: a });
      this.files.set(b, file);
      this.onChange({ type: 'put', path: b, file });
      return;
    }
    if (!this.dirs.has(a)) throw fsError('ENOENT', from);
    if (this.files.has(b) || [...this.dirs, ...this.files.keys()].some((x) => x.startsWith(b + '/'))) throw fsError('ENOTEMPTY', to);
    const move = (x) => b + x.slice(a.length);
    for (const d of [...this.dirs].filter((x) => x === a || x.startsWith(a + '/')).sort()) {
      this.dirs.delete(d);
      this.onChange({ type: 'del', path: d });
      this.dirs.add(move(d));
      this.onChange({ type: 'mkdir', path: move(d) });
    }
    for (const [f, file] of [...this.files].filter(([x]) => x.startsWith(a + '/'))) {
      this.files.delete(f);
      this.onChange({ type: 'del', path: f });
      this.files.set(move(f), file);
      this.onChange({ type: 'put', path: move(f), file });
    }
  }

  async remove(p) {
    const path = normalize(p);
    if (!path) return;
    for (const x of [...this.files.keys(), ...this.dirs]) {
      if (x !== path && !x.startsWith(path + '/')) continue;
      this.files.delete(x);
      this.dirs.delete(x);
      this.onChange({ type: 'del', path: x });
    }
  }

  async exists(p) {
    const path = normalize(p);
    return this.dirs.has(path) || this.files.has(path);
  }
}
