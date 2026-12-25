// Masaüstü hatırlatmaları: zamanı gelen görevleri kasa indeksinden ana süreç bulur ve sistem bildirimi olarak gösterir;
// böylece pencere gizliyken de (electron/background.js) çalışır. Pencereye yalnız uygulama içi kart için haber verilir.
import fs from 'node:fs';
import path from 'node:path';
import { createReminderTimer, groupDue } from '../shared/reminders.js';
import { L } from '../shared/i18n.js';

/** Arayüz henüz bildirmeden (açılışta) geçerli olan ayarlar; sonra arayüzün son bildirdikleri diskte durur. */
export const DEFAULT_SETTINGS = {
  reminders: true,
  background: true,
  startup: false,
  templateDir: 'Şablonlar', // i18n-ignore: klasör adı
};
/** Kullanıcı bu kadar saniyedir bilgisayara dokunmadıysa pencere önde olsa da sistem bildirimi gösterilir. */
const AWAY = 60;

/**
 * Hatırlatma durumu (userData/reminders.json): ayarların kopyası, kasa başına son bakılan an, bir kerelik işaretler.
 * Seyrek ve küçük yazıldığı için eşzamanlıdır (çıkarken de tamamlanır); yerine taşınarak yazılır, yarıda kesilen yazma
 * eskisini bozmaz.
 */
export function openState(file) {
  let value = {};
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {};
  } catch {}
  return {
    get: () => value,
    settings: () => ({ ...DEFAULT_SETTINGS, ...value.settings }),
    patch(next) {
      value = { ...value, ...next };
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file + '.tmp', JSON.stringify(value));
        fs.renameSync(file + '.tmp', file);
      } catch {}
    },
  };
}

/** @param {any} raw arayüzden gelen ayarlar */
export const cleanSettings = (raw) => ({
  reminders: raw?.reminders !== false,
  background: raw?.background !== false,
  startup: raw?.startup === true,
  templateDir: String(raw?.templateDir ?? DEFAULT_SETTINGS.templateDir).slice(0, 500),
});

/**
 * @param {{ ipcMain: any, Notification: any, powerMonitor: any, shell: any, getVault: () => any, getWindow: () => any,
 *   showWindow: () => any, state: ReturnType<typeof openState>, changed: () => void }} deps
 *   changed: ayarlar değişti (tepsi simgesi ve açılışta başlatma yenilensin)
 */
export function initReminders({ ipcMain, Notification, powerMonitor, shell, getVault, getWindow, showWindow, state, changed }) {
  /** Gösterilen bildirimler: çöp toplayıcı almasın, yoksa tıklama olayı gelmez. */
  const shown = new Set();
  /** Arayüz hazır olana kadar bekleyen iletiler (kart, "görevi aç", tepsi komutu). @type {[string, any][]} */
  let waiting = [];
  let ready = false;

  /** Ana pencereye iletir; arayüz yükleniyorsa hazır olunca. */
  function send(channel, payload) {
    const w = getWindow();
    if (ready && w && !w.isDestroyed()) w.webContents.send(channel, payload);
    else waiting.push([channel, payload]);
  }

  function notify({ title, body }, click) {
    if (!Notification.isSupported()) return null;
    const n = new Notification({ title, body });
    shown.add(n);
    const drop = () => shown.delete(n);
    n.on('failed', drop);
    n.on('click', () => (drop(), click()));
    // 'close' Windows'ta bildirim İşlem Merkezi'ne geçerken de gelir; oradan tıklanabilsin diye bir süre tutulur.
    n.on('close', () => setTimeout(drop, 24 * 3600_000).unref?.());
    n.show();
    return n;
  }

  /** Kullanıcı şu anda Onedaisy Note'a mi bakıyor? O zaman uygulama içi kart yeter. */
  function watching() {
    const w = getWindow();
    try {
      return !!w && !w.isDestroyed() && w.isVisible() && w.isFocused() && ready && powerMonitor.getSystemIdleTime() < AWAY;
    } catch {
      return false;
    }
  }

  function deliver(due) {
    if (!watching()) {
      for (const { title, body, task, count } of groupDue(due)) {
        notify({ title, body }, () => {
          showWindow();
          if (count === 1) send('task:open', { path: task.path, line: task.line, raw: task.raw });
          else send('app:command', 'tasks');
        });
      }
    }
    send('reminders:due', due);
  }

  const timer = createReminderTimer({
    tasks() {
      const hidden = state.settings().templateDir + '/';
      return (getVault()?.index.tasks() ?? []).flatMap(({ path: p, tasks }) => (p.startsWith(hidden) ? [] : tasks.map((t) => ({ ...t, path: p }))));
    },
    deliver,
    load: (root) => state.get().seen?.[root],
    save: (root, at) => state.patch({ seen: { ...state.get().seen, [root]: at } }),
  });
  timer.enable(state.settings().reminders);
  // Uykuda zamanlayıcılar durur; uyanınca hemen bakılır.
  for (const event of ['resume', 'unlock-screen', 'user-did-become-active']) powerMonitor.on(event, () => timer.check());
  powerMonitor.on('suspend', () => timer.flush());

  ipcMain.handle('reminders:configure', (_e, raw) => {
    const settings = cleanSettings(raw);
    if (JSON.stringify(settings) === JSON.stringify(state.get().settings)) return;
    state.patch({ settings });
    timer.enable(settings.reminders);
    timer.check();
    changed();
  });
  ipcMain.handle('reminders:ready', (e) => {
    if (e.sender !== getWindow()?.webContents) return;
    ready = true;
    const list = waiting;
    waiting = [];
    for (const [channel, payload] of list) send(channel, payload);
  });
  ipcMain.handle('reminders:test', () => testNotification({ notify, supported: () => Notification.isSupported(), click: showWindow }));
  // Yalnız bu sabit adres açılır; arayüz adres veremez.
  ipcMain.handle('reminders:systemSettings', () => (process.platform === 'win32' ? shell.openExternal('ms-settings:notifications') : undefined));

  let pending = null;
  return {
    send,
    notify,
    timer,
    /** Ana pencere yeniden yükleniyor ya da yeni açıldı: arayüz "hazır" diyene kadar iletiler bekler. */
    attach(w) {
      ready = false;
      w.webContents.on('did-start-navigation', (d) => {
        if (d.isMainFrame && !d.isSameDocument) ready = false;
      });
      w.on('closed', () => (ready = false));
    },
    /** Kasa açıldı: önceki kasanın bekleyen kartları düşer, notlar değiştikçe zamanlayıcı yenilenir. */
    vaultOpened(vault) {
      waiting = waiting.filter(([channel]) => channel === 'app:command');
      vault.on('changed', () => {
        clearTimeout(pending);
        pending = setTimeout(() => getVault() === vault && timer.check(), 250);
      });
      timer.open(vault.root);
    },
  };
}

/** Birkaç saniye sonra gerçek bir bildirim gösterir; gösterilemezse nedenini söyler. */
export function testNotification({ notify, supported, click, delay = 3000, timeout = 5000 }) {
  if (!supported()) return Promise.resolve({ ok: false, hint: L('Bu sistemde masaüstü bildirimi desteklenmiyor. Hatırlatmalar yalnız pencerede kart olarak gösterilir.') });
  const look = L('Bildirimi görmediysen: Windows Ayarları → Sistem → Bildirimler bölümünde bildirimlerin ve Onedaisy Note\'un açık, “Rahatsız etmeyin”in kapalı olduğuna bak.');
  return new Promise((resolve) => {
    setTimeout(() => {
      const done = (ok, hint) => (clearTimeout(limit), resolve({ ok, hint }));
      const n = notify({ title: L('Deneme bildirimi'), body: L('Hatırlatmalar bu bilgisayara böyle gelecek.') }, click);
      const limit = setTimeout(() => done(false, L('Sistem bildirimin gösterildiğini doğrulamadı.') + ' ' + look), timeout);
      if (!n) return done(false, look);
      n.on('show', () => done(true, L('Bildirim gönderildi.') + ' ' + look));
      n.on('failed', (_e, error) => done(false, L`Sistem bildirimi göstermedi (${String(error ?? '').slice(0, 200)}).` + ' ' + look));
    }, delay);
  });
}
