// Arka planda çalışma: hatırlatmalar açıkken ana pencere kapatılınca uygulama kapanmaz, bildirim alanındaki (saatin
// yanındaki) simgeye çekilir. Pencere yok edilmez, gizlenir: eşitleme zamanlayıcıları çalışmayı sürdürür. Gizlenmeden önce
// kapanıştaki gibi kaydedilir ve şifreli notlar kilitlenir.
import path from 'node:path';
import { L } from '../shared/i18n.js';

/** Windows oturum açılışında bu seçenekle başlatılır: pencere gösterilmez. */
export const HIDDEN_ARG = '--hidden';
/** Gizliyken kurulan güncelleme bu süre içinde yeniden başlatırsa uygulama yine gizli açılır. */
const RESTART_WINDOW = 10 * 60_000;

/**
 * @param {{ app: any, ipcMain: any, Menu: any, Tray: any, dialog: any, state: any, supported: boolean, getWindow: () => any,
 *   showWindow: () => any, closePopouts: () => Promise<unknown>, send: (channel: string, payload: any) => void, flush: () => void,
 *   update: { ready: () => boolean, install: () => Promise<boolean> } }} deps
 */
export function initBackground({ app, ipcMain, Menu, Tray, dialog, state, supported, getWindow, showWindow, closePopouts, send, flush, update }) {
  let tray = null;
  let quitting = false;
  let hiding = false;
  /** Arayüzden beklenen "kaydettim" yanıtları. @type {Map<number, (ok: boolean) => void>} */
  const waits = new Map();
  let nextId = 0;

  const wanted = () => {
    const s = state.settings();
    return supported && s.reminders && s.background;
  };

  const menu = () =>
    Menu.buildFromTemplate([
      { label: L('Onedaisy Note\'u aç'), click: showWindow },
      { label: L('Bugünün notu'), click: () => (showWindow(), send('app:command', 'daily')) },
      { label: L('Yeni not'), click: () => (showWindow(), send('app:command', 'new')) },
      { type: 'separator' },
      { label: L('Çık'), click: () => app.quit() },
    ]);

  /** Simgeyi, menüsünü ve açılışta başlatma kaydını ayarlara uydurur. */
  function refresh() {
    if (!wanted()) {
      tray?.destroy();
      tray = null;
      if (supported) showIfLost();
    } else {
      try {
        if (!tray) {
          tray = new Tray(path.join(import.meta.dirname, 'tray.png'));
          tray.setToolTip('Onedaisy Note');
          tray.on('click', showWindow);
        }
        tray.setContextMenu(menu());
      } catch {
        tray = null; // Simge yoksa gizlenen pencereye dönmenin yolu kalmaz; kapatmak eskisi gibi çıkar.
      }
    }
    const login = wanted() && state.settings().startup;
    // Yalnız değişince yazılır: Görev Yöneticisi'nden kapatılmışsa her açılışta geri açılmasın.
    if (supported && login !== !!state.get().login) {
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: login, args: [HIDDEN_ARG] });
      state.patch({ login });
    }
  }
  /** Arka plan kapatıldı ama pencere gizliydi: simgesiz ve görünmez kalmasın. */
  function showIfLost() {
    const w = getWindow();
    if (w && !w.isDestroyed() && !w.isVisible() && !quitting && !hiding) showWindow();
  }

  /** Arayüz kaydedip şifreli notları kilitler; kaydedilemeyen varsa false. Yanıt vermeyen arayüz beklenmez. */
  function settle(w, extra = {}) {
    return new Promise((resolve) => {
      const id = ++nextId;
      const timer = setTimeout(() => done(true), 5000);
      const done = (ok) => (clearTimeout(timer), waits.delete(id), resolve(ok));
      waits.set(id, done);
      if (w.webContents.isCrashed()) return done(true);
      w.webContents.send('window:hide', { id, ...extra });
    });
  }
  ipcMain.handle('window:settled', (_e, id, ok) => {
    waits.get(id)?.(ok !== false);
    if (id === 0) quitting = false; // Kaydedilemeyen not sorusunda çıkıştan vazgeçildi: kapatma yine gizler.
  });

  async function hide(w) {
    if (hiding) return;
    hiding = true;
    try {
      if (!state.get().noticed) {
        const { response } = await dialog.showMessageBox(w, {
          type: 'info',
          title: 'Onedaisy Note',
          message: L('Onedaisy Note arka planda çalışmaya devam edecek'),
          detail: L('Hatırlatmalar pencere kapalıyken de gelsin diye Onedaisy Note kapanmaz, saatin yanındaki simgeye çekilir. Açmak için simgeye tıkla, tamamen kapatmak için sağ tıklayıp “Çık” de.\n\nBunu Ayarlar → Editör bölümünden değiştirebilirsin; Windows ile birlikte başlatma seçeneği de oradadır.'),
          buttons: [L('Tamam'), L('Arka planda çalışmasın, kapat')],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        state.patch({ noticed: true });
        if (w.isDestroyed()) return;
        if (response === 1) {
          await settle(w, { backgroundOff: true });
          state.patch({ settings: { ...state.settings(), background: false } });
          return app.quit();
        }
      }
      if (!(await settle(w)) || w.isDestroyed()) return;
      await closePopouts();
      if (quitting || w.isDestroyed()) return;
      if (!tray) return app.quit();
      flush();
      w.hide();
      void installHidden();
    } finally {
      hiding = false;
    }
  }

  /** Kapanmayan uygulamada indirilen sürüm hiç kurulmazdı: pencere gizliyken kurulur ve uygulama yine gizli açılır. */
  async function installHidden() {
    const w = getWindow();
    if (!wanted() || quitting || !update.ready() || !w || w.isDestroyed() || w.isVisible()) return;
    flush();
    state.patch({ hiddenRestart: Date.now() });
    if (w.isDestroyed() || w.isVisible() || !(await update.install())) state.patch({ hiddenRestart: 0 });
  }

  // Gerçek çıkış: tepsideki "Çık", menüdeki çıkış ve güncelleyicinin yeniden başlatması hepsi app.quit() ile gelir.
  app.on('before-quit', () => {
    quitting = true;
    flush();
  });
  refresh();

  return {
    refresh,
    installHidden,
    active: () => !!tray && wanted(),
    /** Ana pencerenin kapatma düğmesi: arka plan açıksa gizler. */
    attach(w) {
      w.on('close', (e) => {
        // Gizli pencereyi yalnız dışarısı (kurulum programı) kapatır: gerçekten çıkılır.
        if (quitting || !wanted() || !tray || !w.isVisible()) return;
        e.preventDefault();
        void hide(w);
      });
      w.webContents.on('will-prevent-unload', () => {
        if (!w.isVisible()) showWindow(); // Kaydedilemeyen not sorusu gizli pencerede kalmasın.
      });
      // Windows kapanıyor ya da oturum kapatılıyor: gizlenmeye çalışılmaz, yalnız kaydedilir.
      w.on('query-session-end', () => (flush(), void settle(w)));
      w.on('session-end', () => ((quitting = true), flush()));
    },
    /** Uygulama gizli mi başlamalı: oturum açılışında ya da gizliyken kurulan güncellemeden sonra. */
    startHidden(argv = process.argv) {
      const recent = Date.now() - (state.get().hiddenRestart || 0) < RESTART_WINDOW;
      if (state.get().hiddenRestart) state.patch({ hiddenRestart: 0 });
      return wanted() && !!tray && (recent || argv.includes(HIDDEN_ARG));
    },
  };
}
