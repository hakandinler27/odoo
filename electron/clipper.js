// Web sayfası kaydetme: sayfayı arayüzün isteğiyle indirir, asıl yazıyı işçide ayıklar, seçilen görselleri kasaya
// kaydeder. defter:// bağlantıları yalnız bekletilir ve pencereye bildirilir; burada hiçbiri indirme başlatmaz.
import { safeFences } from '../shared/html-md.js';
import { linkFromArgv, parseClipLink, PROTOCOL, sniffImage } from '../shared/clip/request.js';
import { L } from '../shared/i18n.js';
import { cleanName } from '../shared/import/util.js';
import { decodeHtml, safeFetch } from './safe-fetch.js';
import { startWorker } from './worker.js';

const MB = 1024 * 1024;
const MAX_IMAGES = 200;
const IMAGES_TOTAL = 150 * MB;

/**
 * @param {{ ipcMain: any, requireVault: () => any, testAllow?: string | null }} deps
 *   testAllow: yalnız uçtan uca sınama için izinli tek "127.0.0.1:port" (electron/main.js: paketlenmiş uygulamada hep null)
 */
export function registerClipIpc({ ipcMain, requireVault, testAllow = null }) {
  /** Pencere başına son indirilen sayfanın görselleri: arayüz yalnız bunları kaydettirebilir. */
  const state = new Map();
  const of = (e) => {
    const id = e.sender.id;
    if (!state.has(id)) {
      state.set(id, { abort: null, images: [], title: '' });
      e.sender.once('destroyed', () => {
        state.get(id)?.abort?.abort();
        state.delete(id);
      });
    }
    return state.get(id);
  };
  const begin = (s) => {
    s.abort?.abort();
    return (s.abort = new AbortController()).signal;
  };

  ipcMain.handle('clip:fetch', async (e, address) => {
    const s = of(e);
    s.images = [];
    const res = await safeFetch(String(address ?? ''), {
      signal: begin(s),
      accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5',
      acceptType: (t) => ['text/html', 'application/xhtml+xml', 'text/plain', 'text/markdown', ''].includes(t),
      allowHost: testAllow,
    });
    if (/^text\/(?:plain|markdown)$/.test(res.type)) {
      const url = new URL(res.url);
      let name = url.pathname.split('/').pop() || '';
      try {
        name = decodeURIComponent(name);
      } catch {}
      const title = name.replace(/\.\w+$/, '') || url.hostname;
      return { url: res.url, title, author: '', date: '', site: url.hostname, description: '', markdown: safeFences(decodeHtml(res.bytes, res.charset).replace(/\r\n?/g, '\n')), images: [], partial: false };
    }
    const page = await startWorker({ cmd: 'clip', bytes: res.bytes, charset: res.charset, url: res.url }, { timeout: 20_000 }).promise;
    page.images = page.images.slice(0, MAX_IMAGES);
    s.images = page.images;
    s.title = page.title;
    return { url: res.url, ...page };
  });

  ipcMain.handle('clip:images', async (e, urls, dir) => {
    const vault = requireVault();
    const s = of(e);
    const signal = begin(s);
    const folder = String(dir ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim() || undefined;
    const wanted = (Array.isArray(urls) ? urls : []).filter((u) => s.images.includes(u));
    const saved = [];
    let failed = 0;
    let total = 0;
    let next = 0;
    const one = async () => {
      while (next < wanted.length && !signal.aborted) {
        const url = wanted[next++];
        try {
          const { bytes } = await safeFetch(url, { signal, maxBytes: 20 * MB, timeout: 20_000, accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif', allowHost: testAllow });
          const ext = sniffImage(bytes);
          total += bytes.length;
          if (!ext || total > IMAGES_TOTAL) throw new Error(L('Görsel kaydedilemedi'));
          // i18n-ignore: üretilen dosya adı
          saved.push([url, await vault.saveAttachment(`${cleanName(s.title, 'Web görseli').slice(0, 60)}.${ext}`, bytes, folder)]);
        } catch {
          failed++;
        }
        if (!e.sender.isDestroyed()) e.sender.send('clip:progress', { done: saved.length + failed, total: wanted.length });
      }
    };
    await Promise.all([one(), one(), one(), one()]);
    return { saved, failed };
  });

  ipcMain.handle('clip:cancel', (e) => void of(e).abort?.abort());
  ipcMain.handle('clip:take', () => {
    const request = pending;
    pending = null;
    return request;
  });
}

/** Henüz pencereye verilmemiş defter:// isteği (en çok bir tane; yenisi eskisinin yerine geçer). */
let pending = null;

/**
 * defter:// bağlantılarını dinler. Aynı kullanıcı verisiyle ikinci bir uygulama açılırsa bağlantıyı çalışan uygulamaya
 * bırakıp kapanır.
 * @param {{ app: any, focusWindow: () => any }} deps focusWindow: ana pencereyi öne getirir ve döndürür (yoksa null)
 * @returns {boolean} false: bu, ikinci kopya; açılış sürdürülmemeli
 */
export function initClipProtocol({ app, focusWindow }) {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  const receive = (link) => {
    const request = parseClipLink(link);
    if (request) pending = request;
    const win = focusWindow();
    if (request && win && !win.webContents.isLoading()) win.webContents.send('clip:request');
  };
  pending = parseClipLink(linkFromArgv(process.argv));
  app.on('second-instance', (_e, argv) => receive(linkFromArgv(argv)));
  app.on('open-url', (e, link) => {
    e.preventDefault();
    receive(link);
  });
  // Geliştirme sırasında sistemdeki kayıt değiştirilmez. "--": bağlantı bir komut satırı seçeneği gibi okunmasın.
  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, process.platform === 'win32' ? ['--'] : []);
  return true;
}
