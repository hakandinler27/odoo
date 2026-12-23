// Özellikler (frontmatter) paneli: canlı önizlemede notun başındaki YAML bloğunun yerine
// düzenlenebilir satırlar gösterir; okuma görünümü için aynı satırların salt okunur HTML'ini üretir.
// Her düzenleme belgedeki bloğu normal bir CodeMirror işlemiyle yeniden yazar (geri alınabilir).
import { redo, undo } from '@codemirror/commands';
import { Annotation, EditorSelection, EditorState, type Extension, StateEffect, StateField, type Text, Transaction } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import {
  cleanKey,
  convertProp,
  emptyValue,
  frontmatterBlock,
  frontmatterChange,
  isListKey,
  isTagKey,
  parseProps,
  PROP_TYPES,
  serializeProps,
} from '../shared/props.js';
import { L, locale } from './i18n';
import type { LiveHost } from './live';
import { contextMenu, h } from './ui';
import './styles/props.css';

type PropType = 'text' | 'list' | 'number' | 'checkbox' | 'date' | 'datetime' | 'raw';
interface Entry {
  key: string | null;
  type: PropType;
  value: any;
  raw: string | null;
  flow?: boolean;
  indent?: string;
}

const TYPE_LABEL: Record<PropType, string> = {
  text: L('Metin'),
  list: L('Liste'),
  number: L('Sayı'),
  checkbox: L('Onay kutusu'),
  date: L('Tarih'),
  datetime: L('Tarih ve saat'),
  raw: L('Ham YAML'),
};
const TYPE_ICON: Record<PropType, string> = {
  text: '<path d="M5 7h14M5 12h14M5 17h9"/>',
  list: '<path d="M9 7h11M9 12h11M9 17h11"/><circle cx="4.5" cy="7" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="17" r="1"/>',
  number: '<path d="M9 4L7 20M17 4l-2 16M4 9h16M3.5 15h16"/>',
  checkbox: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12.5l3 3 5-6"/>',
  date: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  datetime: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  raw: '<path d="M8 5l-5 7 5 7M16 5l5 7-5 7"/>',
};
const TAG_ICON = '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/>';
const svg = (paths: string) =>
  `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const iconFor = (e: Entry) => svg(e.key && isTagKey(e.key) ? TAG_ICON : TYPE_ICON[e.type]);

// ---------- Tür ipuçları ----------
// `sayı:` gibi boş değerlerin türü YAML'dan anlaşılmaz; anahtarın son görülen türü burada tutulur.
// Aynı kayıt, anahtar adı önerileri için de kullanılır.
const HINT_KEY = 'defter.propTypes';
const DEFAULT_KEYS = ['tags', 'aliases', 'cssclasses'];
let hints: Record<string, PropType> = {};
try {
  hints = JSON.parse(localStorage.getItem(HINT_KEY) ?? '{}') ?? {};
} catch {}
function remember(key: string, type: PropType) {
  if (type === 'raw' || hints[key] === type) return;
  hints[key] = type;
  try {
    localStorage.setItem(HINT_KEY, JSON.stringify(hints));
  } catch {}
}

/** YAML'ı satırlara ayırır; boş değerli anahtarlar hatırlanan türle gösterilir. */
function read(yaml: string): Entry[] {
  const entries = parseProps(yaml) as Entry[];
  for (const e of entries) {
    if (e.key == null || e.type === 'raw') continue;
    const empty = e.type === 'text' && e.value === '' && !/["']/.test(e.raw ?? '');
    const hint = hints[e.key];
    if (!empty) remember(e.key, e.type);
    else if (hint && hint !== 'text' && hint !== 'raw') Object.assign(e, { type: hint, value: emptyValue(hint) });
  }
  return entries;
}

/** Panelde satırı olmayan girdiler: boş satırlar ve yorumlar. */
const hiddenEntry = (e: Entry) => e.key == null && (!e.value.trim() || /^\s*#/.test(e.value));

// ---------- Belgedeki blok ----------

interface Block {
  yaml: string;
  /** YAML satırlarının aralığı (to: kapanış `---` satırının başı). */
  from: number;
  to: number;
  /** Kapanış satırının sonu. */
  closeTo: number;
  /** Gövdenin başladığı konum. */
  end: number;
}
const FENCE = /^---[ \t]*$/;
const blockCache = new WeakMap<Text, Block | null>();
/** shared/props.js frontmatterBlock ile aynı kural; belgeyi metne çevirmeden satır satır bakar. */
function blockOf(doc: Text): Block | null {
  let block = blockCache.get(doc);
  if (block !== undefined) return block;
  block = null;
  if (doc.lines > 1 && FENCE.test(doc.line(1).text)) {
    for (let n = 2, max = Math.min(doc.lines, 2000); n <= max; n++) {
      const line = doc.line(n);
      if (!FENCE.test(line.text)) continue;
      const from = doc.line(2).from;
      block = { yaml: n > 2 ? doc.sliceString(from, line.from - 1) : '', from, to: line.from, closeTo: line.to, end: Math.min(line.to + 1, doc.length) };
      break;
    }
  }
  blockCache.set(doc, block);
  return block;
}

/** "kaynak" düğmesi: açıkken panel yerine ham YAML düzenlenir. */
const setSource = StateEffect.define<boolean>();
const sourceField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSource)) value = e.value;
    return value;
  },
});
/** Panelin kendi yazdığı işlemler (koruma süzgecinden geçer). */
const propsEdit = Annotation.define<boolean>();

// ---------- Panel ----------

interface Panel {
  view: EditorView;
  host: LiveHost;
  root: HTMLElement;
  rows: HTMLElement;
  entries: Entry[];
  /** Henüz adı verilmemiş yeni satır açık mı? */
  pending: boolean;
}
const panels = new WeakMap<HTMLElement, Panel>();
const panelOf = (view: EditorView) => {
  const el = view.dom.querySelector<HTMLElement>('.cm-props-panel');
  return (el && panels.get(el)) ?? null;
};

function keyList() {
  let list = document.getElementById('props-keys') as HTMLDataListElement | null;
  if (!list) document.body.append((list = h('datalist', { id: 'props-keys' })));
  const keys = [...new Set([...DEFAULT_KEYS, ...Object.keys(hints)])].sort((a, b) => a.localeCompare(b, 'tr'));
  list.replaceChildren(...keys.map((k) => h('option', { value: k })));
}

function header(view: EditorView, source: boolean) {
  const toggle = h('button', { className: 'props-source-toggle' + (source ? ' active' : ''), type: 'button', title: source ? L('Özellik paneline dön') : L('Ham YAML olarak düzenle') }, L('kaynak'));
  toggle.setAttribute('aria-pressed', String(source));
  toggle.onmousedown = (e) => e.preventDefault();
  toggle.onclick = () => {
    const block = blockOf(view.state.doc);
    // Kaynağa geçerken imleç ilk YAML satırına konur ki yazmaya hazır olsun.
    view.dispatch({ effects: setSource.of(!source), selection: !source && block ? { anchor: Math.min(block.from, block.closeTo) } : undefined });
    if (!source) view.focus();
  };
  return h('div', { className: 'props-head' }, h('span', { className: 'props-title' }, L('Özellikler')), toggle);
}

function createPanel(view: EditorView, host: LiveHost): Panel {
  const rows = h('div', { className: 'props-rows' });
  const add = h('button', { className: 'props-add', type: 'button' }, L('+ Özellik ekle'));
  const root = h('div', { className: 'cm-props cm-props-panel' }, header(view, false), rows, add);
  const panel: Panel = { view, host, root, rows, entries: [], pending: false };
  add.onclick = () => openPending(panel);
  // Girdilerdeki Ctrl+Z belgenin geri alma geçmişini kullanır (her tuş belgeye yazıldığı için).
  root.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    if ((e.target as HTMLElement).closest('.prop-key, .prop-chip-input')) return;
    e.preventDefault();
    (k === 'y' || e.shiftKey ? redo : undo)(panel.view);
  });
  panels.set(root, panel);
  return panel;
}

/** Satırları YAML'ın son haline göre günceller; türü değişmeyen satırların öğeleri (ve odağı) korunur. */
function syncPanel(p: Panel, yaml: string) {
  p.entries = read(yaml);
  const want: number[] = [];
  p.entries.forEach((e, i) => !hiddenEntry(e) && want.push(i));
  if (p.pending) want.push(-1);
  want.forEach((i, at) => {
    const type = i < 0 ? 'pending' : p.entries[i].type;
    let row = p.rows.children[at] as HTMLElement | undefined;
    if (row?.dataset.type !== type) {
      const fresh = makeRow(p, type);
      if (row) row.replaceWith(fresh);
      else p.rows.append(fresh);
      row = fresh;
    }
    row.dataset.i = String(i);
    if (i >= 0) patchRow(p, row, p.entries[i]);
  });
  while (p.rows.children.length > want.length) p.rows.lastElementChild!.remove();
  p.root.classList.toggle('empty', !want.length);
}

const indexOf = (row: HTMLElement) => Number(row.dataset.i);
const active = (el: Element) => document.activeElement === el;

/** Girdileri değiştirip bloğu belgeye yazar; değişiklik yoksa paneli belgeye göre tazeler. */
function commit(p: Panel, mutate: (entries: Entry[]) => void, userEvent = 'input') {
  const { view } = p;
  const block = blockOf(view.state.doc);
  if (!block) return;
  mutate(p.entries);
  const change = frontmatterChange(view.state.doc.sliceString(0, block.end), serializeProps(p.entries));
  if (change.from === change.to && !change.insert) return syncPanel(p, block.yaml);
  view.dispatch({ changes: change, annotations: propsEdit.of(true), userEvent });
}

function setValue(p: Panel, row: HTMLElement, value: unknown, userEvent?: string) {
  const i = indexOf(row);
  if (!row.isConnected || !p.entries[i]) return;
  commit(p, (es) => (es[i] = { ...es[i], value, raw: null }), userEvent);
}

function flash(el: HTMLElement) {
  el.classList.add('invalid');
  setTimeout(() => el.classList.remove('invalid'), 900);
}

/** Satırın değer düzenleyicisine odaklanır. */
function focusValue(view: EditorView, key: string) {
  const p = panelOf(view);
  const row = p && [...p.rows.children].find((r) => (r as HTMLElement).dataset.key === key);
  row?.querySelector<HTMLElement>('.prop-value input')?.focus();
}

function openPending(p: Panel) {
  if (!p.pending) {
    p.pending = true;
    keyList();
    syncPanel(p, blockOf(p.view.state.doc)?.yaml ?? '');
  }
  p.rows.querySelector<HTMLInputElement>('.prop-row[data-type="pending"] .prop-key')?.focus();
}

/** Yeni satırın adı girilince özelliği belgeye ekler. true: eklendi. */
function confirmPending(p: Panel, row: HTMLElement, input: HTMLInputElement): boolean {
  if (!row.isConnected || !p.pending) return false;
  const key = cleanKey(input.value);
  if (!key || p.entries.some((e) => e.key === key)) {
    if (input.value.trim()) flash(input);
    return false;
  }
  const hint = hints[key];
  const type: PropType = isListKey(key) ? 'list' : hint && hint !== 'raw' ? hint : 'text';
  p.pending = false;
  commit(p, (es) => {
    // Sondaki boş satırların/yorumların önüne eklenir.
    let at = es.length;
    while (at > 0 && es[at - 1].key == null && !es[at - 1].value.trim()) at--;
    es.splice(at, 0, { key, type, value: emptyValue(type), raw: null });
  });
  focusValue(p.view, key);
  return true;
}

function renameKey(p: Panel, row: HTMLElement, input: HTMLInputElement) {
  const i = indexOf(row);
  const entry = p.entries[i];
  if (!row.isConnected || !entry) return;
  const key = cleanKey(input.value);
  if (key === entry.key) return void (input.value = key);
  if (!key || p.entries.some((e) => e.key === key)) {
    input.value = entry.key ?? '';
    return flash(input);
  }
  commit(p, (es) => {
    es[i] = { ...es[i], key, raw: null };
    if (isListKey(key) && es[i].type !== 'list') es[i] = convertProp(es[i], 'list') as Entry;
  });
}

function typeMenu(p: Panel, row: HTMLElement, e: MouseEvent) {
  const i = indexOf(row);
  const entry = p.entries[i];
  if (!entry?.key || entry.type === 'raw' || isListKey(entry.key)) return;
  contextMenu(
    e,
    (PROP_TYPES as PropType[]).map((type) => ({
      label: (type === entry.type ? '✓ ' : '') + TYPE_LABEL[type],
      run() {
        const now = p.entries[indexOf(row)];
        if (!row.isConnected || now?.key !== entry.key || now.type === type) return;
        remember(entry.key!, type);
        commit(p, (es) => (es[indexOf(row)] = convertProp(now, type) as Entry));
      },
    })),
  );
}

function makeRow(p: Panel, type: string): HTMLElement {
  const typeBtn = h('button', { className: 'prop-type', type: 'button' });
  const key = h('input', { className: 'prop-key', type: 'text', spellcheck: false, placeholder: L('Özellik adı') });
  key.setAttribute('list', 'props-keys');
  const value = h('div', { className: 'prop-value' });
  const remove = h('button', { className: 'prop-remove', type: 'button', title: L('Özelliği kaldır') }, '×');
  const row = h('div', { className: 'prop-row', dataset: { type } }, typeBtn, key, value, remove);
  const toEditor = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    p.view.focus();
  };

  if (type === 'pending') {
    typeBtn.innerHTML = svg(TYPE_ICON.text);
    typeBtn.disabled = true;
    key.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey && key.value.trim())) {
        e.preventDefault();
        confirmPending(p, row, key);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        key.value = '';
        p.view.focus();
      }
    });
    key.addEventListener('change', () => confirmPending(p, row, key));
    const cancel = () => {
      if (!row.isConnected || !p.pending) return;
      p.pending = false;
      syncPanel(p, blockOf(p.view.state.doc)?.yaml ?? '');
    };
    key.addEventListener('blur', () => !key.value.trim() && cancel());
    remove.onclick = cancel;
    return row;
  }

  typeBtn.onclick = (e) => typeMenu(p, row, e);
  key.addEventListener('change', () => renameKey(p, row, key));
  key.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      renameKey(p, row, key);
      value.querySelector<HTMLElement>('input')?.focus();
    } else if (e.key === 'Escape') {
      key.value = p.entries[indexOf(row)]?.key ?? '';
      toEditor(e);
    }
  });
  remove.onclick = () => {
    const i = indexOf(row);
    if (row.isConnected && p.entries[i]) commit(p, (es) => es.splice(i, 1));
  };

  if (type === 'raw') {
    key.readOnly = true;
    typeBtn.disabled = true;
    value.append(h('pre', { className: 'prop-raw', title: L('Bu değer panelde düzenlenemez; "kaynak" ile ham YAML olarak düzenlenebilir.') }));
  } else if (type === 'checkbox') {
    const box = h('input', { className: 'prop-check', type: 'checkbox' });
    box.addEventListener('change', () => setValue(p, row, box.checked));
    box.addEventListener('keydown', toEditor);
    value.append(box);
  } else if (type === 'list') {
    const input = h('input', { className: 'prop-chip-input', type: 'text', spellcheck: false });
    const chips = h('div', { className: 'prop-chips' }, input);
    const items = () => (p.entries[indexOf(row)]?.value as string[] | undefined) ?? [];
    const tags = () => isTagKey(p.entries[indexOf(row)]?.key ?? '');
    const add = () => {
      const text = input.value.trim();
      input.value = '';
      if (!text || !row.isConnected) return;
      const fresh = (tags() ? text.split(/[,\s]+/).map((t) => t.replace(/^#/, '')) : [text]).filter((t) => t && !items().includes(t));
      if (fresh.length) setValue(p, row, [...items(), ...new Set(fresh)]);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || (tags() && (e.key === ',' || e.key === ' '))) {
        e.preventDefault();
        add();
      } else if (e.key === 'Backspace' && !input.value && items().length) {
        e.preventDefault();
        setValue(p, row, items().slice(0, -1));
      } else toEditor(e);
    });
    input.addEventListener('blur', add);
    chips.addEventListener('click', (e) => {
      const el = e.target as HTMLElement;
      const chip = el.closest<HTMLElement>('.prop-chip');
      if (!chip) return void (el === chips && input.focus());
      const at = [...chips.querySelectorAll('.prop-chip')].indexOf(chip);
      const list = items();
      if (el.closest('.prop-chip-remove')) return setValue(p, row, list.filter((_, j) => j !== at));
      // Etikete tıklanınca aranır; öteki öğeler düzenlenmek üzere girdiye alınır.
      if (chip.classList.contains('tag')) return p.host.onRenderedClick(e);
      const text = list[at];
      setValue(p, row, list.filter((_, j) => j !== at));
      input.value = text;
      input.focus();
    });
    value.append(chips);
  } else {
    const input = h('input', {
      className: 'prop-input',
      type: type === 'number' ? 'number' : type === 'date' ? 'date' : type === 'datetime' ? 'datetime-local' : 'text',
      placeholder: L('Boş'),
    });
    if (type === 'number') input.step = 'any';
    if (type === 'text') input.spellcheck = false;
    input.addEventListener('input', () => {
      const v = input.value;
      // Yarım yazılmış sayı ("-", "1e") boş sayılır; girdinin kendisine dokunulmaz.
      setValue(p, row, type === 'number' ? (v === '' || !Number.isFinite(Number(v)) ? null : Number(v)) : v, type === 'text' || type === 'number' ? 'input.type' : 'input');
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.preventDefault();
      toEditor(e);
    });
    value.append(input);
  }
  return row;
}

function patchRow(p: Panel, row: HTMLElement, e: Entry) {
  row.dataset.key = e.key ?? '';
  const typeBtn = row.querySelector<HTMLButtonElement>('.prop-type')!;
  const fixed = e.type === 'raw' || (!!e.key && isListKey(e.key));
  typeBtn.innerHTML = iconFor(e);
  typeBtn.title = fixed ? TYPE_LABEL[e.type] : L`${TYPE_LABEL[e.type]} (türü değiştir)`;
  typeBtn.classList.toggle('fixed', fixed);
  const key = row.querySelector<HTMLInputElement>('.prop-key')!;
  if (!active(key) && key.value !== (e.key ?? '')) key.value = e.key ?? '';
  key.title = e.key ?? '';
  if (e.type === 'raw') {
    row.querySelector('.prop-raw')!.textContent = e.value;
  } else if (e.type === 'checkbox') {
    row.querySelector<HTMLInputElement>('.prop-check')!.checked = !!e.value;
  } else if (e.type === 'list') {
    const chips = row.querySelector<HTMLElement>('.prop-chips')!;
    const input = chips.querySelector<HTMLInputElement>('.prop-chip-input')!;
    const tag = isTagKey(e.key ?? '');
    for (const old of [...chips.querySelectorAll('.prop-chip')]) old.remove();
    for (const item of e.value as string[]) {
      const chip = h(
        'span',
        { className: 'prop-chip' + (tag ? ' tag' : ''), title: tag ? L`#${item} etiketini ara` : L('Düzenlemek için tıkla') },
        h('span', { className: 'prop-chip-text' }, (tag ? '#' : '') + item),
        h('button', { className: 'prop-chip-remove', type: 'button', title: L('Kaldır') }, '×'),
      );
      if (tag) chip.dataset.tag = item;
      chips.insertBefore(chip, input);
    }
    input.placeholder = (e.value as string[]).length ? '' : tag ? L('Etiket ekle') : L('Öğe ekle');
  } else {
    const input = row.querySelector<HTMLInputElement>('.prop-input')!;
    if (e.type === 'number') {
      // Yazılmakta olan "1." gibi değerler ezilmesin diye sayısal karşılaştırılır.
      const shown = input.value === '' || !Number.isFinite(Number(input.value)) ? null : Number(input.value);
      if (shown !== e.value) input.value = e.value == null ? '' : String(e.value);
    } else if (e.type === 'datetime') {
      // Tarayıcı ":00" saniyeyi kendisi atar; yalnız gerçekten farklıysa yazılır.
      const norm = (v: string) => v.replace(/^(.{16}):00$/, '$1');
      if (norm(input.value) !== norm(e.value ?? '')) input.value = e.value ?? '';
    } else if (input.value !== e.value) input.value = e.value ?? '';
  }
}

class PropsWidget extends WidgetType {
  constructor(
    readonly yaml: string,
    readonly host: LiveHost,
  ) {
    super();
  }
  eq(other: PropsWidget) {
    return other.yaml === this.yaml;
  }
  toDOM(view: EditorView) {
    const panel = createPanel(view, this.host);
    syncPanel(panel, this.yaml);
    return panel.root;
  }
  updateDOM(dom: HTMLElement, view: EditorView) {
    const panel = panels.get(dom);
    if (!panel) return false;
    panel.view = view;
    syncPanel(panel, this.yaml);
    return true;
  }
  get estimatedHeight() {
    return 70 + 30 * this.yaml.split('\n').length;
  }
  ignoreEvent() {
    return true;
  }
}

/** Kaynak görünümünde ham YAML'ın üstünde duran, panele dönüş düğmesini taşıyan şerit. */
class SourceBar extends WidgetType {
  eq() {
    return true;
  }
  toDOM(view: EditorView) {
    return h('div', { className: 'cm-props cm-props-source' }, header(view, true));
  }
  ignoreEvent() {
    return true;
  }
}

function decorations(state: EditorState, host: LiveHost): DecorationSet {
  const block = blockOf(state.doc);
  if (!block) return Decoration.none;
  if (state.field(sourceField)) return Decoration.set([Decoration.widget({ widget: new SourceBar(), block: true, side: -1 }).range(0)]);
  return Decoration.set([Decoration.replace({ widget: new PropsWidget(block.yaml, host), block: true }).range(0, block.closeTo)]);
}

const clampSelection = (sel: EditorSelection, min: number) =>
  EditorSelection.create(
    sel.ranges.map((r) => EditorSelection.range(Math.max(r.anchor, min), Math.max(r.head, min))),
    sel.mainIndex,
  );

/**
 * Panel açıkken gizli YAML bloğunu korur: imleç bloğun içine giremez, yazma/silme tuşları
 * bloğu bozamaz (ör. gövdenin başında Backspace kapanış `---` satırına yapışamaz).
 */
const guard = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged && !tr.selection) return tr;
  const start = tr.startState;
  if (start.field(sourceField) || tr.effects.some((e) => e.is(setSource))) return tr;
  const before = blockOf(start.doc);
  const after = blockOf(tr.newDoc);
  const event = tr.annotation(Transaction.userEvent) ?? '';
  if (tr.docChanged && before && !tr.annotation(propsEdit) && /^(?:delete|input\.type|input\.paste|input\.drop|move\.drop)/.test(event) && after?.yaml !== before.yaml) {
    return [];
  }
  // Arama eşleşmeleri bloğun içini seçebilir (yazma/silme yukarıdaki kuralla zaten engellenir).
  if (!after || event.startsWith('select.search') || tr.newSelection.ranges.every((r) => r.from >= after.end)) return tr;
  return [tr, { selection: clampSelection(tr.newSelection, after.end), sequential: true }];
});

/** Not yüklendiğinde ya da panel yeniden açıldığında bloğun içinde kalmış imleci gövdeye taşır. */
const selectionFix = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      this.check(view);
    }
    update(u: ViewUpdate) {
      if (u.transactions.some((tr) => tr.effects.some((e) => e.is(setSource)))) this.check(u.view);
    }
    check(view: EditorView) {
      queueMicrotask(() => {
        const { state } = view;
        const block = state.field(sourceField, false) === false ? blockOf(state.doc) : null;
        if (block && state.selection.ranges.some((r) => r.from < block.end)) view.dispatch({ selection: clampSelection(state.selection, block.end) });
      });
    }
  },
);

/**
 * Not yalnız bloktan oluşuyorsa (kapanış `---` satırından sonra satır yoksa) yazılacak yer yoktur;
 * yazmaya başlanınca gövde için boş bir satır açılır.
 */
function ensureBodyLine(view: EditorView) {
  const { state } = view;
  const block = state.field(sourceField, false) === false ? blockOf(state.doc) : null;
  if (!block || block.closeTo !== state.doc.length) return;
  view.dispatch({ changes: { from: block.closeTo, insert: '\n' }, selection: { anchor: block.closeTo + 1 }, annotations: propsEdit.of(true), userEvent: 'input' });
}
const bodyLine = EditorView.domEventHandlers({
  keydown(e, view) {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key.length === 1 || e.key === 'Enter')) ensureBodyLine(view);
    return false;
  },
  paste(_e, view) {
    ensureBodyLine(view);
    return false;
  },
});

/** Canlı önizleme eklentisi: frontmatter bloğunun yerine özellik panelini koyar. */
export function propsPanel(host: LiveHost): Extension {
  const field = StateField.define<DecorationSet>({
    create: (state) => decorations(state, host),
    update: (value, tr) => (tr.docChanged || tr.effects.some((e) => e.is(setSource)) ? decorations(tr.state, host) : value),
    provide: (f) => EditorView.decorations.from(f),
  });
  return [sourceField, field, guard, selectionFix, bodyLine];
}

/**
 * "Özellik ekle" komutu: blok yoksa oluşturur. Canlı önizlemede panelde yeni bir satır açar;
 * kaynak görünümünde imleci bloğun içinde boş bir satıra koyar.
 */
export function addProperty(view: EditorView) {
  const live = view.state.field(sourceField, false) !== undefined;
  let block = blockOf(view.state.doc);
  if (!live) {
    const at = block ? block.to : 4;
    view.dispatch({
      changes: block ? { from: at, insert: '\n' } : { from: 0, insert: '---\n\n---\n' },
      selection: { anchor: at },
      effects: EditorView.scrollIntoView(0, { y: 'start' }),
      userEvent: 'input',
    });
    return view.focus();
  }
  if (!block || view.state.field(sourceField)) {
    view.dispatch({
      changes: block ? undefined : { from: 0, insert: '---\n---\n' },
      effects: setSource.of(false),
      annotations: propsEdit.of(true),
      userEvent: 'input',
    });
  }
  view.scrollDOM.scrollTop = 0;
  const open = () => {
    const panel = panelOf(view);
    if (panel) openPending(panel);
    return !!panel;
  };
  if (!open()) requestAnimationFrame(open);
}

// ---------- Okuma görünümü ----------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** `[[Not]]` ve adresler bağlantı olur (tıklamaları önizlemenin genel işleyicisi karşılar). */
function textHtml(text: string) {
  const wiki = /^\[\[([^\[\]|]+)(?:\|([^\[\]]+))?\]\]$/.exec(text.trim());
  if (wiki) return `<a class="wikilink" data-target="${esc(wiki[1].trim())}">${esc((wiki[2] ?? wiki[1]).trim())}</a>`;
  if (/^https?:\/\/\S+$/.test(text.trim())) return `<a href="${esc(text.trim())}">${esc(text.trim())}</a>`;
  return esc(text);
}

function dateHtml(value: string, withTime: boolean) {
  const d = new Date(withTime ? value : value + 'T00:00');
  if (!value || Number.isNaN(d.getTime())) return esc(value ?? '');
  const date = d.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
  const time = withTime ? ' ' + d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: value.length > 16 && !value.endsWith(':00') ? '2-digit' : undefined }) : '';
  return `<time datetime="${esc(value)}">${esc(date + time)}</time>`;
}

function valueHtml(e: Entry): string {
  switch (e.type) {
    case 'list': {
      const tag = isTagKey(e.key ?? '');
      return (e.value as string[])
        .filter(Boolean)
        .map((v) => (tag ? `<span class="tag" data-tag="${esc(v)}">#${esc(v)}</span>` : `<span class="prop-chip">${textHtml(v)}</span>`))
        .join(' ');
    }
    case 'checkbox':
      return `<input type="checkbox" class="prop-check" disabled${e.value ? ' checked' : ''}>`;
    case 'number':
      return e.value == null ? '' : `<span class="prop-number">${esc(String(e.value))}</span>`;
    case 'date':
    case 'datetime':
      return dateHtml(e.value, e.type === 'datetime');
    case 'raw':
      return `<pre class="prop-raw">${esc(e.value)}</pre>`;
    default:
      return textHtml(e.value ?? '');
  }
}

/** Okuma görünümü için notun özelliklerini salt okunur bir tablo olarak verir (özellik yoksa boş). */
export function propsHtml(source: string): string {
  const block = frontmatterBlock(source);
  if (!block) return '';
  const rows = read(block.yaml)
    .filter((e) => !hiddenEntry(e))
    .map((e) => {
      const value = valueHtml(e);
      return (
        `<div class="prop" data-type="${e.type}" data-key="${esc(e.key ?? '')}">` +
        `<span class="k"><span class="prop-icon" title="${TYPE_LABEL[e.type]}">${iconFor(e)}</span>${esc(e.key ?? '')}</span>` +
        `<span class="v${value ? '' : ' empty'}">${value || '—'}</span></div>`
      );
    });
  return rows.length ? `<div class="props props-view">${rows.join('')}</div>` : '';
}
