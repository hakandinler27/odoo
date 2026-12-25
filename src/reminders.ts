// Hatırlatmaların arayüz tarafı: uygulama içi kart, erteleme, telefondaki bildirimlerin kurulması ve izinleri, ayarlar.
// Masaüstünde zamanı ana süreç izler (electron/reminders.js); burada yalnız kart gösterilir. Telefonda gelecek
// hatırlatmalar işletim sistemine kurulur (shared/reminders.js).
import { L } from './i18n';
import { dueKey, groupDue, reminderBody, reminderTitle, snoozeTime } from '../shared/reminders.js';
import { dueReminders, reminderTime } from '../shared/tasks.js';
import { prefs, setPrefs } from './settings';
import type { DeviceReminders, Task } from './types';
import { contextMenu, debounce, h, toast } from './ui';

type TaskRef = { path: string; line: number; raw: string };

export interface RemindersHost {
  /** Ek pencere: hatırlatmalar yalnız ana pencerede gösterilir. */
  popout: boolean;
  /** Görevleri yüklenmiş kasa; yükleme sürerken null. */
  vaultRoot(): string | null;
  tasks(): Task[];
  open(t: TaskRef): Promise<unknown>;
  complete(t: Task): Promise<boolean>;
  edit(t: Task, patch: { reminder: string }): Promise<boolean>;
  /** Görev panelini öne getirir. */
  show(): void;
}

// Mobil arka uçta olmayan yöntemler de çağrılabilir görünür (src/mobile/api.ts); bu yüzden varlıkları `in` ile sorulur.
const has = (key: string) => key in window.api;
/** Masaüstü: zamanı ana süreç izler. */
const byMain = () => has('remindersConfigure');
const device = (): DeviceReminders | null => (has('deviceReminders') ? (window.api.deviceReminders ?? null) : null);

/** Bir kez "Şimdi değil" dendi; bir daha kendiliğinden sorulmaz (ayarlardan açılabilir). */
const ASKED = 'reminders:asked';

// ---------- Kart ----------

const cards = new Map<string, HTMLElement>();
function addCard(key: string, card: HTMLElement) {
  cards.get(key)?.remove();
  cards.set(key, card);
  card.setAttribute('role', 'alert');
  document.getElementById('toasts')!.append(card);
}
const dropCard = (key: string) => (cards.get(key)?.remove(), void cards.delete(key));
/** Kartın düğmesi: önce kart kapanır, sonra iş yapılır. */
const act = (key: string, label: string, run?: () => unknown) => h('button', { type: 'button', onclick: () => (dropCard(key), void run?.()) }, label);

function snoozeButton(key: string, t: Task, host: RemindersHost) {
  const to = (kind: '10m' | '1h' | 'tomorrow') => async () => {
    const reminder = snoozeTime(kind);
    if (!(await host.edit(t, { reminder }))) return;
    dropCard(key);
    toast(L`Ertelendi: ${reminder}`);
  };
  return h(
    'button',
    {
      type: 'button',
      className: 'reminder-snooze',
      ariaHasPopup: 'menu',
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        const { left, top } = (e.currentTarget as HTMLElement).getBoundingClientRect(); // Klavyeyle açılınca fare konumu yoktur.
        contextMenu(new MouseEvent('click', { clientX: left, clientY: top - 110 }), [
          { label: L('10 dakika sonra'), run: () => void to('10m')() },
          { label: L('1 saat sonra'), run: () => void to('1h')() },
          { label: L('Yarın 09:00'), run: () => void to('tomorrow')() },
        ]);
      },
    },
    L('Ertele'),
  );
}

/** Uygulama içi hatırlatma kartları: kapatılana ya da görev tamamlanana kadar durur. */
function showCards(due: Task[], host: RemindersHost) {
  for (const { title, body, task, count } of groupDue(due)) {
    const single = count === 1;
    const key = single ? dueKey(task) : `*${due.map(dueKey).join('\n')}`;
    addCard(
      key,
      h(
        'div',
        { className: 'toast reminder' },
        h('div', { className: 'reminder-title' }, '⏰ ' + title),
        h('div', { className: 'reminder-body' }, body),
        h(
          'div',
          { className: 'reminder-actions' },
          act(key, L('Aç'), () => (single ? host.open(task) : host.show())),
          single && act(key, L('Tamamla'), () => host.complete(task)),
          // Tekrarlayan görevde ⏰ değişseydi sonraki tekrarların saati de kayardı.
          single && !task.recurrence && snoozeButton(key, task, host),
          act(key, L('Kapat')),
        ),
      ),
    );
  }
}

// ---------- Kurulum ----------

/** Uygulama açılana kadar bekleyen bildirim dokunuşları (telefon). */
let whenReady: (() => void)[] | null = [];
/** Kasa ve bölmeler yüklendi: bekleyen kartlar, bildirim dokunuşları ve tepsi komutları gelsin. */
export function remindersReady() {
  if (has('remindersReady')) void window.api.remindersReady?.();
  const list = whenReady ?? [];
  whenReady = null;
  for (const run of list) run();
}

export function initReminders(host: RemindersHost) {
  const main = byMain();
  const phone = host.popout ? null : device();
  /** Bu çalışmada bildirilenler: saat geri alınınca aynı hatırlatma yinelenmesin. */
  const delivered = new Set<string>();
  let visibleSince = Date.now();

  /** Telefon ve tarayıcı: zamanı gelenleri bulur. Son bakılan an kasa başına saklanır; gizliyken ilerlemez. */
  async function check(now = Date.now()) {
    const root = host.vaultRoot();
    if (main || host.popout || !root || document.hidden) return;
    const key = 'reminders:' + root;
    const last = Number(localStorage.getItem(key)) || now;
    localStorage.setItem(key, String(now)); // Bildirmeden önce yazılır; bildirim sırasında kapanırsa da yinelenmesin.
    if (!prefs().reminders) return;
    const all = host.tasks();
    const due = (dueReminders(all, last, now) as Task[]).filter((t) => !delivered.has(dueKey(t)));
    if (!due.length) return;
    for (const t of due) delivered.add(dueKey(t));
    const show = phone ? await phone.cards(all, due, { root, visibleSince }).catch(() => due) : due;
    if (host.vaultRoot() === root) showCards(show, host);
  }

  /** Hatırlatması olan kasada bildirim izni yoksa, neden gerektiğini anlatan bir kart (ilk açılışta hatırlatma yoktur). */
  async function offerPermission() {
    if (!phone || localStorage.getItem(ASKED) || cards.has(ASKED) || !prefs().reminders) return;
    const now = Date.now();
    if (!host.tasks().some((t) => !t.done && t.reminder && reminderTime(t.reminder) > now)) return;
    if ((await phone.status().catch(() => null))?.permission !== 'prompt' || cards.has(ASKED)) return;
    const once = () => localStorage.setItem(ASKED, '1');
    addCard(
      ASKED,
      h(
        'div',
        { className: 'toast reminder reminder-ask' },
        h('div', { className: 'reminder-title' }, L('Hatırlatmalar bildirim olarak gelsin mi?')),
        h('div', { className: 'reminder-body' }, L('Telefon, zamanı gelen ⏰ görevleri uygulama kapalıyken de bildirsin diye izin ister. İzin vermezsen yalnız uygulama açıkken görürsün.')),
        h(
          'div',
          { className: 'reminder-actions' },
          act(ASKED, L('İzin ver'), async () => {
            once();
            await askPermission();
            sync();
          }),
          act(ASKED, L('Şimdi değil'), once),
        ),
      ),
    );
  }

  /** Görevler ya da ayarlar değişti: telefondaki kurulu bildirimler yeni listeye uydurulur. */
  const sync = debounce(() => {
    const root = host.vaultRoot();
    if (!phone || !root) return;
    phone.sync(host.tasks(), { root, on: prefs().reminders }).catch((err) => console.warn('hatırlatmalar kurulamadı', err)); // i18n-ignore
    void offerPermission();
  }, 300);

  const configure = () => {
    const { reminders, background, startup, templateDir } = prefs();
    if (main) void window.api.remindersConfigure!({ reminders, background, startup, templateDir }).catch(() => {});
    sync();
  };

  if (main && !host.popout) window.api.onRemindersDue?.((due) => showCards(due, host));
  if (!host.popout) configure();
  if (phone) {
    phone.onAction(({ action, root, path, line, raw }) => {
      const run = async () => {
        if (root !== host.vaultRoot()) return toast(L('Bu hatırlatma başka bir kasadan; görmek için o kasayı aç.'), 'error');
        if (action === 'open') return void host.open({ path, line, raw });
        if (await host.complete({ path, line, raw } as Task)) toast(L('Görev tamamlandı.'));
      };
      whenReady ? whenReady.push(() => void run()) : void run();
    });
    phone.onReceived(() => void check());
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    visibleSince = Date.now();
    void check();
    sync(); // Tam zamanlı alarm izni sistem ayarlarından değişmiş olabilir.
  });

  return {
    check: () => void check(),
    /** Görevler değişti: tamamlanan ya da değişen görevin kartı kalkar. */
    changed() {
      const open = new Set(host.tasks().filter((t) => !t.done && t.reminder).map(dueKey));
      for (const key of cards.keys()) if (key !== ASKED && key[0] !== '*' && !open.has(key)) dropCard(key);
      void check();
      sync();
    },
    configure,
    /** Görev bildirimden açıldı: aynı görevin kartı kalkar. */
    opened(t: TaskRef) {
      const task = host.tasks().find((x) => x.path === t.path && x.raw === t.raw);
      if (task) dropCard(dueKey(task));
    },
    vaultOpened() {
      for (const key of [...cards.keys()]) dropCard(key);
      delivered.clear();
    },
  };
}

/** Tepsi menüsünün komutları ve pencere gizlenmeden önceki kaydetme (yalnız masaüstü). */
export function initBackground(host: { commands: Record<string, () => unknown>; settle(): Promise<boolean> }) {
  if (!byMain()) return;
  window.api.onAppCommand?.((id) => void host.commands[id]?.());
  window.api.onHide?.(async ({ id, backgroundOff }) => {
    if (backgroundOff) setPrefs({ background: false });
    const ok = await host.settle().catch(() => false);
    if (!ok) toast(L('Şifreli nottaki son değişiklikler kaydedilemediği için pencere açık bırakıldı.'), 'error');
    void window.api.windowSettled?.(id, ok);
  });
}

// ---------- İzin ve deneme ----------

const DENIED = () => L('Bildirim izni kapalı. Telefonun Ayarlar → Uygulamalar → Onedaisy Note → Bildirimler bölümünden açabilirsin.');
const MUTED = () => L('“Görev hatırlatmaları” bildirim kanalı kapatılmış. Telefonun Ayarlar → Uygulamalar → Onedaisy Note → Bildirimler bölümünden aç.');

/** Telefonda bildirim iznini ister; verilmediyse nereden açılacağını söyler. */
async function askPermission() {
  const phone = device();
  if (!phone) return;
  localStorage.setItem(ASKED, '1');
  dropCard(ASKED);
  if ((await phone.request().catch(() => 'denied')) !== 'granted') toast(DENIED(), 'error');
}

async function sendTest(): Promise<{ ok: boolean; hint: string }> {
  const phone = device();
  if (!phone) return window.api.testReminder!();
  let status = await phone.status();
  if (status.permission === 'prompt') (await askPermission(), (status = await phone.status()));
  if (status.permission !== 'granted') return { ok: false, hint: DENIED() };
  if (status.muted) return { ok: false, hint: MUTED() };
  await phone.test({ delay: 5000, title: L('Deneme bildirimi'), body: L('Hatırlatmalar bu telefona böyle gelecek.'), exact: status.exact });
  return {
    ok: true,
    hint: L('Bildirim birkaç saniye içinde gelecek; beklerken uygulamadan çıkabilirsin. Gelmezse telefonun pil ayarlarında Onedaisy Note\'u “kısıtlanmamış” yap.'),
  };
}

// ---------- Ayarlar > Editör ----------

type Row = (name: string, desc: string | null, ...control: (Node | null | false)[]) => HTMLElement;
type Toggle = (key: 'reminders' | 'background' | 'startup', label: string, after?: () => void) => HTMLInputElement;

export function reminderSettings(row: Row, toggle: Toggle): HTMLElement[] {
  const phone = device();
  const native = byMain() || !!phone;
  const rows: HTMLElement[] = [];

  const background = toggle('background', L('Pencere kapanınca arka planda çalış'), draw);
  const startup = toggle('startup', L('Windows ile birlikte başlat'));
  const desktopRows = [
    row(
      L('Pencere kapanınca arka planda çalış'),
      L('Hatırlatmalar pencere kapalıyken de gelsin diye Onedaisy Note saatin yanındaki simgede çalışmayı sürdürür. Tamamen kapatmak için simgeye sağ tıklayıp “Çık” de. Kapalıyken pencereyle birlikte uygulama da kapanır.'),
      background,
    ),
    row(L('Windows ile birlikte başlat'), L('Bilgisayar açılınca Onedaisy Note penceresiz, simge olarak başlar; böylece hatırlatmalar sen uygulamayı açmadan da gelir.'), startup),
  ];
  for (const el of desktopRows) el.hidden = true;

  const permission = h('button', { type: 'button', className: 'reminder-system', hidden: true });
  const phoneRow = row(L('Bildirim izni'), '…', permission);
  const phoneText = phoneRow.querySelector<HTMLElement>('.desc')!;
  async function drawPhone() {
    const s = await phone!.status().catch(() => null);
    if (!s) return void (phoneRow.hidden = true);
    const blocked = s.permission === 'denied' || s.muted;
    phoneText.classList.toggle('bad', blocked);
    phoneText.textContent =
      s.permission === 'prompt' ? L('Hatırlatmaların uygulama kapalıyken de gelmesi için bildirim izni gerekir.')
      : s.permission === 'denied' ? DENIED()
      : s.muted ? MUTED()
      : s.exact ? L('Hatırlatmalar uygulama kapalıyken de dakikasında gelir.')
      : L('Hatırlatmalar gelir ama telefon pil için birkaç dakika geciktirebilir. Dakikasında gelmesi için “Alarmlar ve hatırlatıcılar” iznini aç.');
    permission.hidden = blocked || (s.permission === 'granted' && s.exact);
    permission.textContent = s.permission === 'prompt' ? L('İzin ver') : L('Ayarı aç');
    permission.onclick = async () => {
      await (s.permission === 'prompt' ? askPermission() : phone!.openExact().catch(() => {}));
      setPrefs({}); // Yeni izinle bildirimler yeniden kurulsun.
      void drawPhone();
    };
  }

  function draw() {
    background.disabled = !prefs().reminders;
    startup.disabled = !prefs().reminders || !prefs().background;
    phoneRow.hidden = !prefs().reminders;
  }
  const main = toggle('reminders', L('Görev hatırlatmaları'), async () => {
    draw();
    if (phone && prefs().reminders && (await phone.status().catch(() => null))?.permission === 'prompt') await askPermission();
    if (phone) (setPrefs({}), void drawPhone());
  });
  rows.push(
    row(L('Görev hatırlatmaları'), native ? L('⏰ tarihi gelen görevler sistem bildirimi olarak gelir.') : L('⏰ tarihi gelen görevler, uygulama açıkken kart olarak gösterilir.'), main),
  );

  if (byMain()) {
    rows.push(...desktopRows);
    void window.api.backgroundSupported?.().then((yes) => desktopRows.forEach((el) => (el.hidden = !yes)), () => {});
  }
  if (phone) {
    rows.push(phoneRow);
    void drawPhone();
  }
  if (native) {
    const result = h('div', { className: 'desc reminder-test-result' });
    result.setAttribute('aria-live', 'polite');
    const system = h('button', { type: 'button', className: 'reminder-system', hidden: true, onclick: () => void window.api.openNotificationSettings?.() }, L('Windows bildirim ayarları'));
    const send = h('button', { type: 'button', className: 'reminder-test' }, L('Test bildirimi gönder'));
    send.onclick = async () => {
      send.disabled = true;
      result.classList.remove('bad');
      result.textContent = L('Birkaç saniye içinde gelecek…');
      const res = await sendTest().catch((err) => ({ ok: false, hint: String((err as Error)?.message ?? err) }));
      result.classList.toggle('bad', !res.ok);
      result.textContent = res.hint;
      system.hidden = !!phone || !navigator.platform.startsWith('Win');
      send.disabled = false;
      if (phone) void drawPhone();
    };
    const test = row(L('Bildirimleri dene'), L('Birkaç saniye sonra gerçek bir bildirim gösterir.'), system, send);
    test.querySelector('.info')!.append(result);
    rows.push(test);
  }
  draw();
  return rows;
}
