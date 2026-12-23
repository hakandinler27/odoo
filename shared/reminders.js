// Hatırlatmaların (⏰) sistem bildirimi olarak ulaştırılması: masaüstünde ana sürecin zamanlayıcısı, telefonda işletim
// sistemine önceden verilen bildirimler. Saat, zamanlayıcı ve bildirim uçları dışarıdan verilir; böylece sınanabilir.
import { L } from './i18n.js';
import { noteName } from './links.js';
import { addDays, dueReminders, plainTaskText, reminderTime, todayStr } from './tasks.js';

/** Android uygulama başına 500 alarma izin verir; en yakın bu kadarı kurulur, uygulama açıldıkça sıradakiler eklenir. */
export const MAX_SCHEDULED = 200;
const DAY = 86400000;
/** Zamanlayıcı en çok bu kadar uyur: uykudan dönüş, saat ve saat dilimi değişikliği en geç bu sürede fark edilir. */
export const MAX_SLEEP = 60_000;

/** FNV-1a, 31 bit: Android bildirim kimliği pozitif bir int olmalı. */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 1 || 1;
}

/** Bildirimin başlığı (görevin metni) ve gövdesi (not adı ve saat). */
export const reminderTitle = (t) => plainTaskText(t.text).slice(0, 200);
export const reminderBody = (t) => `${noteName(t.path)} · ${t.reminder.slice(11)}`;

/** Hatırlatmanın bir çalışma boyunca bir kez bildirilmesi için anahtarı. */
export const dueKey = (t) => `${t.path}\n${t.reminder}\n${t.text}`;

/** Aynı anda gelen çok sayıda hatırlatma tek bildirimde toplanır. @returns {{title: string, body: string, task: any, count: number}[]} */
export function groupDue(due) {
  if (due.length <= 3) return due.map((task) => ({ title: reminderTitle(task), body: reminderBody(task), task, count: 1 }));
  const body = due.slice(0, 4).map(reminderTitle).join(', ') + (due.length > 4 ? '…' : '');
  return [{ title: L`${due.length} hatırlatma`, body, task: due[0], count: due.length }];
}

/** Erteleme seçeneğinin yeni ⏰ değeri: "YYYY-AA-GG SS:DD". @param {'10m' | '1h' | 'tomorrow'} kind */
export function snoozeTime(kind, now = Date.now()) {
  if (kind === 'tomorrow') return `${addDays(todayStr(new Date(now)), 1)} 09:00`;
  // Dakikaya yukarı yuvarlanır; erteleme söz verilen süreden kısa olmasın.
  const d = new Date(Math.ceil((now + (kind === '1h' ? 60 : 10) * 60_000) / 60_000) * 60_000);
  const two = (n) => String(n).padStart(2, '0');
  return `${todayStr(d)} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * Açık görevlerin hatırlatmaları, değişmeyen kimlikleriyle. Kimlik satır numarasına, önceliğe ya da son tarihe bağlı
 * değildir; not, metin ya da ⏰ değişince değişir. Birebir aynı görevler sıra numarasıyla ayrılır.
 */
export function reminderEntries(tasks, root) {
  const used = new Set();
  return tasks
    .filter((t) => !t.done && t.reminder)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line))
    .map((task) => {
      let id;
      for (let n = 0; used.has((id = hash([root, task.path, task.reminder, task.text, n].join('\n')))); n++);
      used.add(id);
      return { id, at: reminderTime(task.reminder), task };
    });
}

// ---------- Masaüstü: ana süreçteki zamanlayıcı ----------

/**
 * Zamanı gelen görevleri `deliver`e bir kez verir. Hangi ana kadar bakıldığı kasa başına saklanır (load/save); kapalıyken
 * kaçanlar (en çok bir haftalık) sonraki açılışta gelir.
 * @param {{ tasks: () => any[], deliver: (due: any[]) => void, load: (root: string) => number | undefined, save: (root: string, at: number) => void,
 *   now?: () => number, setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (t: any) => void }} deps
 */
export function createReminderTimer({ tasks, deliver, load, save, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let root = null;
  let last = 0;
  let on = true;
  let timer = null;
  /** Bu çalışmada bildirilenler: saat geri alınınca (ayar, saat dilimi) aynı hatırlatma yinelenmesin. */
  const delivered = new Set();

  function check() {
    clearTimer(timer);
    timer = null;
    if (!root) return;
    const at = now();
    const all = tasks();
    const due = (on ? dueReminders(all, last, at) : []).filter((t) => !delivered.has(dueKey(t)));
    // Saat geri alınırsa `last` da geri gelir: yeniden yaşanan dakikaların yeni hatırlatmaları kaçmasın.
    last = at;
    if (due.length) {
      for (const t of due) delivered.add(dueKey(t));
      save(root, at); // Bildirmeden önce: bildirim sırasında kapanırsa da yinelenmesin.
      deliver(due);
    }
    let wait = MAX_SLEEP;
    if (on) for (const t of all) if (!t.done && t.reminder) {
      const ms = reminderTime(t.reminder) - at;
      if (ms > 0 && ms < wait) wait = ms;
    }
    timer = setTimer(check, wait);
  }

  return {
    check,
    /** Kasa açıldı; null: kapandı. */
    open(next) {
      this.flush();
      delivered.clear();
      root = next;
      last = root ? (load(root) ?? now()) : 0;
      check();
    },
    enable(value) {
      if (on === value) return;
      on = value;
      check(); // Kapalıyken geçenler, yeniden açılınca bildirilmez: `last` ilerlemeye devam eder.
    },
    /** Bakılan son anı saklar (gizlenirken, uykudan önce, çıkışta). */
    flush() {
      if (root && last) save(root, last);
    },
    stop() {
      this.flush();
      clearTimer(timer);
      root = null;
    },
  };
}

// ---------- Telefon: işletim sistemine kurulan bildirimler ----------

/**
 * Cihazda kayıtlı olanlarla olması gerekenlerin farkı.
 * @param {{id: number, extra?: any}[]} stored kurulu ve (perdeden silinmemiş) gösterilmiş bildirimler
 * @param {ReturnType<typeof reminderEntries>} entries kasadaki bütün açık hatırlatmalar
 * @returns {{ cancel: number[], clear: number[], schedule: any[] }} cancel: kurulu ama artık istenmeyen; clear: gösterilmiş, görevi
 *   tamamlanmış ya da değişmiş; schedule: yeni ya da değişmiş
 */
export function diffReminders(stored, entries, { root, now, on = true, exact = true, language = 'tr', limit = MAX_SCHEDULED }) {
  const open = new Set(entries.map((e) => e.id));
  const wanted = new Map(
    (on ? entries : [])
      .filter((e) => e.at > now)
      .sort((a, b) => a.at - b.at || a.id - b.id)
      .slice(0, limit)
      .map(({ id, at, task }) => {
        const title = reminderTitle(task);
        const body = reminderBody(task);
        const { path, line, raw, reminder } = task;
        // line imzada yoktur: satırın kayması yeniden kurmayı gerektirmez, görev metninden bulunur.
        const sig = hash([title, body, raw, exact, language].join('\n'));
        return [id, { id, at, title, body, exact, extra: { defter: true, root, path, line, raw, local: reminder, at, sig } }];
      }),
  );
  const cancel = [];
  const clear = [];
  for (const { id, extra } of stored) {
    if (!extra?.defter) continue; // Deneme bildirimi
    if (extra.at <= now) {
      if (extra.root === root && !open.has(id)) clear.push(id);
      continue;
    }
    const next = wanted.get(id);
    if (!next) cancel.push(id);
    else if (next.at === extra.at && next.extra.sig === extra.sig) wanted.delete(id);
  }
  return { cancel, clear, schedule: [...wanted.values()] };
}

/**
 * Zamanı gelen görevlerden uygulama içi kartla gösterilecekler; gerisi sistem bildirimi olarak zaten ulaşmıştır.
 * @param {ReturnType<typeof reminderEntries>} due
 * @param {{ granted: boolean, visibleSince: number, planned: Record<string, number>, stored: Set<number>, shown: Set<number> }} state
 *   planned: kurulmuş bildirimler (kimlik -> an); stored: cihazda kaydı duranlar (silinen ya da dokunulanın kaydı kalmaz); shown: perdede duranlar
 */
export function needsCard(due, { granted, visibleSince, planned, stored, shown }) {
  return due.filter(({ id, at }) => {
    if (!granted || at >= visibleSince) return true; // İzin yok ya da kullanıcı o sırada uygulamadaydı.
    if (planned[id] !== at) return true; // Hiç kurulmamıştı (sınırın dışında kaldı, izin sonradan verildi).
    return stored.has(id) && !shown.has(id); // Telefon kapalıyken kaçmış.
  });
}

/**
 * @typedef {object} NotificationPort Telefonun bildirim eklentisi (mobile/src/notifications.ts); sınamada sahtesi verilir.
 * @property {(labels: { channel: string, about: string, done: string }) => Promise<unknown>} setup
 * @property {() => Promise<'granted' | 'denied' | 'prompt'>} permission
 * @property {() => Promise<'granted' | 'denied' | 'prompt'>} request
 * @property {() => Promise<boolean>} exact dakikası dakikasına alarm kurulabiliyor mu
 * @property {() => Promise<unknown>} openExact ilgili sistem ayarını açar
 * @property {() => Promise<boolean>} muted hatırlatma kanalı sistem ayarlarından kapatılmış mı
 * @property {() => Promise<{id: number, extra?: any}[]>} stored
 * @property {() => Promise<number[]>} shown
 * @property {(items: any[]) => Promise<unknown>} schedule
 * @property {(ids: number[]) => Promise<unknown>} cancel
 * @property {(ids: number[]) => Promise<unknown>} clear alarmı, perdedeki bildirimi ve kaydı kaldırır
 * @property {(cb: (e: { id: number, action: 'open' | 'done', extra: any }) => void) => void} onAction
 * @property {(cb: () => void) => void} onReceived bildirim, uygulama çalışırken gösterildi
 */

const PLANNED = 'reminders:planned';
const HANDLED = 'reminders:handled';
export const TEST_ID = 1;

/**
 * Telefondaki bildirimleri kasanın hatırlatmalarıyla eşit tutar.
 * @param {NotificationPort} port
 * @param {{ storage: { getItem(k: string): string | null, setItem(k: string, v: string): void }, language: () => string, now?: () => number }} env
 * @returns {import('../src/types').DeviceReminders}
 */
export function createDeviceReminders(port, { storage, language, now = Date.now }) {
  const read = (key, fallback) => {
    try {
      return JSON.parse(storage.getItem(key) ?? 'null') ?? fallback;
    } catch {
      return fallback;
    }
  };
  let labels = null;
  /** @type {Promise<any>} */
  let queue = Promise.resolve();
  let latest = 0;
  /** Eklenti çağrıları sıraya girer; biri başarısız olursa sonrakiler çalışmaya devam eder. */
  const run = (fn) => {
    const job = queue.then(fn);
    queue = job.catch(() => {});
    return job;
  };

  /** Bildirim kanalı ve düğme adı; dil değişince yenilenir. */
  async function setup() {
    if (labels === language()) return;
    await port.setup({ channel: L('Görev hatırlatmaları'), about: L('⏰ tarihi gelen görevler'), done: L('Tamamla') });
    labels = language();
  }

  async function sync(tasks, { root, on }) {
    if ((await port.permission()) !== 'granted') return;
    await setup();
    const at = now();
    const entries = reminderEntries(tasks, root);
    const diff = diffReminders(await port.stored(), entries, { root, now: at, on, exact: await port.exact(), language: language() });
    if (diff.cancel.length) await port.cancel(diff.cancel);
    if (diff.clear.length) await port.clear(diff.clear);
    if (diff.schedule.length) await port.schedule(diff.schedule);
    if (!diff.cancel.length && !diff.schedule.length) return;
    const planned = Object.fromEntries(Object.entries(read(PLANNED, {})).filter(([id, t]) => Number(t) > at - 8 * DAY && !diff.cancel.includes(Number(id))));
    for (const item of diff.schedule) planned[item.id] = item.at;
    storage.setItem(PLANNED, JSON.stringify(planned));
  }

  return {
    /** Kurulu bildirimleri görevlerle eşitler; arka arkaya çağrılarda yalnız sonuncusu çalışır. */
    sync(tasks, opts) {
      const mine = ++latest;
      return run(() => (mine === latest ? sync(tasks, opts) : undefined));
    },
    /** Zamanı gelenlerden kart gösterilecekler; onların sistem bildirimi (varsa) kaldırılır. */
    cards: (tasks, due, { root, visibleSince }) =>
      run(async () => {
        const wanted = new Set(due);
        const entries = reminderEntries(tasks, root).filter((e) => wanted.has(e.task));
        const granted = (await port.permission()) === 'granted';
        const stored = new Set(granted ? (await port.stored()).map((n) => n.id) : []);
        const show = needsCard(entries, { granted, visibleSince, planned: read(PLANNED, {}), stored, shown: new Set(granted ? await port.shown() : []) });
        const dup = show.map((e) => e.id).filter((id) => stored.has(id));
        if (dup.length) await port.clear(dup);
        return show.map((e) => e.task);
      }),
    /** Bildirime ya da "Tamamla"ya dokunuldu. Android son dokunuşu uygulama yeniden kurulunca tekrar verebilir; o atlanır. */
    onAction(cb) {
      port.onAction(({ id, action, extra }) => {
        if (!extra?.defter) return;
        const key = `${id}:${extra.at}:${action}`;
        const handled = read(HANDLED, []);
        if (handled.includes(key)) return;
        storage.setItem(HANDLED, JSON.stringify([...handled, key].slice(-50)));
        cb({ action, root: extra.root, path: extra.path, line: extra.line, raw: extra.raw });
      });
    },
    onReceived: (cb) => port.onReceived(cb),
    async status() {
      const permission = await port.permission();
      return { permission, exact: await port.exact(), muted: permission === 'granted' && (await port.muted()) };
    },
    request: () => run(() => port.request()),
    openExact: () => port.openExact(),
    test: (item) =>
      run(async () => {
        await setup();
        await port.schedule([{ id: TEST_ID, at: now() + item.delay, title: item.title, body: item.body, exact: item.exact, extra: {} }]);
      }),
  };
}
