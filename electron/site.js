// "Web sitesi olarak dışa aktar": arayüzün ürettiği dosyaları seçilen klasöre yazar.
// Her yol burada doğrulanır (shared/site.js: safeRelPath); klasörün dışına hiçbir şey yazılmaz ve
// önceki dışa aktarmanın işaret dosyasında (.defter-site) listelenmeyen hiçbir dosyaya dokunulmaz.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { L } from '../shared/i18n.js';
import { isMediaPath } from '../shared/media.js';
import { folderState, isInside, MARKER, markerHeader, markerLine, parseMarker, safeRelPath } from '../shared/site.js';

const exists = (p) => fs.lstat(p).then(() => true, () => false);

/** Klasörün durumu: boş mu, önceki bir dışa aktarma mı, yoksa başka dosyalar mı içeriyor? */
export async function inspectFolder(dir) {
  const entries = await fs.readdir(dir);
  let marker = null;
  if (entries.includes(MARKER)) {
    const stat = await fs.lstat(path.join(dir, MARKER));
    if (stat.isFile()) marker = parseMarker(await fs.readFile(path.join(dir, MARKER), 'utf8'));
  }
  return { state: folderState(entries.filter((e) => e !== MARKER || !marker), !!marker), marker, entries: entries.length };
}

/** Tek bir dışa aktarma oturumu: begin() → write()/copy()… → finish(). */
export class SiteWriter {
  /** @param {string} root hedef klasör (mutlak yol) */
  constructor(root) {
    this.root = path.resolve(root);
    this.realRoot = this.root;
    /** Bu oturumda yazılan göreli yollar. */
    this.written = new Set();
    this.handle = null;
    this.meta = {};
    this.queue = Promise.resolve();
  }

  /** Göreli yolu doğrular ve mutlak yola çevirir; klasörün dışına çıkan her şey hata verir. */
  resolve(rel) {
    const safe = safeRelPath(rel);
    if (!safe) throw new Error(L`Geçersiz çıktı yolu: ${String(rel).slice(0, 120)}`);
    const abs = path.join(this.root, ...safe.split('/'));
    if (!isInside(this.root, abs, path.sep) || abs === this.root) throw new Error(L`Yol klasörün dışına çıkıyor: ${safe}`);
    return { safe, abs };
  }

  /** Üst dizin gerçekten (sembolik bağlar çözüldükten sonra) klasörün içinde mi? */
  async checkParent(abs) {
    const real = await fs.realpath(path.dirname(abs));
    if (!isInside(this.realRoot, real, path.sep)) throw new Error(L('Yol bir sembolik bağ üzerinden klasörün dışına çıkıyor'));
  }

  /**
   * Klasörü hazırlar: boş değilse ve işaret dosyası yoksa reddeder; varsa yalnız orada listelenen dosyaları siler.
   * @param {Record<string, unknown>} [meta] işaret dosyasına yazılacak bilgiler (başlık vb.)
   * @returns {Promise<{removed: number}>}
   */
  async begin(meta = {}) {
    await fs.mkdir(this.root, { recursive: true });
    this.realRoot = await fs.realpath(this.root);
    const { state, marker } = await inspectFolder(this.root);
    if (state === 'blocked') throw new Error(L('Klasör boş değil ve daha önce Onedaisy Note ile oluşturulmuş bir site içermiyor'));
    let removed = 0;
    const emptied = new Set();
    for (const rel of marker?.files ?? []) {
      const { abs } = this.resolve(rel);
      const stat = await fs.lstat(abs).catch(() => null);
      if (!stat || stat.isDirectory()) continue;
      await this.checkParent(abs);
      await fs.unlink(abs);
      removed++;
      for (let dir = path.dirname(abs); dir !== this.root && isInside(this.root, dir, path.sep); dir = path.dirname(dir)) emptied.add(dir);
    }
    // Boşalan dizinler (en derinden başlayarak); içinde başka dosya olan dizin silinmez.
    for (const dir of [...emptied].sort((a, b) => b.length - a.length)) await fs.rmdir(dir).catch(() => {});
    this.meta = { ...meta, exported: new Date().toISOString() };
    const file = path.join(this.root, MARKER);
    await fs.writeFile(file, markerHeader({ ...this.meta, complete: false }));
    this.handle = await fs.open(file, 'a');
    return { removed };
  }

  /** Yolu, dosya yazılmadan önce işaret dosyasına ekler (yarıda kesilse de sonraki dışa aktarma temizleyebilsin). */
  async claim(rel) {
    if (!this.handle) throw new Error(L('Dışa aktarma başlatılmadı'));
    const { safe, abs } = this.resolve(rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await this.checkParent(abs);
    const again = this.written.has(safe);
    if (!again) {
      if (await exists(abs)) throw new Error(L`Klasörde bu siteye ait olmayan bir dosya var: ${safe}`);
      this.written.add(safe);
      await (this.queue = this.queue.then(() => this.handle.appendFile(markerLine(safe))));
    }
    return { abs, again };
  }

  /** @param {string} rel @param {string | Uint8Array} data */
  async write(rel, data) {
    const { abs, again } = await this.claim(rel);
    await fs.writeFile(abs, data, { flag: again ? 'w' : 'wx' });
  }

  /** @param {string} source kopyalanacak dosyanın mutlak yolu */
  async copy(source, rel) {
    const { abs, again } = await this.claim(rel);
    await fs.copyFile(source, abs, again ? 0 : fs.constants.COPYFILE_EXCL);
  }

  /** İşaret dosyasını son haliyle yazar. complete: dışa aktarma sonuna kadar gitti mi. */
  async finish(complete = true) {
    if (!this.handle) throw new Error(L('Dışa aktarma başlatılmadı'));
    await this.queue.catch(() => {});
    await this.handle.close();
    this.handle = null;
    const files = [...this.written].sort();
    await fs.writeFile(path.join(this.root, MARKER), markerHeader({ ...this.meta, complete: !!complete }) + files.map(markerLine).join(''));
    return { dir: this.root, files: files.length };
  }
}

/**
 * IPC uçları. Arayüz yalnız kullanıcının az önce pencereden seçtiği klasöre yazdırabilir.
 * @param {{ipcMain: any, dialog: any, shell: any, BrowserWindow: any, readConfig: () => Promise<any>,
 *   writeConfig: (patch: any) => Promise<void>, requireVault: () => any, documents: () => string}} deps
 */
export function registerSiteIpc({ ipcMain, dialog, shell, BrowserWindow, readConfig, writeConfig, requireVault, documents }) {
  /** Pencere başına: seçilen klasör, süren oturum ve son tamamlanan site. */
  const state = new Map();
  const of = (e) => {
    const id = e.sender.id;
    if (!state.has(id)) {
      state.set(id, { chosen: null, writer: null, last: null });
      e.sender.once('destroyed', () => {
        void state.get(id)?.writer?.finish(false).catch(() => {});
        state.delete(id);
      });
    }
    return state.get(id);
  };
  const session = (e) => {
    const { writer } = of(e);
    if (!writer) throw new Error(L('Dışa aktarma başlatılmadı'));
    return writer;
  };

  ipcMain.handle('site:chooseFolder', async (e) => {
    const vault = requireVault();
    const config = await readConfig();
    const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      title: L('Sitenin yazılacağı klasörü seç'),
      buttonLabel: L('Bu klasöre aktar'),
      defaultPath: config.siteDirs?.[vault.root] || config.siteDir || documents(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const dir = path.resolve(res.filePaths[0]);
    // Site kasanın içine yazılmaz: çıktı dosyaları kasaya not/ek olarak karışırdı.
    const inVault = isInside(path.resolve(vault.root), dir, path.sep);
    const info = await inspectFolder(dir);
    of(e).chosen = dir;
    return { dir, state: inVault ? 'vault' : info.state, previous: info.marker?.files.length ?? 0 };
  });

  ipcMain.handle('site:begin', async (e, dir, meta) => {
    const vault = requireVault();
    const s = of(e);
    if (typeof dir !== 'string' || !s.chosen || path.resolve(dir) !== s.chosen) throw new Error(L('Klasör seçilmedi'));
    if (isInside(path.resolve(vault.root), s.chosen, path.sep)) throw new Error(L('Site kasanın içine yazılamaz'));
    await s.writer?.finish(false).catch(() => {});
    const writer = new SiteWriter(s.chosen);
    const title = String(meta?.title ?? '').slice(0, 200);
    const res = await writer.begin({ title });
    s.writer = writer;
    await writeConfig({ siteDir: s.chosen, siteDirs: { ...(await readConfig()).siteDirs, [vault.root]: s.chosen } }).catch(() => {});
    return res;
  });

  ipcMain.handle('site:write', (e, rel, data) => {
    const bytes = typeof data === 'string' ? data : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
    return session(e).write(rel, bytes);
  });

  // Yalnız kasadaki ek dosyalar (görsel, ses, video, PDF) kopyalanır; notlar ve gizli dizinler (.defter) asla.
  ipcMain.handle('site:copy', (e, vaultRel, rel) => {
    const source = String(vaultRel ?? '').replace(/\\/g, '/');
    if (!isMediaPath(source) || source.split('/').some((part) => !part || part.startsWith('.'))) {
      throw new Error(L`Bu dosya siteye kopyalanamaz: ${source.slice(0, 120)}`);
    }
    return session(e).copy(requireVault().abs(source), rel);
  });

  ipcMain.handle('site:finish', async (e, manifest) => {
    const s = of(e);
    const res = await session(e).finish(manifest?.complete !== false);
    s.writer = null;
    if (manifest?.complete !== false) s.last = res.dir;
    return res;
  });

  // Yalnız az önce dışa aktarılan site açılabilir; arayüz keyfi bir yol veremez.
  ipcMain.handle('site:open', async (e, what) => {
    const dir = of(e).last;
    if (!dir) return L('Site yok');
    if (what === 'browser') {
      await shell.openExternal(pathToFileURL(path.join(dir, 'index.html')).toString());
      return '';
    }
    return shell.openPath(dir);
  });
}
