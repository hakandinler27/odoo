import path from 'node:path';
import chokidar from 'chokidar';
import { isIgnoredName, VaultCore } from '../shared/core/vault.js';
import { L } from '../shared/i18n.js';
import { nodeFs } from './node-fs.js';

/**
 * Diskteki bir not klasörü: dosya işlemleri, indeks ve dosya izleyici.
 * Not mantığının tamamı shared/core/vault.js içindedir (mobil sürümle ortak) ve diske yalnız
 * dosya sistemi arayüzüyle dokunur; burada ona node:fs, mutlak yollar ve chokidar izleyicisi eklenir.
 */
export class Vault extends VaultCore {
  #watcher = null;

  constructor(root) {
    const abs = path.resolve(root);
    super({ fs: nodeFs(abs), root: abs, name: path.basename(abs) });
  }

  /** Kasa içi göreli yolu doğrular ve mutlak yola çevirir. */
  abs(rel) {
    const abs = path.resolve(this.root, rel);
    const back = path.relative(this.root, abs);
    if (!back || back.startsWith('..') || path.isAbsolute(back)) {
      throw new Error(L`Geçersiz yol: ${rel}`);
    }
    if (back.split(path.sep).some(isIgnoredName)) throw new Error(L`Gizli yol kullanılamaz: ${rel}`);
    return abs;
  }

  rel(abs) {
    return path.relative(this.root, abs).split(path.sep).join('/');
  }

  /** Çekirdeğin yol denetimi masaüstünde işletim sisteminin yol kurallarıyla (abs) yapılır. */
  check(rel) {
    return this.rel(this.abs(rel));
  }

  async open({ watch = true } = {}) {
    await super.open();
    if (watch) this.#watch();
    return this;
  }

  async close() {
    await super.close();
    await this.#watcher?.close();
    this.#watcher = null;
  }

  #watch() {
    this.#watcher = chokidar.watch(this.root, {
      ignoreInitial: true,
      ignored: (p) => this.rel(p).split('/').some(isIgnoredName),
    });
    const upsert = async (p) => {
      const rel = this.rel(p);
      await this.indexFile(rel).catch(() => {});
      this.notify(rel);
    };
    this.#watcher
      .on('add', upsert)
      .on('change', upsert)
      .on('unlink', (p) => {
        this.index.remove(this.rel(p));
        this.notify(this.rel(p));
      })
      .on('addDir', (p) => this.notify(this.rel(p)))
      .on('unlinkDir', (p) => {
        this.index.removeTree(this.rel(p));
        this.notify(this.rel(p));
      })
      .on('error', () => {});
  }
}
