// Tablo görünümü: ```tablo kod bloğunu notların canlı bir tablosu / listesi / kartları olarak çizer.
// Tanım ayrıştırma, filtre, sıralama ve frontmatter güncelleme mantığı shared/table-view.js içindedir;
// burada yalnız çizim, görünüm durumu (sıralama, hızlı filtre) ve hücre düzenleme bulunur.
// Pano, takvim ve zaman görünümleri: src/table-board.ts, table-calendar.ts, table-timeline.ts (ViewContext ile).
import { L, lang, locale } from '../shared/i18n.js';
import { coverTarget, emptyLabel, newNoteContent, newNoteDir, propNames, readDay, setSpecKeys, VIEW_STARTERS, viewColumns } from '../shared/table-layouts.js';
import {
  cellValue,
  columnType,
  displayText,
  formatDate,
  keyName,
  parseDate,
  parseSpec,
  propKey,
  resolveColumn,
  runTable,
  SPEC_KEYS,
  specLang,
  specWords,
  summarize,
  summaryLabels,
  tableStarter,
  valueType,
} from '../shared/table-view.js';
import { tableHtml } from './site/table';
import './styles/tableview.css';
import './styles/table-views.css';
import { boardView } from './table-board';
import { calendarView } from './table-calendar';
import { timelineView } from './table-timeline';
import type { PropValue, TableRow } from './types';
import { h } from './ui';

export interface TableHost {
  /** Notu açar (dosya sütunundaki bağlantı). */
  open(path: string, newTab: boolean): void;
  /** Özellik değerindeki `[[bağlantı]]`yı açar. */
  openLink(target: string, from: string, newTab: boolean): void;
  /** Notun özelliklerini yazar; not açıksa (kaydedilmemiş olsa da) editöründen geçer, yoksa dosyaya yazılır. */
  setProps(path: string, changes: { key: string; value: PropValue }[]): Promise<void>;
  /** Bloğun kaynağını, bulunduğu notun editöründe değiştirir. false: blok salt okunur bir yerde (gömme, önizleme kartı, canvas). */
  setSource(el: HTMLElement, from: string, source: string, next: string): boolean;
  /** `el` kaynağı değiştirilebilen bir blok mu? */
  canSetSource(el: HTMLElement, from: string): boolean;
  /** Not adı sorup `dir` içinde oluşturur; vazgeçilirse null. */
  createNote(dir: string, content: string, title: string): Promise<string | null>;
  /** Kapak görselinin adresi; bulunamazsa null. */
  imageUrl(target: string, from: string): string | null;
  notice(text: string, kind?: 'error'): void;
}

export type Column = ReturnType<typeof resolveColumn>;
export type Change = { col: Column; value: PropValue };
type View = 'tablo' | 'liste' | 'kart' | 'pano' | 'takvim' | 'zaman';
type ColType = ReturnType<typeof columnType>;
type SpecKeys = Parameters<typeof specWords>[1];
type Scalar = string | number | boolean;

/** Görünüm durumu yalnız bellekte tutulur; blok yeniden çizilince (kasa değişikliği) kaybolmasın diye blok başına saklanır. */
export interface ViewState {
  sort: { key: string; desc: boolean } | null;
  quick: string;
  view: View | null;
  /** Hızlı filtre kutusu odaktaydı (yeniden çizimde odak geri verilir). */
  typing: boolean;
  /** Açık hücre düzenleyicisi ve yazılmakta olan metin. */
  editing: { path: string; col: string; draft: string } | null;
  /** Yeniden çizimden sonra odağın verileceği öğe (data-focus). */
  focus: string | null;
  // Takvim: gösterilen ay, klavyeyle seçilen gün, açılmış haftalar.
  month: { y: number; m: number } | null;
  day: number | null;
  weeks: Set<number>;
  /** Tarihsiz notlar kutusu açık mı. */
  tray: boolean;
  // Zaman: geçici ölçek, çizilen aralığın ortası, soldaki gün, (ölçek değişince) ortada kalacak gün.
  zoom: string | null;
  center: number | null;
  left: number | null;
  mid: number | null;
  /** Kaydırma konumları (data-keep). */
  scroll: Map<string, [number, number]>;
}

/** Pano, takvim ve zaman görünümlerinin blokla konuştuğu arayüz. */
export interface ViewContext {
  spec: any;
  /** Bloğun yazıldığı dil: kaynağa yazılan sözcükler bu dilde olur. */
  lang: 'tr' | 'en';
  columns: Column[];
  /** Tanımdaki kaynağın bütün satırları (filtresiz). */
  rows: TableRow[];
  state: ViewState;
  /** Blok kaynağı değiştirilebiliyor mu. */
  persistent: boolean;
  editable(row: TableRow, col: Column): boolean;
  fileLink(row: TableRow): HTMLElement;
  cell(tag: 'td' | 'span' | 'div', row: TableRow, col: Column): HTMLElement;
  cover(row: TableRow): HTMLElement | null;
  open(row: TableRow, newTab: boolean): void;
  write(row: TableRow, changes: Change[]): Promise<void>;
  /** Verilen değerlerle yeni not oluşturur (adını sorar). */
  create(values: Change[], title: string): Promise<void>;
  /** Blok kaynağındaki anahtarları (iç adlarıyla) bloğun dilinde değiştirir; olmuyorsa false. */
  save(keys: SpecKeys): boolean;
  redraw(): void;
  focus(id: string): void;
  /** Öğe bu bloğun (belki o sırada yeniden çizilmiş) görünümünde mi? */
  owns(el: Element): boolean;
}

/** Komut paletindeki “Tablo görünümü ekle” seçenekleri. */
export const TABLE_STARTERS: { view: string; label: string; detail: string; text: string }[] = [{ view: 'tablo', label: L('Tablo'), detail: L('satır ve sütunlar'), text: tableStarter() }, ...VIEW_STARTERS];
const VIEW_LABELS: [View, string][] = [
  ['tablo', L('Tablo')], ['liste', L('Liste')], ['kart', L('Kart@@görünüm')], ['pano', L('Pano@@görünüm')], ['takvim', L('Takvim')], ['zaman', L('Zaman@@görünüm')],
];
const WIKI_RE = /^\[\[([^\[\]]+)\]\]$/;
const number = new Intl.NumberFormat(locale(), { maximumFractionDigits: 6 });

let host: TableHost = {
  open() {},
  openLink() {},
  setProps: () => Promise.resolve(),
  setSource: () => false,
  canSetSource: () => false,
  createNote: () => Promise.resolve(null),
  imageUrl: () => null,
  notice() {},
};
/** Yazmalar sırayla yapılır: art arda taşımalar aynı dosyada birbirini ezmesin. */
let writing: Promise<unknown> = Promise.resolve();
const roots = new WeakMap<Element, string>();
/** Kasa her değiştiğinde artar; eski sürümle alınmış satırlar yeniden istenir. */
let dataVersion = 0;
const states = new Map<string, ViewState>();
const cache = new Map<string, { version: number; rows: TableRow[] | null; pending: Promise<TableRow[]> }>();

export function initTableView(next: TableHost) {
  host = next;
  window.api.onVaultChanged(() => void dataVersion++);
}

const message = (err: unknown) =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Sorgunun satırları; aynı kasa sürümünde aynı sorgu bir kez istenir. */
function fetchRows(query: string, counts: boolean) {
  const key = (counts ? '1' : '0') + query;
  let hit = cache.get(key);
  if (!hit || hit.version !== dataVersion) {
    if (cache.size > 60) cache.clear();
    const entry = { version: dataVersion, rows: hit?.rows ?? null, pending: window.api.tableRows(query, counts) };
    entry.pending.then(
      (rows) => (entry.rows = rows),
      () => cache.get(key) === entry && cache.delete(key),
    );
    cache.set(key, (hit = entry));
  }
  return hit;
}

function errorBox(title: string, errors: string[], showKeys: boolean) {
  return h(
    'div',
    { className: 'tv-error' },
    h('div', { className: 'tv-error-title' }, title),
    h('ul', { className: 'tv-error-list' }, ...errors.map((e) => h('li', {}, e))),
    showKeys && h('div', { className: 'tv-error-help' }, L('Geçerli anahtarlar:')),
    showKeys &&
      h('ul', { className: 'tv-error-keys' }, ...SPEC_KEYS.map((k: { key: string; hint: string }) => h('li', {}, h('code', {}, k.key + ':'), ' ' + k.hint))),
  );
}

/** Metin değeri; `[[Not]]` biçimindeyse tıklanabilir bağlantı. */
function textNode(value: Scalar): Node | string {
  const text = String(value);
  const wiki = WIKI_RE.exec(text);
  if (!wiki) return text;
  const [target, alias] = wiki[1].split('|');
  return h('a', { className: 'wikilink tv-link', dataset: { target: target.trim() } }, (alias ?? target).trim());
}

/**
 * ```tablo bloğunu `el` içine çizer. Veri gelince (ve kasa değiştikçe yeniden çağrıldığında) güncellenir.
 * @param from bloğun bulunduğu not (bağlantıları çözmek ve görünüm durumunu saklamak için)
 */
export function renderTable(el: HTMLElement, source: string, from: string): Promise<void> {
  el.classList.add('tableview');
  // Tıklamalar dış işleyicilere (canlı önizlemede "kaynağı aç", okuma görünümünde görev kutusu/bağlantı) gitmesin.
  // Yalnız "kaynağı düzenle" düğmesi bilerek dışarı bırakılır: canlı önizlemede bloğu ham haline döndürür.
  const inside = (e: Event) => !(e.target as HTMLElement).closest?.('.tv-source');
  el.addEventListener('mousedown', (e) => {
    if (!inside(e)) return;
    e.stopPropagation();
    if (e.button === 1) e.preventDefault(); // Orta tuş: otomatik kaydırma yerine yeni sekme.
    // Canlı önizlemede tıklama odağı editöre taşımasın: imleç blok aralığındaysa (ör. blok notun en başında)
    // editör odaklanınca bileşen ham kaynağa dönerdi. Giriş alanları odağı kendileri alır.
    else if (el.closest('.cm-content') && !(e.target as HTMLElement).closest('input, button')) e.preventDefault();
  });
  const follow = (e: MouseEvent) => {
    if (!inside(e)) return;
    e.stopPropagation();
    // Özellik değerindeki `[[bağlantı]]`: satırın notuna göre çözülür.
    const link = (e.target as HTMLElement).closest<HTMLElement>('a.tv-link');
    if (!link || e.button > 1) return;
    e.preventDefault();
    host.openLink(link.dataset.target ?? '', link.closest<HTMLElement>('.tv-row')?.dataset.note ?? from, e.ctrlKey || e.metaKey || e.button === 1);
  };
  el.addEventListener('click', follow);
  el.addEventListener('auxclick', follow);
  el.addEventListener('dblclick', (e) => e.stopPropagation());

  const { spec, errors } = parseSpec(source);
  if (errors.length) {
    el.dataset.view = 'hata';
    el.replaceChildren(errorBox(L('Tablo tanımı okunamadı'), errors, true), sourceButton());
    return Promise.resolve();
  }

  const stateKey = from + '\n' + source;
  if (!states.has(stateKey)) {
    if (states.size > 200) states.clear();
    states.set(stateKey, {
      sort: null, quick: '', view: null, typing: false, editing: null, focus: null, month: null, day: null,
      weeks: new Set(), tray: false, zoom: null, center: null, left: null, mid: null, scroll: new Map(),
    });
  }
  roots.set(el, stateKey);
  const state = states.get(stateKey)!;
  const columns: Column[] = spec.columns;
  const counts = [...columns, ...spec.sort.map((s: { col: Column }) => s.col), spec.group].some((c) => c?.id === 'links' || c?.id === 'backlinks') ||
    /ba[gğ]lant[ıi]lar|links/i.test(spec.filterText);
  let rows: TableRow[] = [];
  let types = new Map<Column, ColType>();

  // Kâğıtta etkileşim yoktur: yeni görünümler sitedekiyle aynı durağan biçimde çizilir.
  const print = !!el.closest('#print-root');
  if (print && ['pano', 'takvim', 'zaman'].includes(spec.view)) return printView(el, source, counts);

  // ----- Araç çubuğu (bir kez kurulur; yalnız gövde yeniden çizilir, böylece filtre kutusu odağını korur) -----
  const filter = h('input', { className: 'tv-filter', type: 'search', placeholder: L('Filtrele…'), spellcheck: false, value: state.quick });
  filter.addEventListener('input', () => {
    state.quick = filter.value;
    draw();
  });
  filter.addEventListener('focus', () => (state.typing = true));
  // Öğe yeniden çizim yüzünden kaldırıldıysa odak "kaybedilmiş" sayılmaz.
  filter.addEventListener('blur', () => setTimeout(() => filter.isConnected && (state.typing = false), 0));
  filter.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !filter.value) return;
    e.stopPropagation();
    filter.value = state.quick = '';
    draw();
  });
  const count = h('span', { className: 'tv-count' });
  const views = h(
    'div',
    { className: 'tv-views' },
    ...VIEW_LABELS.map(([id, label]) =>
      // i18n-ignore
      h('button', { className: 'tv-view-btn', type: 'button', dataset: { view: id, focus: 'görünüm:' + id }, onclick: () => setView(id) }, label),
    ),
  );
  const body = h('div', { className: 'tv-body' });
  el.replaceChildren(h('div', { className: 'tv-toolbar' }, filter, count, views, sourceButton()), body);

  // Odak: yeniden çizimde (kasa değişikliği, yazma) aynı öğeye geri verilir.
  el.addEventListener('focusin', (e) => (state.focus = (e.target as HTMLElement).closest<HTMLElement>('[data-focus]')?.dataset.focus ?? null));
  el.addEventListener('focusout', (e) => {
    const id = (e.target as HTMLElement).dataset?.focus;
    setTimeout(() => el.isConnected && (e.target as HTMLElement).isConnected && !el.contains(document.activeElement) && state.focus === id && (state.focus = null), 0);
  });
  // Yatay kaydırma konumu da korunur.
  body.addEventListener('scroll', (e) => {
    const box = e.target as HTMLElement;
    if (box.isConnected && box.dataset?.keep) state.scroll.set(box.dataset.keep, [box.scrollLeft, box.scrollTop]);
  }, true);

  /** Tanımdaki satırları değiştirir; görünüm durumu yeni kaynağa taşınır. */
  function save(keys: SpecKeys): boolean {
    const next = setSpecKeys(source, specWords(source, keys));
    if (next === source) return true;
    // Editör bloğu hemen yeniden çizebilir: durum önce taşınır.
    states.set(from + '\n' + next, { ...state, view: null, editing: null, zoom: null });
    return host.setSource(el, from, source, next);
  }
  /** Görünüm seçimi blok kaynağına yazılır; salt okunur yerlerde yalnız o anki çizimi değiştirir. */
  function setView(id: View) {
    if (id === (state.view ?? spec.view)) return;
    const keys: SpecKeys = { view: id };
    // Kendiliğinden seçilen özellikler de yazılır ki notlar değişince görünüm başka özelliğe kaymasın.
    const cols = viewColumns(spec, id, rows);
    if (id === 'pano' && !spec.group && cols.group) keys.group = cols.group.key;
    if ((id === 'takvim' || id === 'zaman') && !spec.date && cols.date) {
      keys.date = cols.date.key;
      if (!spec.end && cols.end) keys.end = cols.end.key;
    }
    if (save(keys)) return;
    state.view = id;
    draw();
  }

  function sourceButton() {
    return h('button', { className: 'tv-source', type: 'button', title: L('Kaynağı düzenle') }, '✎');
  }

  // ----- Hücreler -----
  const editable = (row: TableRow, col: Column) => col.id === 'prop' && !row.readonly.includes(propKey(row, col.key) ?? col.key);

  function open(e: MouseEvent, go: (newTab: boolean) => void) {
    if (e.button > 1) return;
    e.preventDefault();
    e.stopPropagation();
    go(e.ctrlKey || e.metaKey || e.button === 1);
  }

  function fileLink(row: TableRow) {
    const a = h('a', { className: 'wikilink tv-file', title: row.path, dataset: { target: row.path.replace(/\.md$/i, ''), note: row.path } }, row.name);
    a.addEventListener('click', (e) => open(e, (newTab) => host.open(row.path, newTab)));
    a.addEventListener('auxclick', (e) => open(e, (newTab) => host.open(row.path, newTab)));
    return a;
  }

  function content(row: TableRow, col: Column, type: ColType): Node | string {
    if (col.id === 'file') return fileLink(row);
    const value = cellValue(row, col) as PropValue;
    const kind = valueType(value);
    if (type === 'checkbox' || kind === 'checkbox') {
      const box = h('input', { type: 'checkbox', className: 'tv-check', checked: value === true, disabled: !editable(row, col) });
      box.indeterminate = typeof value !== 'boolean';
      box.addEventListener('change', () => void commit(row, col, box.checked));
      return box;
    }
    if (kind === 'empty' || (Array.isArray(value) && !value.length)) return '';
    if (Array.isArray(value)) return h('span', { className: 'tv-chips' }, ...value.map((v) => h('span', { className: 'tv-chip' }, textNode(v))));
    if (type === 'datetime' && typeof value === 'number') {
      return h('span', { className: 'tv-date', title: new Date(value).toLocaleString(locale()) }, formatDate(value, false));
    }
    if (kind === 'date') return h('span', { className: 'tv-date', title: String(value) }, formatDate(value));
    if (typeof value === 'number') return number.format(value);
    return textNode(value as Scalar);
  }

  /** Bir değer hücresi (tablo: td, liste: span, kart: div); düzenleme bu öğe üzerinden yapılır. */
  function cell(tag: 'td' | 'span' | 'div', row: TableRow, col: Column): HTMLElement {
    const type = types.get(col)!;
    const can = editable(row, col);
    const node: HTMLElement = h(tag as 'div', { className: 'tv-cell' + (can ? ' editable' : '') + (type === 'number' ? ' tv-num' : '') }, content(row, col, type));
    node.dataset.col = col.key;
    node.dataset.type = type;
    if (can && type !== 'checkbox' && typeof cellValue(row, col) !== 'boolean') {
      node.title = L('Düzenlemek için çift tıkla');
      node.addEventListener('dblclick', () => edit(node, row, col));
    }
    return node;
  }

  // ----- Hücre düzenleme -----
  const commit = (row: TableRow, col: Column, value: PropValue) => write(row, [{ col, value }]);

  async function write(row: TableRow, changes: Change[]) {
    const old = { ...row.props };
    const list = changes
      .map(({ col, value }) => ({ col, key: propKey(row, col.key) ?? col.key, value }))
      .filter((c) => JSON.stringify(old[c.key] ?? null) !== JSON.stringify(c.value));
    if (!list.length) return draw();
    // İyimser güncelleme: yazma sürerken görünüm yeni değeri gösterir.
    for (const { key, value } of list) {
      if (value == null) delete row.props[key];
      else row.props[key] = value;
    }
    draw();
    try {
      await (writing = writing.catch(() => {}).then(() => host.setProps(row.path, list.map(({ key, value }) => ({ key, value })))));
    } catch (err) {
      row.props = old;
      draw();
      host.notice(L`“${list.map((c) => c.col.label).join(', ')}” yazılamadı: ${message(err)}`, 'error');
    }
    dataVersion++;
  }

  async function create(values: Change[], title: string) {
    try {
      const path = await host.createNote(newNoteDir(rows, from), newNoteContent(spec, values), title);
      if (!path) return;
      dataVersion++;
      const next = await fetchRows(spec.source, counts).pending;
      const visible = runTable({ ...spec, limit: 0 }, next).groups.some((g: { rows: TableRow[] }) => g.rows.some((r) => r.path === path));
      rows = next;
      draw();
      host.notice(visible ? L`Oluşturuldu: ${path.replace(/\.md$/i, '')}` : L`“${path.replace(/\.md$/i, '')}” oluşturuldu ama bu bloğun kaynak ya da filtresine uymadığı için görünmüyor.`);
    } catch (err) {
      host.notice(message(err), 'error');
    }
  }

  /** Düzenleyicideki metni sütun türüne göre değere çevirir (boş metin: özelliği siler). */
  function parseInput(text: string, type: ColType, old: PropValue): PropValue {
    const t = text.trim();
    if (!t) return null;
    const numeric = /^-?\d+(?:[.,]\d+)?$/.test(t);
    if (type === 'list') {
      const numbers = Array.isArray(old) && old.length > 0 && old.every((v) => typeof v === 'number');
      return t.split(',').map((s) => s.trim()).filter(Boolean).map((s) => (numbers && /^-?\d+(?:\.\d+)?$/.test(s) ? Number(s) : s));
    }
    if ((type === 'number' || typeof old === 'number') && numeric) return Number(t.replace(',', '.'));
    if (type === 'number' && Number.isFinite(Number(t))) return Number(t);
    return t;
  }

  function edit(node: HTMLElement, row: TableRow, col: Column, draft?: string) {
    if (node.querySelector('.tv-input')) return;
    const type = types.get(col)!;
    const key = propKey(row, col.key);
    const old = (key == null ? null : row.props[key]) as PropValue;
    const hasTime = typeof old === 'string' && !!parseDate(old)?.hasTime;
    const input = h('input', {
      className: 'tv-input',
      type: type === 'number' ? 'number' : type === 'date' && (old == null || parseDate(old)) ? (hasTime ? 'datetime-local' : 'date') : 'text',
      spellcheck: false,
    });
    if (type === 'number') input.step = 'any';
    if (type === 'list') input.placeholder = L('virgülle ayır');
    input.value = draft ?? (Array.isArray(old) ? old.join(', ') : old == null ? '' : hasTime ? String(old).replace(' ', 'T').slice(0, 16) : String(old));
    state.editing = { path: row.path, col: col.key, draft: input.value };
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      state.editing = null;
      const value = parseInput(input.value, type, old);
      if (save && JSON.stringify(value) !== JSON.stringify(old ?? null)) void commit(row, col, value);
      else draw();
    };
    input.addEventListener('input', () => state.editing && (state.editing.draft = input.value));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') (e.preventDefault(), finish(true));
      else if (e.key === 'Escape') (e.preventDefault(), finish(false));
    });
    // Blok yeniden çizildiği için kaldırılan düzenleyici kaydetmez; yeni çizim taslağı geri açar.
    input.addEventListener('blur', () => setTimeout(() => input.isConnected && finish(true), 0));
    node.classList.add('editing');
    node.replaceChildren(input);
    focusSoon(input, draft == null);
  }

  /** Canlı önizlemede bileşen belgeye sonradan eklenir; odak bir sonraki turda verilir. */
  function focusSoon(input: HTMLInputElement, select: boolean) {
    const go = () => {
      if (!input.isConnected) return;
      input.focus({ preventScroll: true });
      if (select && input.type === 'text') input.select();
    };
    if (input.isConnected) go();
    else setTimeout(go, 0);
  }

  /** Kapak görseli (`kapak:`); yüklenemezse yer kaplamaz. */
  function cover(row: TableRow): HTMLElement | null {
    const target = spec.cover && coverTarget(cellValue(row, spec.cover));
    const url = target && host.imageUrl(target, row.path);
    if (!url) return null;
    const img = h('img', { className: 'tv-cover', alt: '', draggable: false, loading: print ? 'eager' : 'lazy' });
    img.addEventListener('error', () => img.remove());
    img.src = url;
    return img;
  }

  const blockLang = specLang(source, lang());
  const ctx: ViewContext = {
    spec,
    lang: blockLang,
    columns,
    get rows() {
      return rows;
    },
    state,
    get persistent() {
      return host.canSetSource(el, from);
    },
    editable,
    fileLink,
    cell,
    cover,
    open: (row, newTab) => host.open(row.path, newTab),
    write,
    create,
    save,
    redraw: () => draw(),
    focus(id) {
      state.focus = id;
      restoreFocus();
    },
    owns: (node) => roots.get(node.closest('.tableview')!) === stateKey,
  };
  function restoreFocus() {
    const go = () => {
      const id = state.focus;
      const at = document.activeElement;
      // Odak kullanıcı tarafından başka yere taşınmışsa geri çalınmaz.
      if (!id || !el.isConnected || (at && at !== document.body && !el.contains(at))) return;
      const node = [...el.querySelectorAll<HTMLElement>('[data-focus]')].find((n) => n.dataset.focus === id);
      if (node && node !== at) node.focus({ preventScroll: false });
    };
    if (el.isConnected) go();
    else setTimeout(go, 0);
  }

  /** Görünümün gerektirdiği özellik yazılmamış ve tahmin edilemiyor: seçtirilir. */
  function setup(key: 'group' | 'date') {
    const names = propNames(rows).filter((n: string) => key === 'group' || rows.some((r) => [cellValue(r, resolveColumn(n))].flat().some((v) => readDay(v))));
    const pick = (name: string) => {
      if (name && !save({ [key]: name })) host.notice(L`Bu blok burada değiştirilemez; kaynağına “${keyName(key, blockLang)}: ${name}” satırını ekleyin.`);
    };
    const input = h('input', { className: 'tv-setup-name', placeholder: L(key === 'group' ? 'örn. durum' : 'örn. tarih'), spellcheck: false });
    input.setAttribute('aria-label', L('Özellik adı'));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') (e.preventDefault(), pick(input.value.trim()));
    });
    return h(
      'div',
      { className: 'tv-empty tv-setup' },
      h('div', {}, L(key === 'group' ? 'Pano hangi özelliğe göre sütunlara ayrılsın?' : 'Hangi özellik tarihi gösteriyor?')),
      h('div', { className: 'tv-setup-names' }, ...names.slice(0, 12).map((n: string) => h('button', { className: 'tv-chip', type: 'button', onclick: () => pick(n) }, n))),
      h('div', { className: 'tv-setup-row' }, input, h('button', { type: 'button', onclick: () => pick(input.value.trim()) }, L('Kullan'))),
    );
  }

  // ----- Görünümler -----
  const groupHead = (g: { key: unknown; label: string; rows: TableRow[] }) => [
    h('span', { className: 'tv-group-label' }, g.key == null ? emptyLabel() : g.label),
    h('span', { className: 'tv-group-count' }, String(g.rows.length)),
  ];

  /** Bloktaki sütun (İngilizce blokta `tags` gibi adlar bloğun diline göre çözülmüştür). */
  const columnOf = (key: string): Column => columns.find((c) => c.key === key) ?? (spec.sort as { col: Column }[]).find((s) => s.col.key === key)?.col ?? resolveColumn(key);

  function tableView(groups: { key: unknown; label: string; rows: TableRow[] }[]) {
    const first = (spec.sort as { col: Column; desc: boolean }[])[0];
    const active = state.sort ?? (first ? { key: first.col.key, desc: first.desc } : null);
    const head = h(
      'tr',
      {},
      ...columns.map((col) => {
        const th = h('th', { className: 'tv-th' + (types.get(col) === 'number' ? ' tv-num' : ''), title: L('Sıralamak için tıkla') }, col.label);
        th.dataset.col = col.key;
        if (active && columnOf(active.key).id === col.id && (col.id !== 'prop' || active.key === col.key)) {
          th.classList.add(active.desc ? 'sorted-desc' : 'sorted-asc');
          th.setAttribute('aria-sort', active.desc ? 'descending' : 'ascending');
        }
        // Tıklama: artan → azalan → tanımdaki sıralamaya dönüş.
        th.onclick = () => {
          const cur = state.sort?.key === col.key ? state.sort : null;
          state.sort = !cur ? { key: col.key, desc: false } : cur.desc ? null : { key: col.key, desc: true };
          draw();
        };
        return th;
      }),
    );
    const table = h('table', { className: 'tv-table' }, h('thead', {}, head));
    for (const g of groups) {
      const tbody = h('tbody', { className: 'tv-group' });
      if (spec.group) {
        tbody.dataset.group = g.label;
        tbody.append(h('tr', { className: 'tv-group-head' }, h('th', { colSpan: columns.length }, ...groupHead(g))));
      }
      for (const row of g.rows) tbody.append(h('tr', { className: 'tv-row', dataset: { note: row.path } }, ...columns.map((col) => cell('td', row, col))));
      table.append(tbody);
    }
    if (spec.summary.length) {
      // Çok değerli gruplamada aynı not birkaç grupta görünür; özete bir kez girer.
      const unique = [...new Set(groups.flatMap((g) => g.rows))];
      table.append(
        h('tfoot', {}, h('tr', { className: 'tv-summary' }, ...columns.map((col) =>
          h('td', { className: types.get(col) === 'number' ? 'tv-num' : '' }, ...spec.summary.filter((s: { col: Column }) => s.col === col).map((s: { fn: keyof ReturnType<typeof summaryLabels> }) => {
            const value = summarize(unique, col, s.fn);
            const text = value == null ? '—' : s.fn === 'count' || (typeof value === 'number' && types.get(col) !== 'datetime') ? number.format(value as number) : formatDate(value, false);
            return h('div', {}, h('span', { className: 'tv-label' }, summaryLabels()[s.fn]), ' ', h('b', {}, text));
          })),
        ))),
      );
    }
    return h('div', { className: 'tv-scroll' }, table);
  }

  function grouped(groups: { key: unknown; label: string; rows: TableRow[] }[], make: (rows: TableRow[]) => HTMLElement) {
    return h(
      'div',
      { className: 'tv-groups' },
      ...groups.map((g) => {
        const wrap = h('div', { className: 'tv-group' }, spec.group ? h('div', { className: 'tv-group-head' }, ...groupHead(g)) : null, make(g.rows));
        if (spec.group) wrap.dataset.group = g.label;
        return wrap;
      }),
    );
  }

  const rest = () => columns.filter((c) => c.id !== 'file');
  const listView = (list: TableRow[]) =>
    h(
      'ul',
      { className: 'tv-list' },
      ...list.map((row) =>
        h(
          'li',
          { className: 'tv-row', dataset: { note: row.path } },
          fileLink(row),
          h('span', { className: 'tv-fields' }, ...rest().map((col) => h('span', { className: 'tv-field', title: col.label }, cell('span', row, col)))),
        ),
      ),
    );
  const cardView = (list: TableRow[]) =>
    h(
      'div',
      { className: 'tv-cards' },
      ...list.map((row) =>
        h(
          'div',
          { className: 'tv-card tv-row', dataset: { note: row.path } },
          cover(row),
          h('div', { className: 'tv-card-title' }, fileLink(row)),
          ...rest().map((col) => h('div', { className: 'tv-field' }, h('span', { className: 'tv-label' }, col.label), cell('div', row, col))),
        ),
      ),
    );

  function draw() {
    const view = state.view ?? (spec.view as View);
    const sort = state.sort ? [{ col: columnOf(state.sort.key), desc: state.sort.desc }] : null;
    const cols = viewColumns(spec, view, rows) as { group: Column | null; date: Column | null; end: Column | null };
    // Panoda sütunlara boardView ayırır; limit ve sıralama bütün kartlara uygulanır.
    const res = runTable(view === 'pano' ? { ...spec, group: null } : spec, rows, { sort, quick: state.quick });
    const groups = res.groups as { key: unknown; label: string; rows: TableRow[] }[];
    types = new Map(columns.map((c) => [c, columnType(rows, c)]));
    el.dataset.view = view;
    for (const b of views.children) {
      const on = (b as HTMLElement).dataset.view === view;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    count.textContent = res.shown === res.total ? L`${res.shown} not` : L`${res.shown} / ${res.total} not`;
    count.title = spec.limit && res.matched > res.shown ? L`limit: ${spec.limit}` : '';
    if (view === 'pano') body.replaceChildren(cols.group ? boardView(ctx, cols.group, groups[0].rows) : setup('group'));
    else if (view === 'takvim' || view === 'zaman') {
      if (!cols.date) body.replaceChildren(setup('date'));
      else if (view === 'zaman') body.replaceChildren(timelineView(ctx, cols.date, cols.end, groups, !!(sort || spec.sort.length)));
      else body.replaceChildren(calendarView(ctx, cols.date, cols.end, [...new Set(groups.flatMap((g) => g.rows))]));
    } else if (!res.shown) body.replaceChildren(h('div', { className: 'tv-empty' }, L(state.quick && res.total ? 'Filtreye uyan satır yok.' : 'Eşleşen not yok.')));
    else body.replaceChildren(view === 'tablo' ? tableView(groups) : grouped(groups, view === 'liste' ? listView : cardView));
    for (const box of body.querySelectorAll<HTMLElement>('[data-keep]')) {
      const at = state.scroll.get(box.dataset.keep!);
      if (at) keepScroll(box, at);
    }
    // Yeniden çizimden önce açık olan düzenleyiciyi taslağıyla geri aç.
    const ed = state.editing;
    if (ed) {
      const node = [...body.querySelectorAll<HTMLElement>('.tv-row')]
        .find((r) => r.dataset.note === ed.path)
        ?.querySelector<HTMLElement>(`.tv-cell.editable[data-col="${CSS.escape(ed.col)}"]`);
      const row = rows.find((r) => r.path === ed.path);
      const col = columns.find((c) => c.key === ed.col);
      if (node && row && col) edit(node, row, col, ed.draft);
      else state.editing = null;
    } else if (state.focus) restoreFocus();
  }

  const hit = fetchRows(spec.source, counts);
  if (hit.rows) {
    rows = hit.rows;
    draw();
  } else body.replaceChildren(h('div', { className: 'tv-empty tv-loading' }, L('Yükleniyor…')));
  if (state.typing) {
    focusSoon(filter, false);
  }
  return hit.pending.then(
    (next) => {
      if (next === rows) return;
      rows = next;
      draw();
    },
    (err) => void body.replaceChildren(errorBox(L('Tablo verisi alınamadı'), [message(err)], false)),
  );
}

/** Kaydırma konumu, öğe belgeye eklenip yerleşince uygulanır. */
function keepScroll(box: HTMLElement, [left, top]: [number, number]) {
  const seen = new ResizeObserver(() => {
    if (!box.clientWidth) return;
    seen.disconnect();
    box.scrollLeft = left;
    box.scrollTop = top;
  });
  seen.observe(box);
}

/** PDF / yazdırma: pano, takvim ve zaman görünümünün durağan çizimi (web sitesiyle ortak). */
async function printView(el: HTMLElement, source: string, counts: boolean) {
  const esc = (s: string) => h('i', {}, s).innerHTML.replace(/"/g, '&quot;');
  try {
    el.innerHTML = await tableHtml(source, {
      rows: (query) => fetchRows(query, counts).pending,
      noteLink: (_path, text, cls) => `<a class="wikilink ${cls}">${esc(text)}</a>`,
      wikiLink: (inner) => `<a class="wikilink">${esc((inner.split('|')[1] ?? inner).trim())}</a>`,
      image: (target, path) => host.imageUrl(target, path),
    });
  } catch (err) {
    el.replaceChildren(errorBox(L('Tablo verisi alınamadı'), [message(err)], false));
  }
}

/** Canlı önizleme: `tablo` dili için kod bloğu çizicisi (LiveHost.codeBlock). */
export const tableBlock = (from: string) => (el: HTMLElement, source: string) => renderTable(el, source, from);

/** Okuma görünümü: işlenmiş Markdown içindeki tablo yer tutucularını doldurur. */
export function fillTables(root: HTMLElement, from: string): Promise<unknown> {
  return Promise.all(
    [...root.querySelectorAll<HTMLElement>('.tableview[data-tablo]:not([data-done])')].map((el) => {
      el.dataset.done = '1';
      return renderTable(el, el.dataset.tablo ?? '', from);
    }),
  );
}
