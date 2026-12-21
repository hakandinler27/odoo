// Tablo görünümü: ```tablo kod bloğunu notların canlı bir tablosu / listesi / kartları olarak çizer.
// Tanım ayrıştırma, filtre, sıralama ve frontmatter güncelleme mantığı shared/table-view.js içindedir;
// burada yalnız çizim, görünüm durumu (sıralama, hızlı filtre) ve hücre düzenleme bulunur.
import {
  cellValue,
  columnType,
  displayText,
  formatDate,
  parseDate,
  parseSpec,
  propKey,
  resolveColumn,
  runTable,
  SPEC_KEYS,
  STARTER,
  valueType,
} from '../shared/table-view.js';
import './styles/tableview.css';
import type { PropValue, TableRow } from './types';
import { h } from './ui';

export interface TableHost {
  /** Notu açar (dosya sütunundaki bağlantı). */
  open(path: string, newTab: boolean): void;
  /** Özellik değerindeki `[[bağlantı]]`yı açar. */
  openLink(target: string, from: string, newTab: boolean): void;
  /** Hücre yazılmadan önce editördeki kaydedilmemiş değişiklikleri diske yazar. */
  save(): Promise<unknown>;
  notice(text: string, kind?: 'error'): void;
}

type Column = ReturnType<typeof resolveColumn>;
type View = 'tablo' | 'liste' | 'kart';
type ColType = ReturnType<typeof columnType>;
type Scalar = string | number | boolean;

/** Görünüm durumu yalnız bellekte tutulur; blok yeniden çizilince (kasa değişikliği) kaybolmasın diye blok başına saklanır. */
interface ViewState {
  sort: { key: string; desc: boolean } | null;
  quick: string;
  view: View | null;
  /** Hızlı filtre kutusu odaktaydı (yeniden çizimde odak geri verilir). */
  typing: boolean;
  /** Açık hücre düzenleyicisi ve yazılmakta olan metin. */
  editing: { path: string; col: string; draft: string } | null;
}

export const TABLE_STARTER: string = STARTER;
const VIEW_LABELS: [View, string][] = [['tablo', 'Tablo'], ['liste', 'Liste'], ['kart', 'Kart']];
const WIKI_RE = /^\[\[([^\[\]]+)\]\]$/;
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 6 });

let host: TableHost = { open() {}, openLink() {}, save: () => Promise.resolve(), notice() {} };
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
    showKeys && h('div', { className: 'tv-error-help' }, 'Geçerli anahtarlar:'),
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
    el.replaceChildren(errorBox('Tablo tanımı okunamadı', errors, true), sourceButton());
    return Promise.resolve();
  }

  const stateKey = from + '\n' + source;
  if (!states.has(stateKey)) {
    if (states.size > 200) states.clear();
    states.set(stateKey, { sort: null, quick: '', view: null, typing: false, editing: null });
  }
  const state = states.get(stateKey)!;
  const columns: Column[] = spec.columns;
  const counts = [...columns, ...spec.sort.map((s: { col: Column }) => s.col), spec.group].some((c) => c?.id === 'links' || c?.id === 'backlinks') ||
    /ba[gğ]lant[ıi]lar|links/i.test(spec.filterText);
  let rows: TableRow[] = [];
  let types = new Map<Column, ColType>();

  // ----- Araç çubuğu (bir kez kurulur; yalnız gövde yeniden çizilir, böylece filtre kutusu odağını korur) -----
  const filter = h('input', { className: 'tv-filter', type: 'search', placeholder: 'Filtrele…', spellcheck: false, value: state.quick });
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
      h('button', { className: 'tv-view-btn', type: 'button', dataset: { view: id }, onclick: () => ((state.view = id), draw()) }, label),
    ),
  );
  const body = h('div', { className: 'tv-body' });
  el.replaceChildren(h('div', { className: 'tv-toolbar' }, filter, count, views, sourceButton()), body);

  function sourceButton() {
    return h('button', { className: 'tv-source', type: 'button', title: 'Kaynağı düzenle' }, '✎');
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
      return h('span', { className: 'tv-date', title: new Date(value).toLocaleString('tr-TR') }, formatDate(value, false));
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
      node.title = 'Düzenlemek için çift tıkla';
      node.addEventListener('dblclick', () => edit(node, row, col));
    }
    return node;
  }

  // ----- Hücre düzenleme -----
  async function commit(row: TableRow, col: Column, value: PropValue) {
    const key = propKey(row, col.key) ?? col.key;
    const old = row.props[key];
    if (JSON.stringify(old ?? null) === JSON.stringify(value)) return;
    // İyimser güncelleme: yazma sürerken tablo yeni değeri gösterir.
    if (value == null) delete row.props[key];
    else row.props[key] = value;
    draw();
    try {
      await host.save();
      await window.api.setProperty(row.path, key, value);
    } catch (err) {
      if (old === undefined) delete row.props[key];
      else row.props[key] = old;
      draw();
      host.notice(`“${col.label}” yazılamadı: ${message(err)}`, 'error');
    }
    dataVersion++;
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
    if (type === 'list') input.placeholder = 'virgülle ayır';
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

  // ----- Görünümler -----
  const groupHead = (g: { key: unknown; label: string; rows: TableRow[] }) => [
    h('span', { className: 'tv-group-label' }, g.key == null ? 'Değer yok' : g.label),
    h('span', { className: 'tv-group-count' }, String(g.rows.length)),
  ];

  function tableView(groups: { key: unknown; label: string; rows: TableRow[] }[]) {
    const first = (spec.sort as { col: Column; desc: boolean }[])[0];
    const active = state.sort ?? (first ? { key: first.col.key, desc: first.desc } : null);
    const head = h(
      'tr',
      {},
      ...columns.map((col) => {
        const th = h('th', { className: 'tv-th' + (types.get(col) === 'number' ? ' tv-num' : ''), title: 'Sıralamak için tıkla' }, col.label);
        th.dataset.col = col.key;
        if (active && resolveColumn(active.key).id === col.id && (col.id !== 'prop' || active.key === col.key)) {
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
          h('div', { className: 'tv-card-title' }, fileLink(row)),
          ...rest().map((col) => h('div', { className: 'tv-field' }, h('span', { className: 'tv-label' }, col.label), cell('div', row, col))),
        ),
      ),
    );

  function draw() {
    const view = state.view ?? (spec.view as View);
    const sort = state.sort ? [{ col: resolveColumn(state.sort.key), desc: state.sort.desc }] : null;
    const res = runTable(spec, rows, { sort, quick: state.quick });
    const groups = res.groups as { key: unknown; label: string; rows: TableRow[] }[];
    types = new Map(columns.map((c) => [c, columnType(rows, c)]));
    el.dataset.view = view;
    for (const b of views.children) b.classList.toggle('active', (b as HTMLElement).dataset.view === view);
    count.textContent = res.shown === res.total ? `${res.shown} not` : `${res.shown} / ${res.total} not`;
    count.title = spec.limit && res.matched > res.shown ? `limit: ${spec.limit}` : '';
    if (!res.shown) body.replaceChildren(h('div', { className: 'tv-empty' }, state.quick && res.total ? 'Filtreye uyan satır yok.' : 'Eşleşen not yok.'));
    else body.replaceChildren(view === 'tablo' ? tableView(groups) : grouped(groups, view === 'liste' ? listView : cardView));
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
    }
  }

  const hit = fetchRows(spec.source, counts);
  if (hit.rows) {
    rows = hit.rows;
    draw();
  } else body.replaceChildren(h('div', { className: 'tv-empty tv-loading' }, 'Yükleniyor…'));
  if (state.typing) {
    focusSoon(filter, false);
  }
  return hit.pending.then(
    (next) => {
      if (next === rows) return;
      rows = next;
      draw();
    },
    (err) => void body.replaceChildren(errorBox('Tablo verisi alınamadı', [message(err)], false)),
  );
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
