import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initBackground } from '../electron/background.js';
import { cleanSettings, openState, testNotification } from '../electron/reminders.js';
import { createDeviceReminders, createReminderTimer, diffReminders, groupDue, needsCard, reminderEntries, snoozeTime } from '../shared/reminders.js';
import { parseTasks, reminderTime } from '../shared/tasks.js';

const at = reminderTime;
const tasksOf = (text, p = 'Ev.md') => parseTasks(text).map((t) => ({ ...t, path: p }));

/** Sahte saat: zamanlayıcılar yalnız advance ile çalışır; sleep zamanı ilerletir ama zamanlayıcıları çalıştırmaz (uyku). */
function fakeClock(start) {
  let now = start;
  let timers = [];
  return {
    now: () => now,
    set: (t) => (now = t),
    setTimer: (fn, ms) => (timers.push({ fn, at: now + ms }), timers.at(-1)),
    clearTimer: (t) => (timers = timers.filter((x) => x !== t)),
    count: () => timers.length,
    sleep: (ms) => (now += ms),
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((t) => t !== next);
        now = Math.max(now, next.at);
        next.fn();
      }
      now = end;
    },
  };
}

function timerFor(clock, tasks, seen = {}) {
  const got = [];
  const timer = createReminderTimer({
    tasks: () => tasks.list,
    deliver: (due) => got.push(...due.map((t) => [t.text, clock.now()])),
    load: (root) => seen[root],
    save: (root, t) => (seen[root] = t),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  return { timer, got, seen };
}

test('masaüstü zamanlayıcısı: tam zamanında, bir kez; uyku, uzun süre ve saat değişikliği', () => {
  const clock = fakeClock(at('2026-12-24 08:00'));
  const tasks = { list: tasksOf('- [ ] a ⏰ 2026-12-24 09:00\n- [ ] uzak ⏰ 2027-03-01 09:00\n- [x] bitti ⏰ 2026-12-24 09:00') };
  const { timer, got } = timerFor(clock, tasks);
  timer.open('/k');
  assert.equal(clock.count(), 1);
  clock.advance(59 * 60_000);
  assert.deepEqual(got, []);
  clock.advance(10 * 60_000);
  assert.deepEqual(got, [['a', at('2026-12-24 09:00')]]);
  // Uyku: zamanlayıcı çalışmaz, uyanınca check() çağrılır.
  tasks.list = tasksOf('- [ ] uykuda ⏰ 2026-12-24 12:00\n- [ ] uzak ⏰ 2027-03-01 09:00');
  timer.check();
  clock.sleep(8 * 3600_000);
  timer.check();
  timer.check();
  assert.equal(got.length, 2);
  assert.equal(got[1][0], 'uykuda');
  // Saat geri alınır: aynı hatırlatma yinelenmez, yenisi kaçmaz.
  clock.set(at('2026-12-24 11:59'));
  timer.check();
  tasks.list = [...tasks.list, ...tasksOf('- [ ] yeni ⏰ 2026-12-24 12:30')];
  timer.check();
  clock.advance(3600_000);
  assert.deepEqual(got.map(([t]) => t), ['a', 'uykuda', 'yeni']);
  // setTimeout sınırından (24,8 gün) uzun bekleme
  clock.advance(at('2027-03-01 09:01') - clock.now());
  assert.deepEqual(got.at(-1), ['uzak', at('2027-03-01 09:00')]);
  assert.equal(clock.count(), 1);
  timer.stop();
  assert.equal(clock.count(), 0);
});

test('masaüstü zamanlayıcısı: kapalıyken kaçanlar, kapatılmış hatırlatmalar, kasa değişimi', () => {
  const clock = fakeClock(at('2026-12-24 10:00'));
  const tasks = { list: tasksOf('- [ ] kaçan ⏰ 2026-12-24 09:00\n- [ ] çok eski ⏰ 2026-12-01 09:00\n- [ ] sonra ⏰ 2026-12-24 11:00') };
  const { timer, got, seen } = timerFor(clock, tasks, { '/k': at('2026-11-01 08:00') });
  timer.open('/k');
  assert.deepEqual(got.map(([t]) => t), ['kaçan']);
  assert.equal(seen['/k'], clock.now(), 'bildirilince hemen saklanır');
  timer.enable(false);
  clock.advance(2 * 3600_000);
  timer.enable(true);
  assert.equal(got.length, 1, 'kapalıyken geçenler sonradan gelmez');
  timer.open('/yeni');
  assert.equal(seen['/k'], clock.now());
  assert.equal(got.length, 1, 'ilk kez açılan kasanın eski hatırlatmaları gelmez');
});

test('erteleme ve gruplama', () => {
  assert.equal(snoozeTime('10m', at('2026-12-24 23:55')), '2026-12-25 00:05');
  assert.equal(snoozeTime('1h', at('2026-12-24 09:00') + 1), '2026-12-24 10:01');
  assert.equal(snoozeTime('tomorrow', at('2026-12-31 22:00')), '2027-01-01 09:00');
  const due = tasksOf('- [ ] **a** ⏰ 2026-12-24 09:00\n- [ ] b ⏰ 2026-12-24 09:00\n- [ ] c ⏰ 2026-12-24 09:00\n- [ ] d ⏰ 2026-12-24 09:00');
  assert.deepEqual(groupDue(due.slice(0, 1)).map((g) => [g.title, g.body]), [['a', 'Ev · 09:00']]);
  assert.deepEqual(groupDue(due).map((g) => [g.title, g.body, g.count]), [['4 hatırlatma', 'a, b, c, d', 4]]);
});

test('bildirim kimlikleri: satır kaysa, öncelik değişse aynı; ⏰ ya da metin değişince farklı', () => {
  const id = (text, p, root = '/k') => reminderEntries(tasksOf(text, p), root).map((e) => e.id);
  const [a] = id('- [ ] a ⏰ 2026-12-24 09:00');
  assert.ok(Number.isInteger(a) && a > 0 && a < 2 ** 31);
  assert.deepEqual(id('x\n\n- [ ] a ⏰ 2026-12-24 09:00 ⏫'), [a]);
  for (const other of [id('- [ ] a ⏰ 2026-12-24 09:01'), id('- [ ] b ⏰ 2026-12-24 09:00'), id('- [ ] a ⏰ 2026-12-24 09:00', 'İş.md'), id('- [ ] a ⏰ 2026-12-24 09:00', 'Ev.md', '/x')]) assert.notEqual(other[0], a);
  const same = id('- [ ] a ⏰ 2026-12-24 09:00\n- [ ] a ⏰ 2026-12-24 09:00');
  assert.equal(new Set(same).size, 2);
  assert.equal(same[0], a);
});

test('kurulu bildirimlerin farkı', () => {
  const now = at('2026-12-24 08:00');
  const entries = (text) => reminderEntries(tasksOf(text), '/k');
  const opts = { root: '/k', now };
  const text = '- [ ] a ⏰ 2026-12-24 09:00\n- [ ] geçmiş ⏰ 2026-12-24 07:00\n- [ ] b ⏰ 2026-12-25 09:00';
  const first = diffReminders([], entries(text), opts);
  assert.deepEqual(first.schedule.map((s) => s.title), ['a', 'b']);
  const { extra } = first.schedule[0];
  assert.deepEqual([extra.path, extra.line, extra.local, extra.root], ['Ev.md', 0, '2026-12-24 09:00', '/k']);
  const stored = first.schedule.map(({ id, extra }) => ({ id, extra }));
  const none = { cancel: [], clear: [], schedule: [] };
  assert.deepEqual(diffReminders(stored, entries('\n' + text), opts), none, 'satır kayması yeniden kurmaz');
  // Tamamlanan iptal edilir; öncelik (satır metni) değişen aynı kimlikle yeniden kurulur.
  const next = diffReminders(stored, entries('- [x] a ⏰ 2026-12-24 09:00\n- [ ] b ⏰ 2026-12-25 09:00 ⏫'), opts);
  assert.deepEqual([next.cancel, next.schedule.map((s) => s.id)], [[stored[0].id], [stored[1].id]]);
  assert.equal(diffReminders(stored, entries(text), { ...opts, on: false }).cancel.length, 2, 'ayar kapalı');
  assert.equal(diffReminders(stored, entries(text), { ...opts, language: 'en' }).schedule.length, 2, 'dil');
  assert.equal(diffReminders(stored, entries(text), { ...opts, exact: false }).schedule.length, 2, 'alarm izni');
  assert.deepEqual(diffReminders(stored, reminderEntries(tasksOf(text), '/x'), { ...opts, root: '/x' }).cancel.length, 2, 'başka kasa');
  // Gösterilmişler: görevi açık olan kalır, tamamlanan perdeden kalkar, başka kasanınkine dokunulmaz.
  const later = { ...opts, now: at('2026-12-24 10:00') };
  assert.deepEqual(diffReminders(stored, entries(text), later), none);
  assert.deepEqual(diffReminders(stored, entries('- [ ] b ⏰ 2026-12-25 09:00'), later).clear, [stored[0].id]);
  assert.deepEqual(diffReminders(stored, [], { ...later, root: '/x' }).clear, []);
  // Saat dilimi değişince mutlak an değişir.
  const moved = stored.map((s) => ({ ...s, extra: { ...s.extra, at: s.extra.at + 3600_000 } }));
  assert.equal(diffReminders(moved, entries(text), opts).schedule.length, 2);
  // Sınır: en yakınlar.
  const many = Array.from({ length: 30 }, (_, i) => `- [ ] g${i} ⏰ 2027-01-${String(30 - i).padStart(2, '0')} 09:00`).join('\n');
  assert.deepEqual(diffReminders([], entries(many), { ...opts, limit: 3 }).schedule.map((s) => s.title), ['g29', 'g28', 'g27']);
  assert.deepEqual(diffReminders([{ id: 1, extra: {} }], [], opts), none, 'deneme bildirimi');
});

test('kart yalnız sistem bildirimi ulaşmayanlara', () => {
  const due = [1, 2, 3, 4, 5].map((id) => ({ id, at: id === 1 ? 100 : 50 }));
  const state = { granted: true, visibleSince: 80, planned: { 1: 100, 2: 50, 3: 50, 4: 50 }, stored: new Set([1, 2, 3]), shown: new Set([1, 2]) };
  // 1: uygulama açıkken geldi, 2: perdede duruyor, 3: telefon kapalıyken kaçtı, 4: silinmiş ya da dokunulmuş, 5: hiç kurulmamış
  assert.deepEqual(needsCard(due, state).map((d) => d.id), [1, 3, 5]);
  assert.equal(needsCard(due, { ...state, granted: false }).length, 5);
});

/** Android eklentisinin sahtesi: kayıt, perde ve izinler. */
function fakePort(clock) {
  const store = new Map();
  const shade = new Set();
  const port = {
    permissionState: 'granted', exactState: true, calls: [], store, shade, listeners: {},
    setup: async (labels) => void port.calls.push(['setup', labels.done]),
    permission: async () => port.permissionState,
    request: async () => (port.permissionState = 'granted'),
    exact: async () => port.exactState,
    openExact: async () => {},
    muted: async () => false,
    stored: async () => [...store.values()].map(({ id, extra }) => ({ id, extra })),
    shown: async () => [...shade],
    schedule: async (items) => {
      for (const i of items) (store.set(i.id, i), port.calls.push(['schedule', i.title]));
    },
    cancel: async (ids) => ids.forEach((id) => (store.delete(id), port.calls.push(['cancel', id]))),
    clear: async (ids) => ids.forEach((id) => (store.delete(id), shade.delete(id), port.calls.push(['clear', id]))),
    onAction: (cb) => (port.listeners.action = cb),
    onReceived: (cb) => (port.listeners.received = cb),
    /** Alarmlar çalışır. */
    fire: () => [...store.values()].filter((i) => i.at <= clock.now()).forEach((i) => shade.add(i.id)),
  };
  return port;
}
const fakeStorage = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

test('telefon: eşitleme, çift bildirim olmaması, kaçanlar', async () => {
  const clock = fakeClock(at('2026-12-24 08:00'));
  const port = fakePort(clock);
  const storage = fakeStorage();
  let language = 'tr';
  const make = () => createDeviceReminders(port, { storage, language: () => language, now: clock.now });
  let device = make();
  const opts = { root: '/k', on: true };
  const tasks = tasksOf('- [ ] a ⏰ 2026-12-24 09:00\n- [ ] b ⏰ 2026-12-24 10:00');
  await Promise.all([device.sync([], opts), device.sync(tasks, opts)]);
  assert.deepEqual(port.calls, [['setup', 'Tamamla'], ['schedule', 'a'], ['schedule', 'b']], 'yalnız son çağrı çalışır');
  await device.sync(tasks, opts);
  assert.equal(port.calls.length, 3, 'değişiklik yoksa dokunulmaz');
  // Uygulama açık değilken 09:00 bildirimi gelir; sonra uygulama açılır: kart yok, bildirim perdede kalır.
  clock.sleep(65 * 60_000);
  port.fire();
  device = make();
  assert.deepEqual(await device.cards(tasks, [tasks[0]], { root: '/k', visibleSince: clock.now() }), []);
  assert.equal(port.shade.size, 1);
  // Uygulama ekrandayken gelen: kart gösterilir, perdedeki kalkar.
  const since = clock.now();
  clock.sleep(3600_000);
  port.fire();
  assert.deepEqual((await device.cards(tasks, [tasks[1]], { root: '/k', visibleSince: since })).map((t) => t.text), ['b']);
  assert.equal(port.shade.size, 1);
  // Yeniden başlatmada perde boşalır, kaçan görev kartla gösterilir.
  port.shade.clear();
  assert.deepEqual((await device.cards(tasks, [tasks[0]], { root: '/k', visibleSince: clock.now() })).map((t) => t.text), ['a']);
  assert.equal(port.store.size, 0);
  // Dil değişince kanal ve düğme adı yenilenir.
  language = 'en';
  await device.sync(tasksOf('- [ ] c ⏰ 2027-01-01 09:00'), opts);
  assert.ok(port.calls.some(([k]) => k === 'setup'));
  assert.equal(port.calls.filter(([k]) => k === 'setup').length, 2);
  // İzin yoksa hiçbir şey kurulmaz (kurma çağrısı izin penceresini kendiliğinden açardı).
  port.permissionState = 'prompt';
  const before = port.calls.length;
  await device.sync(tasks, opts);
  assert.equal(port.calls.length, before);
  // Eklenti hatası sonraki eşitlemeyi engellemez.
  port.permissionState = 'granted';
  const { stored } = port;
  port.stored = () => Promise.reject(new Error('x'));
  await assert.rejects(device.sync(tasks, opts));
  port.stored = stored;
  await device.sync([], opts);
  assert.equal(port.store.size, 0);
});

test('telefon: aynı dokunuş bir kez işlenir', () => {
  const port = fakePort(fakeClock(0));
  const storage = fakeStorage();
  const got = [];
  createDeviceReminders(port, { storage, language: () => 'tr' }).onAction((e) => got.push(`${e.action} ${e.path}`));
  const extra = { defter: true, at: 5, root: '/k', path: 'a.md', line: 0, raw: '- [ ] a' };
  port.listeners.action({ id: 7, action: 'open', extra });
  port.listeners.action({ id: 7, action: 'open', extra });
  port.listeners.action({ id: 7, action: 'done', extra });
  port.listeners.action({ id: 1, action: 'open', extra: {} });
  assert.deepEqual(got, ['open a.md', 'done a.md']);
});

test('durum dosyası: kalıcı, bozulursa varsayılanlar', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'defter-')), 'alt', 'reminders.json');
  const state = openState(file);
  assert.deepEqual([state.settings().reminders, state.settings().background, state.settings().startup], [true, true, false]);
  state.patch({ settings: cleanSettings({ background: false, startup: 'evet' }) });
  state.patch({ seen: { '/k': 5 } });
  const again = openState(file);
  assert.deepEqual([again.get().seen, again.settings().background, again.settings().startup], [{ '/k': 5 }, false, false]);
  fs.writeFileSync(file, '{"set');
  assert.equal(openState(file).settings().background, true);
});

test('deneme bildirimi: gösterildi, reddedildi, yanıt yok, desteklenmiyor', async () => {
  const run = (event, ...args) =>
    testNotification({
      supported: () => true, click() {}, delay: 1, timeout: 20,
      notify() {
        const n = new EventEmitter();
        if (event) setTimeout(() => n.emit(event, ...args));
        return n;
      },
    });
  assert.equal((await run('show')).ok, true);
  const failed = await run('failed', {}, 'kapalı');
  assert.ok(!failed.ok && failed.hint.includes('kapalı') && failed.hint.includes('Windows Ayarları'));
  assert.equal((await run(null)).ok, false);
  assert.equal((await testNotification({ supported: () => false })).ok, false);
});

// ---------- Arka planda çalışma ----------

const tick = () => new Promise((r) => setTimeout(r, 5));

function setup({ settings = {}, noticed = true, updateReady = false, answer = 0, settleOk = true, tray = true, packaged = false, stored = {} } = {}) {
  let value = { noticed, settings: cleanSettings(settings), ...stored };
  const state = { get: () => value, settings: () => value.settings, patch: (p) => (value = { ...value, ...p }) };
  const log = [];
  const app = Object.assign(new EventEmitter(), { isPackaged: packaged, setLoginItemSettings: (s) => log.push(['login', s.openAtLogin, ...s.args]) });
  const handlers = {};
  const win = Object.assign(new EventEmitter(), {
    visible: true, dead: false,
    isVisible: () => win.visible, isDestroyed: () => win.dead,
    hide: () => ((win.visible = false), log.push(['hide'])),
    webContents: Object.assign(new EventEmitter(), {
      isCrashed: () => false,
      send: (channel, req) => (log.push([channel, !!req.backgroundOff]), handlers['window:settled'](null, req.id, settleOk)),
    }),
  });
  /** Pencereyi kapatmayı dener; engellenmediyse gerçekten kapanır. */
  const close = () => {
    let prevented = false;
    win.emit('close', { preventDefault: () => (prevented = true) });
    if (!prevented) (win.dead = true), log.push(['closed']);
    return !prevented;
  };
  app.quit = () => (log.push(['quit']), app.emit('before-quit'), win.dead || close());
  class Tray extends EventEmitter {
    constructor() {
      super();
      if (!tray) throw new Error('simge yok');
      Tray.last = this;
    }
    setToolTip() {}
    setContextMenu(m) { this.menu = m; }
    destroy() { log.push(['tray destroyed']); }
  }
  const bg = initBackground({
    app, state, Tray, supported: true,
    ipcMain: { handle: (c, fn) => (handlers[c] = fn) },
    Menu: { buildFromTemplate: (t) => t },
    dialog: { showMessageBox: async () => (log.push(['dialog']), { response: answer }) },
    getWindow: () => win, showWindow: () => ((win.visible = true), log.push(['show'])),
    closePopouts: async () => log.push(['popouts']), send: (c, p) => log.push([c, p]), flush() {},
    update: { ready: () => updateReady, install: async () => (log.push(['install']), app.quit(), true) },
  });
  bg.attach(win);
  return { app, win, bg, log, close, state, Tray, handlers };
}
const names = (log) => log.map(([n]) => n);

test('kapatma: kaydedip kilitleyerek gizler; tepsideki "Çık" gerçekten çıkar', async () => {
  const s = setup();
  assert.equal(s.close(), false);
  await tick();
  assert.deepEqual(names(s.log), ['window:hide', 'popouts', 'hide']);
  s.Tray.last.menu.at(-1).click();
  assert.deepEqual(names(s.log).slice(-2), ['quit', 'closed']);
});

test('kapatma: ilk seferde haber verilir; "kapat" seçilirse arka plan kapanır ve çıkılır', async () => {
  const first = setup({ noticed: false });
  first.close();
  await tick();
  assert.deepEqual(names(first.log), ['dialog', 'window:hide', 'popouts', 'hide']);
  assert.equal(first.state.get().noticed, true);
  const off = setup({ noticed: false, answer: 1 });
  off.close();
  await tick();
  assert.deepEqual(off.log, [['dialog'], ['window:hide', true], ['quit'], ['closed']]);
  assert.equal(off.state.settings().background, false);
});

test('kapatma: arka plan ya da hatırlatmalar kapalıysa, simge kurulamadıysa eskisi gibi kapanır', () => {
  for (const o of [{ settings: { background: false } }, { settings: { reminders: false } }, { tray: false }]) assert.equal(setup(o).close(), true);
  const hidden = setup();
  hidden.win.visible = false; // Kurulum programı gizli pencereyi kapatıyor.
  assert.equal(hidden.close(), true);
});

test('kapatma: şifreli not kaydedilemezse pencere açık kalır; çıkıştan vazgeçilince kapatma yine gizler', async () => {
  const s = setup({ settleOk: false });
  s.close();
  await tick();
  assert.deepEqual(names(s.log), ['window:hide']);
  assert.equal(s.win.visible, true);
  const q = setup();
  q.app.emit('before-quit');
  q.handlers['window:settled'](null, 0, false);
  assert.equal(q.close(), false);
});

test('Windows kapanırken gizlenmeye çalışılmaz', () => {
  const s = setup();
  s.win.emit('query-session-end');
  assert.deepEqual(names(s.log), ['window:hide']);
  s.win.emit('session-end');
  assert.equal(s.close(), true);
});

test('güncelleme: gizlenince ya da gizliyken inince kurulur, uygulama gizli açılır', async () => {
  const s = setup({ updateReady: true });
  await s.bg.installHidden();
  assert.deepEqual(s.log, [], 'pencere açıkken kendiliğinden kurulmaz');
  s.close();
  await tick();
  assert.deepEqual(names(s.log), ['window:hide', 'popouts', 'hide', 'install', 'quit', 'closed']);
  const restarted = setup({ stored: { hiddenRestart: s.state.get().hiddenRestart } });
  assert.equal(restarted.bg.startHidden([]), true);
  assert.equal(restarted.bg.startHidden([]), false, 'işaret bir kerelik');
  assert.equal(setup({ stored: { hiddenRestart: Date.now() - 3600_000 } }).bg.startHidden([]), false);
});

test('oturum açılışı: yalnız ayar değişince yazılır; --hidden arka plan kapalıysa yok sayılır', () => {
  const on = setup({ packaged: true, settings: { startup: true } });
  assert.deepEqual(on.log, [['login', true, '--hidden']]);
  on.bg.refresh();
  assert.equal(on.log.length, 1);
  on.state.patch({ settings: cleanSettings({ startup: true, reminders: false }) });
  on.bg.refresh();
  assert.deepEqual(on.log.at(-1), ['login', false, '--hidden']);
  assert.equal(setup().bg.startHidden(['x', '--hidden']), true);
  assert.equal(setup({ settings: { background: false } }).bg.startHidden(['--hidden']), false);
});
