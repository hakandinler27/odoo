// Otomatik güncelleme: kurulu Windows uygulaması GitHub Releases'teki latest.yml'i denetler
// (electron-updater). Her hata bir duruma çevrilir; hiçbir zaman iletişim kutusu açılmaz, uygulama düşmez.
import { app, ipcMain } from 'electron';
import { CHECK_INTERVAL, FIRST_CHECK_DELAY, IDLE, reduce } from '../shared/update.js';

/** Yalnız paketlenmiş Windows kurulumunda etkin (geliştirme ve Linux/macOS çalıştırmalarında kapalı). */
const supported = app.isPackaged && process.platform === 'win32';

let status = IDLE;
/** @type {any} electron-updater'ın autoUpdater nesnesi; ilk gerektiğinde yüklenir. */
let updater = null;
let loading = null;
let auto = true;
/** @type {{ broadcast: Function, readConfig: Function, writeConfig: Function, beforeInstall?: Function, onReady?: Function } | null} */
let host = null;

function dispatch(event) {
  const next = reduce(status, event);
  if (next === status) return;
  status = next;
  try {
    host?.broadcast('update:status', status);
  } catch {
    // Pencere kapanırken gönderim başarısız olabilir.
  }
}

async function load() {
  if (updater) return updater;
  loading ??= (async () => {
    // CommonJS paketi; yalnız gerektiğinde yüklenir ki eksikliği uygulamanın açılmasını engellemesin.
    const mod = await import('electron-updater');
    const u = (mod.default ?? mod).autoUpdater;
    u.logger = null;
    // İndirmeyi kendimiz başlatırız (ayara göre); böylece indirme hataları da attempt() içinde yakalanır.
    u.autoDownload = false;
    u.autoInstallOnAppQuit = true; // İndirilen sürüm uygulama kapanırken sessizce kurulur.
    u.allowPrerelease = false;
    u.allowDowngrade = false;
    u.on('checking-for-update', () => dispatch({ type: 'checking' }));
    u.on('update-available', (info) => {
      dispatch({ type: 'available', info });
      if (auto) void download();
    });
    u.on('update-not-available', (info) => dispatch({ type: 'not-available', info }));
    u.on('download-progress', (info) => dispatch({ type: 'progress', info }));
    u.on('update-downloaded', (info) => {
      dispatch({ type: 'downloaded', info });
      host?.onReady?.();
    });
    u.on('error', (error) => dispatch({ type: 'error', error }));
    updater = u;
    return u;
  })();
  try {
    return await loading;
  } catch (err) {
    loading = null;
    throw err;
  }
}

/** Bir güncelleme işlemini çalıştırır; atılan her şey duruma yazılır. */
async function attempt(fn) {
  if (!supported) return status;
  try {
    await fn(await load());
  } catch (error) {
    dispatch({ type: 'error', error });
  }
  return status;
}

const busy = () => status.state === 'checking' || status.state === 'downloading' || status.state === 'ready';

const check = () => (busy() ? Promise.resolve(status) : attempt((u) => u.checkForUpdates()));

const download = () =>
  status.state !== 'available'
    ? Promise.resolve(status)
    : attempt((u) => {
        dispatch({ type: 'download-start' });
        return u.downloadUpdate();
      });

/** Pencere gizliyken indirilen sürümü electron/background.js kurar. */
export const updateReady = () => supported && status.state === 'ready';

export async function install() {
  if (!supported || status.state !== 'ready' || !updater) return false;
  try {
    await host?.beforeInstall?.(); // Ek pencereler kaydedip kapansın.
    updater.quitAndInstall(true, true); // Sessiz kur, bitince uygulamayı yeniden aç.
    return true;
  } catch (error) {
    dispatch({ type: 'error', error });
    return false;
  }
}

const info = () => ({ version: app.getVersion(), supported, auto, status });

/**
 * IPC işleyicilerini kurar ve (destekleniyorsa) zamanlanmış denetimi başlatır.
 * @param {{ broadcast: Function, readConfig: Function, writeConfig: Function, beforeInstall?: Function, onReady?: Function }} appHost
 */
export async function initUpdater(appHost) {
  host = appHost;
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('update:info', info);
  ipcMain.handle('update:check', check);
  ipcMain.handle('update:download', download);
  ipcMain.handle('update:install', install);
  ipcMain.handle('update:setAuto', async (_e, value) => {
    auto = !!value;
    await host.writeConfig({ autoDownloadUpdates: auto }).catch(() => {});
    // Açıldıysa bekleyen sürüm hemen insin.
    if (auto && status.state === 'available') void download();
    return info();
  });

  try {
    auto = (await host.readConfig()).autoDownloadUpdates !== false;
  } catch {
    auto = true;
  }
  if (!supported) return;
  setTimeout(() => void check(), FIRST_CHECK_DELAY).unref?.();
  setInterval(() => void check(), CHECK_INTERVAL).unref?.();
}
