// Görevler: kasadaki bütün `- [ ]` satırlarının listesi (sol panel), ```görevler blokları ve hatırlatmalar.
// Ayrıştırma, tekrar kuralları, gruplama ve süzme shared/tasks.js içindedir. Görevler ana süreçteki indeksten bir kez
// alınır; kasa değişince yalnız değişen notlarınki yenilenir.
import { dirname, fold, isNotePath, noteName } from '../shared/links.js';
import { L } from '../shared/i18n.js';
import {
  addDays,
  dueReminders,
  editTaskLine,
  filterTasks,
  findTaskLine,
  groupTasks,
  isTasksQuery,
  parseTasks,
  parseTaskSpec,
  plainTaskText,
  runTaskSpec,
  TASK_KEYS,
  taskChips,
  taskDay,
  todayStr,
  toggleTaskLine,
  updateTaskLine,
} from '../shared/tasks.js';
import { icon } from './icons';
import { prefs } from './settings';
import './styles/tasks.css';
import { chipDom, taskDialog } from './task-edit';
import type { Task } from './types';
import { contextMenu, debounce, h, toast } from './ui';

export interface TasksHost {
  /** Ek pencere: hatırlatmalar yalnız ana pencerede bildirilir. */
  popout: boolean;
  vaultRoot(): string | null;
  /** Notu açıp satıra gider. */
  open(path: string, line: number, newTab: boolean): Promise<unknown>;
  /** Not bir bölmede açıksa editörü (değişiklik oradan yapılır; kaydedilmemiş metin korunur). */
  editor(path: string): { text(): string; setText(text: string, focus?: boolean): void } | null;
  /** Açık olmayan nota yazar. */
  write(path: string, text: string): Promise<void>;
  /** Görevler değişti: takvim yenilensin. */
  changed(): void;
  /** Gün değişti (gece yarısı): notlardaki rozetler yeniden çizilsin. */
  dayChanged(): void;
  /** Görev panelini öne getirir. */
  show(): void;
}

let host: TasksHost;
const store = new Map<string, Task[]>();
let flat: Task[] | null = null;
let byDay: Map<string, Task[]> | null = null;
let loaded = false;
let generation = 0;
let queue: Promise<unknown> = Promise.resolve();
let edits: Promise<unknown> = Promise.resolve();
/** Ekrandaki ```görevler blokları; `seen`: belgeye eklenmişti (sonradan kaldırıldıysa listeden düşer). */
const blocks = new Set<{ el: HTMLElement; seen: boolean; draw(): void }>();
let drawPane = () => {};

const message = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Şablonlardaki `- [ ]` satırları görev değildir. */
const hidden = (path: string) => path.startsWith(prefs().templateDir + '/');
const allTasks = () => (flat ??= [...store].flatMap(([path, tasks]) => (hidden(path) ? [] : tasks)));

/** Açık görevler, takvimdeki günlerine göre. */
export function tasksOn(): Map<string, Task[]> {
  if (!byDay) {
    byDay = new Map();
    for (const t of allTasks()) {
      const day = t.done ? null : taskDay(t);
      if (day) byDay.get(day)?.push(t) ?? byDay.set(day, [t]);
    }
  }
  return byDay;
}

function setNote(path: string, tasks: Omit<Task, 'path'>[]) {
  if (tasks.length) store.set(path, tasks.map((t) => ({ ...t, path })));
  else store.delete(path);
}

function changed() {
  flat = byDay = null;
  drawPane();
  for (const b of [...blocks]) {
    if (b.el.isConnected) {
      b.seen = true;
      b.draw();
    } else if (b.seen) blocks.delete(b);
  }
  host.changed();
}

/** Görevleri indeksten alır (paths: yalnız bu yollar). İstekler sıraya girer ki eski yanıt yenisini ezmesin. */
function fetchTasks(paths: string[] | null) {
  const mine = generation;
  queue = queue.then(async () => {
    if (mine !== generation) return;
    const rows = await window.api.tasks(paths).catch(() => null);
    if (!rows || mine !== generation) return;
    const old = new Map<string, Task[]>();
    if (!paths) {
      for (const [p, tasks] of store) old.set(p, tasks);
      store.clear();
    } else {
      const dirs = paths.filter((p) => !isNotePath(p)).map((p) => p + '/');
      const gone = [...paths, ...(dirs.length ? [...store.keys()].filter((p) => dirs.some((d) => p.startsWith(d))) : [])];
      for (const p of gone) {
        const tasks = store.get(p);
        if (tasks) old.set(p, tasks);
        store.delete(p);
      }
    }
    for (const { path, tasks } of rows) {
      // Kaydedilmemiş değişikliği olabilecek açık notta ekrandaki metin esastır.
      const live = host.editor(path)?.text();
      setNote(path, live == null ? tasks : parseTasks(live));
    }
    const same = loaded && old.size === rows.length && rows.every(({ path }) => JSON.stringify(old.get(path)) === JSON.stringify(store.get(path)));
    loaded = true;
    if (!same) changed();
    checkReminders();
  });
  return queue;
}

/**
 * Görevin satırını değiştirir: not açıksa editörden (geri alınabilir), değilse dosyadan. Satır bu arada kaymışsa
 * aynı metinli satır bulunur; bulunamazsa hiçbir şey yazılmaz. Değişiklikler sıraya girer.
 */
function editTask(t: Task, edit: (line: string) => string[] | null): Promise<boolean> {
  const run = async () => {
    const stale = () => (toast(L('Not bu arada değişmiş; görev bulunamadı.'), 'error'), void fetchTasks([t.path]), false);
    const apply = (text: string) => editTaskLine(text, t.line, t.raw, edit);
    try {
      const disk = host.editor(t.path) ? null : await window.api.readNote(t.path);
      const editor = host.editor(t.path); // Okurken açılmış olabilir.
      const next = apply(editor ? editor.text() : disk!);
      if (next == null) return stale();
      if (editor) editor.setText(next, false);
      else await host.write(t.path, next);
      setNote(t.path, parseTasks(next));
      changed();
      return true;
    } catch (err) {
      toast(L`Görev yazılamadı: ${message(err)}`, 'error');
      return false;
    }
  };
  const job = edits.then(run);
  edits = job;
  return job;
}

const toggle = (t: Task) =>
  editTask(t, (line) => {
    const res = toggleTaskLine(line);
    return res && (res.next != null ? [res.next, res.line] : [res.line]);
  });

async function edit(t: Task) {
  const next = await taskDialog(t.raw);
  if (next != null && next !== t.raw) await editTask(t, () => [next]);
}
const setDue = (t: Task, due: string | null) => editTask(t, (line) => [updateTaskLine(line, { due })]);

/** Görevin güncel satırına gider (liste çizildikten sonra not değişmiş olabilir). */
async function openTask(t: { path: string; line: number; raw: string }, newTab = false) {
  const text = host.editor(t.path)?.text() ?? (await window.api.readNote(t.path).catch(() => ''));
  const line = findTaskLine(text.split('\n'), t.line, t.raw);
  await host.open(t.path, line < 0 ? t.line : line, newTab);
}

// ---------- Liste çizimi ----------

const keyOf = (t: Task) => `${t.path}\n${t.line}`;
const rowTasks = new WeakMap<Element, Task>();

function taskText(t: Task) {
  // Etiketler renkli, gerisi düz metin.
  return plainTaskText(t.text)
    .split(/((?:^|(?<=[\s(]))#[\p{L}\p{N}_][\p{L}\p{N}_/-]*)/u)
    .map((part, i) => (i % 2 ? h('span', { className: 'tk-tag' }, part) : part));
}

function row(t: Task, today: string, showNote: boolean) {
  const box = h('input', { type: 'checkbox', checked: t.done, tabIndex: -1, title: L(t.done ? 'Yeniden aç' : 'Tamamla'), ariaLabel: plainTaskText(t.text) });
  const pencil = h('button', { className: 'tk-edit', type: 'button', tabIndex: -1, title: L('Düzenle (E)'), ariaLabel: L('Görevi düzenle') }, '✎');
  const el = h(
    'div',
    { className: 'tk-row' + (t.done ? ' done' : ''), tabIndex: -1, title: `${t.path}:${t.line + 1}` },
    box,
    h(
      'div',
      { className: 'tk-main' },
      h('div', { className: 'tk-text' }, ...taskText(t)),
      h('div', { className: 'tk-meta' }, ...taskChips(t, { today, relative: true }).map(chipDom), showNote && h('span', { className: 'tk-note' }, noteName(t.path))),
    ),
    pencil,
  );
  rowTasks.set(el, t);
  return el;
}

function rowMenu(e: MouseEvent, t: Task) {
  const today = todayStr();
  contextMenu(e, [
    { label: L('Nota git'), run: () => void openTask(t) },
    { label: L('Yeni sekmede aç'), run: () => void openTask(t, true) },
    null,
    { label: L(t.done ? 'Yeniden aç' : 'Tamamla'), run: () => void toggle(t) },
    { label: L('Düzenle…'), run: () => void edit(t) },
    ...(t.done
      ? []
      : [
          null,
          { label: L('Son tarih: bugün'), run: () => void setDue(t, today) },
          { label: L('Son tarih: yarın'), run: () => void setDue(t, addDays(today, 1)) },
          { label: L('Son tarih: bir hafta sonra'), run: () => void setDue(t, addDays(today, 7)) },
          t.due ? { label: L('Son tarihi kaldır'), run: () => void setDue(t, null) } : null,
        ]),
  ]);
}

/** Listedeki fare ve klavye olayları tek yerden: tık/Enter gider, Boşluk tamamlar, E düzenler, oklar gezer. */
function bindRows(list: HTMLElement) {
  const at = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('.tk-row');
  const click = (e: MouseEvent) => {
    const el = at(e);
    const t = el && rowTasks.get(el);
    if (!t || e.button > 1) return;
    const target = e.target as HTMLElement;
    e.preventDefault();
    if (target instanceof HTMLInputElement) void toggle(t);
    else if (target.closest('.tk-edit')) void edit(t);
    else void openTask(t, e.ctrlKey || e.metaKey || e.button === 1);
  };
  list.addEventListener('click', click);
  list.addEventListener('auxclick', click);
  list.addEventListener('contextmenu', (e) => {
    const el = at(e);
    if (el) (e.stopPropagation(), rowMenu(e, rowTasks.get(el)!));
  });
  list.addEventListener('keydown', (e) => {
    const el = at(e);
    const t = el && rowTasks.get(el);
    if (!el || !t || e.ctrlKey || e.metaKey || e.altKey) return;
    const rows = [...list.querySelectorAll<HTMLElement>('.tk-row')];
    if (e.key === 'ArrowDown') rows[rows.indexOf(el) + 1]?.focus();
    else if (e.key === 'ArrowUp') rows[rows.indexOf(el) - 1]?.focus();
    else if (e.key === 'Enter') void openTask(t);
    else if (e.key === ' ') void toggle(t);
    else if (e.key.toLowerCase() === 'e') void edit(t);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
}

/** Listeyi yeni içerikle değiştirir; klavye odağı aynı görevde (kalmadıysa aynı sırada) kalır. */
function replaceRows(list: HTMLElement, children: Node[]) {
  const active = document.activeElement?.closest<HTMLElement>('.tk-row');
  const had = active && list.contains(active) ? { key: keyOf(rowTasks.get(active)!), index: [...list.querySelectorAll('.tk-row')].indexOf(active) } : null;
  list.replaceChildren(...children);
  const rows = [...list.querySelectorAll<HTMLElement>('.tk-row')];
  if (rows[0]) rows[0].tabIndex = 0;
  if (had) (rows.find((r) => keyOf(rowTasks.get(r)!) === had.key) ?? rows[Math.min(had.index, rows.length - 1)])?.focus({ preventScroll: true });
}

const groupHead = (label: string, n: number) => [h('span', {}, label), h('span', { className: 'tk-count' }, String(n))];

// ---------- Sol paneldeki görünüm ----------

/** Bir grupta ilk başta çizilen satır sayısı; gerisi "daha fazla" ile açılır. */
const PAGE = 100;

function createPane(pane: HTMLElement) {
  const filter = { query: '', tag: '', folder: '' };
  const load = <T>(key: string, fallback: T): T => {
    try {
      return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
    } catch {
      return fallback;
    }
  };
  const closed = new Set<string>(load('tasksCollapsed', ['done']));
  const limits = new Map<string, number>();
  const search = h('input', { id: 'task-search', type: 'search', placeholder: L('Görev süz: kelime, #etiket, -hariç…'), spellcheck: false, ariaLabel: L('Görevleri süz') });
  const tag = h('select', { id: 'task-tag', ariaLabel: L('Etikete göre süz') });
  const folder = h('select', { id: 'task-folder', ariaLabel: L('Klasöre göre süz') });
  const list = h('div', { id: 'task-list' });
  pane.replaceChildren(h('div', { className: 'tk-tools' }, search, h('div', { className: 'tk-selects' }, tag, folder)), list);
  bindRows(list);

  const options = (el: HTMLSelectElement, all: string, values: string[], current: string, label: (v: string) => string) => {
    // Seçili değer artık yoksa da listede kalır; süzgeç kendiliğinden değişmesin.
    if (current && !values.includes(current)) values = [current, ...values];
    const next = [all, ...values.map(label)].join('\n');
    if (el.dataset.options !== next) {
      el.dataset.options = next;
      el.replaceChildren(h('option', { value: '' }, all), ...values.map((value) => h('option', { value }, label(value))));
    }
    el.value = current;
    el.classList.toggle('on', !!current);
  };

  function draw() {
    if (pane.hidden) return;
    const today = todayStr();
    const tasks = allTasks();
    const tags = new Map<string, string>();
    const folders = new Set<string>();
    for (const t of tasks) {
      for (const name of t.tags) {
        const parts = name.split('/');
        for (let i = 1; i <= parts.length; i++) {
          const part = parts.slice(0, i).join('/');
          if (part && !tags.has(fold(part))) tags.set(fold(part), part);
        }
      }
      for (let d = dirname(t.path); d && !folders.has(d); d = dirname(d)) folders.add(d);
    }
    const sorted = (it: Iterable<string>) => [...it].sort((a, b) => a.localeCompare(b, 'tr'));
    options(tag, L('Tüm etiketler'), sorted(tags.values()), filter.tag, (v) => '#' + v);
    options(folder, L('Tüm klasörler'), sorted(folders), filter.folder, (v) => v);

    const groups = groupTasks(filterTasks(tasks, filter), today) as { id: string; label: string; tasks: Task[] }[];
    const top = pane.scrollTop;
    replaceRows(
      list,
      groups.length
        ? groups.map((g) => {
            const open = !closed.has(g.id);
            const head = h('button', { className: 'tk-head', type: 'button' }, ...groupHead(g.label, g.tasks.length));
            head.prepend(icon('chevron', 12));
            head.setAttribute('aria-expanded', String(open));
            head.onclick = () => {
              if (!closed.delete(g.id)) closed.add(g.id);
              localStorage.setItem('tasksCollapsed', JSON.stringify([...closed]));
              draw();
              list.querySelector<HTMLElement>(`[data-group="${g.id}"] .tk-head`)?.focus();
            };
            const limit = limits.get(g.id) ?? PAGE;
            const more = g.tasks.length - limit;
            return h(
              'section',
              { className: 'tk-group' + (open ? ' open' : ''), dataset: { group: g.id } },
              head,
              ...(open ? g.tasks.slice(0, limit).map((t) => row(t, today, true)) : []),
              open && more > 0 && h('button', { className: 'tk-more', type: 'button', onclick: () => (limits.set(g.id, limit + PAGE * 3), draw()) }, L`${more} görev daha göster`),
            );
          })
        : [
            h(
              'div',
              { className: 'tree-empty' },
              L(!loaded ? 'Yükleniyor…' : tasks.length ? 'Süzgece uyan görev yok.' : 'Kasada görev yok. Bir nota “- [ ] iş 📅 2026-12-31” gibi bir satır yazınca burada görünür.'),
            ),
          ],
    );
    pane.scrollTop = top;
  }
  drawPane = draw;

  search.addEventListener('input', debounce(() => ((filter.query = search.value), limits.clear(), draw()), 120));
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), list.querySelector<HTMLElement>('.tk-row')?.focus());
    else if (e.key === 'Escape' && search.value) (e.stopPropagation(), (search.value = filter.query = ''), draw());
  });
  tag.onchange = () => ((filter.tag = tag.value), draw());
  folder.onchange = () => ((filter.folder = folder.value), draw());
  // Mobilde odak verilmez: ekran klavyesi listeyi kapatırdı.
  return { shown: () => (draw(), document.documentElement.classList.contains('mobile') || search.focus()) };
}

// ---------- ```görevler blokları ----------

/** Bloğu `el` içine çizer; görevler değiştikçe kendini yeniler. */
function renderBlock(el: HTMLElement, source: string, from: string): Promise<unknown> {
  if (isTasksQuery(source)) {
    el.replaceChildren(h('pre', {}, h('code', {}, source)));
    return Promise.resolve();
  }
  el.classList.add('tasklist');
  // Tıklamalar dış işleyicilere (canlı önizlemede "kaynağı aç") gitmesin; yalnız ✎ bloğu ham hâline döndürür.
  el.addEventListener('mousedown', (e) => {
    if ((e.target as HTMLElement).closest('.tk-source')) return;
    e.stopPropagation();
    if (!(e.target as HTMLElement).closest('input')) e.preventDefault();
  });
  el.addEventListener('click', (e) => !(e.target as HTMLElement).closest('.tk-source') && e.stopPropagation());
  const sourceBtn = () => h('button', { className: 'tk-source', type: 'button', title: L('Kaynağı düzenle') }, '✎');
  const { spec, errors } = parseTaskSpec(source);
  if (errors.length) {
    el.replaceChildren(
      sourceBtn(),
      h(
        'div',
        { className: 'tk-error' },
        ...errors.map((e: string) => h('div', {}, e)),
        h('div', { className: 'tk-help' }, L('Geçerli anahtarlar:')),
        h('ul', {}, ...TASK_KEYS.map((k: { key: string; hint: string }) => h('li', {}, h('code', {}, k.key + ':'), ' ' + k.hint))),
      ),
    );
    return Promise.resolve();
  }
  const list = h('div', { className: 'tk-list' });
  const title = h('div', { className: 'tk-title' });
  el.replaceChildren(sourceBtn(), title, list);
  bindRows(list);
  let limit = PAGE * 2;
  const draw = () => {
    const today = todayStr();
    const res = runTaskSpec(spec, allTasks(), { from, today }) as { groups: { id: string; label: string; tasks: Task[] }[]; total: number; shown: number };
    title.replaceChildren(...[spec.title && h('span', {}, spec.title), h('span', { className: 'tk-total' }, res.shown < res.total ? L`${res.shown} / ${res.total} görev` : L`${res.total} görev`)].filter((x) => x !== ''));
    let left = limit;
    replaceRows(
      list,
      res.groups.length
        ? res.groups.flatMap((g) => {
            const shown = g.tasks.slice(0, Math.max(left, 0));
            left -= shown.length;
            if (!shown.length) return [];
            return h('section', { className: 'tk-group open', dataset: { group: g.id } }, g.label ? h('div', { className: 'tk-head' }, ...groupHead(g.label, g.tasks.length)) : null, ...shown.map((t) => row(t, today, spec.group !== 'note')));
          })
        : [h('div', { className: 'tk-empty' }, L(loaded ? 'Eşleşen görev yok.' : 'Yükleniyor…'))],
    );
    if (res.shown > limit) list.append(h('button', { className: 'tk-more', type: 'button', onclick: () => ((limit += PAGE * 5), draw()) }, L`${res.shown - limit} görev daha göster`));
  };
  draw();
  blocks.add({ el, seen: el.isConnected, draw });
  return loaded ? Promise.resolve() : queue.then(draw);
}

/** Canlı önizleme: `görevler` dili için kod bloğu çizicisi (LiveHost.codeBlock). */
export const tasksBlock = (from: string) => (el: HTMLElement, source: string) => renderBlock(el, source, from);

/** Okuma görünümü ve dışa aktarma: işlenmiş Markdown içindeki yer tutucuları doldurur. */
export const fillTasks = (root: HTMLElement, from: string): Promise<unknown> =>
  Promise.all(
    [...root.querySelectorAll<HTMLElement>('.tasklist[data-gorevler]:not([data-done])')].map((el) => {
      el.dataset.done = '1';
      return renderBlock(el, el.dataset.gorevler ?? '', from);
    }),
  );

// ---------- Hatırlatmalar ----------

/** Uygulama içi hatırlatma kartı: kapatılana kadar durur. */
function reminderCard(title: string, body: string, open: () => unknown, done?: () => unknown) {
  const act = (label: string, run: (() => unknown) | null) => h('button', { type: 'button', onclick: () => (card.remove(), void run?.()) }, label);
  const card: HTMLElement = h(
    'div',
    { className: 'toast reminder' },
    h('div', { className: 'reminder-title' }, '⏰ ' + title),
    h('div', { className: 'reminder-body' }, body),
    h('div', { className: 'reminder-actions' }, act(L('Aç'), open), done ? act(L('Tamamla'), done) : null, act(L('Kapat'), null)),
  );
  card.setAttribute('role', 'alert');
  document.getElementById('toasts')!.append(card);
}

let lastDay = todayStr();

/** Zamanı gelen hatırlatmaları bildirir. Son denetim anı kasa başına saklanır; aynı hatırlatma yinelenmez. */
function checkReminders(now = Date.now()) {
  const root = host.vaultRoot();
  if (host.popout || !root || !loaded) return;
  const key = 'reminders:' + root;
  const last = Number(localStorage.getItem(key)) || now;
  localStorage.setItem(key, String(now)); // Bildirmeden önce yazılır; bildirim sırasında kapanırsa da yinelenmesin.
  if (!prefs().reminders) return;
  const due = dueReminders(allTasks(), last, now) as Task[];
  if (!due.length) return;
  // Mobil arka uçta masaüstü bildirimi yoktur; kart yine gösterilir.
  const notify = (title: string, body: string, t: Task) => {
    if ('notifyTask' in window.api) void window.api.notifyTask({ title, body, path: t.path, line: t.line, raw: t.raw }).catch(() => {});
  };
  const where = (t: Task) => `${noteName(t.path)} · ${t.reminder!.slice(11)}`;
  if (due.length > 3) {
    const body = due.slice(0, 4).map((t) => plainTaskText(t.text)).join(', ') + (due.length > 4 ? '…' : '');
    notify(L`${due.length} hatırlatma`, body, due[0]);
    return reminderCard(L`${due.length} hatırlatma`, body, () => host.show());
  }
  for (const t of due) {
    notify(plainTaskText(t.text), where(t), t);
    reminderCard(plainTaskText(t.text), where(t), () => openTask(t), () => toggle(t));
  }
}

function tick() {
  const day = todayStr();
  if (day !== lastDay) {
    lastDay = day;
    changed(); // "Bugün" ve "gecikmiş" grupları yeni güne göre.
    host.dayChanged();
  }
  checkReminders();
}

// ---------- Kurulum ----------

export function initTasks(pane: HTMLElement, tasksHost: TasksHost) {
  host = tasksHost;
  const view = createPane(pane);
  window.api.onVaultChanged((paths) => void fetchTasks(paths.includes('') ? null : paths));
  window.api.onOpenTask((t) => void openTask(t));
  setInterval(tick, 15000);
  return {
    /** Kasa açıldı ya da değişti. */
    vaultOpened() {
      generation++;
      store.clear();
      loaded = false;
      changed();
      document.querySelectorAll('.toast.reminder').forEach((el) => el.remove());
      return fetchTasks(null);
    },
    /** Panel öne geldi. */
    shown: view.shown,
    /** Ayarlar değişti (şablon klasörü listeyi etkiler). */
    prefsChanged: () => changed(),
    /** Panelde ya da blokta bekleyen yazmalar bitsin (kasa değişmeden önce). */
    settled: () => edits,
  };
}
