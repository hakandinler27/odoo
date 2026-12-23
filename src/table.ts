// Canlı önizlemede yerinde düzenlenebilen tablo bileşeni. Her değişiklik, tablonun kaynağını yeniden
// yazan normal bir CodeMirror işlemi olarak belgeye uygulanır (geri alma çalışır).
import { redo, undo } from '@codemirror/commands';
import { type EditorView, WidgetType } from '@codemirror/view';
import {
  type Align,
  deleteColumn,
  deleteRow,
  getCell,
  insertColumn,
  insertRow,
  parseTable,
  serializeTable,
  setAlign,
  setCell,
  splitRow,
  type Table,
} from '../shared/table.js';
import { L } from './i18n';
import './styles/table-fold.css';
import { contextMenu } from './ui';

export interface TableHost {
  renderInline(source: string): string;
  onRenderedClick(e: MouseEvent): void;
}

/** Tablonun ham kaynağını açar: imleci tablonun `line`. satırına (0 tabanlı) taşır. */
type ShowSource = (view: EditorView, wrap: HTMLElement, line: number) => void;

type Cell = { row: number; col: number };
type Action =
  | 'row-above'
  | 'row-below'
  | 'row-delete'
  | 'col-left'
  | 'col-right'
  | 'col-delete'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'source';

const TOOLS: [label: string, group: [Action, string, string][]][] = [
  [L('Satır'), [['row-above', '+↑', L('Üste satır ekle')], ['row-below', '+↓', L('Alta satır ekle')], ['row-delete', '−', L('Satırı sil')]]],
  [L('Sütun'), [['col-left', '+←', L('Sola sütun ekle')], ['col-right', '+→', L('Sağa sütun ekle')], ['col-delete', '−', L('Sütunu sil')]]],
  [L('Hiza'), [['align-left', L('Sol@@hiza'), L('Sütunu sola hizala')], ['align-center', L('Orta@@hiza'), L('Sütunu ortala')], ['align-right', L('Sağ@@hiza'), L('Sütunu sağa hizala')]]],
];

const controllers = new WeakMap<HTMLElement, TableUI>();

/** Hizalama satırı tanınmayan tablolar için: başlık + satırlar, hizalama yok. */
function looseTable(source: string): Table {
  const lines = source.split('\n').filter((l) => l.trim());
  const head = splitRow(lines[0] ?? '');
  return { head, align: head.map(() => '' as Align), rows: lines.slice(2).map((l) => head.map((_, i) => splitRow(l)[i] ?? '')) };
}

class TableUI {
  table: Table;
  /** Düzenlenmekte olan hücre. */
  edit: Cell | null = null;
  /** Araç çubuğu işlemlerinin hedefi: son düzenlenen ya da üzerine gelinen hücre. */
  last: Cell | null = null;
  readonly grid: HTMLTableElement;

  constructor(
    readonly view: EditorView,
    readonly wrap: HTMLElement,
    public source: string,
    readonly host: TableHost,
    readonly showSource: ShowSource,
  ) {
    this.table = parseTable(source) ?? looseTable(source);
    wrap.className = 'cm-live-table markdown';
    wrap.append(this.toolbar());
    this.grid = wrap.appendChild(document.createElement('table'));
    this.render();

    wrap.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('.cm-table-editing, .cm-table-tools')) host.onRenderedClick(e);
    });
    wrap.addEventListener('mousedown', (e) => this.onMouseDown(e));
    wrap.addEventListener('mouseover', (e) => {
      const cell = this.cellOf(e.target);
      if (cell && !this.edit) this.last = cell;
    });
    wrap.addEventListener('contextmenu', (e) => this.onContextMenu(e));
    this.grid.addEventListener('input', (e) => this.onInput(e));
    this.grid.addEventListener('keydown', (e) => this.onKeyDown(e));
    this.grid.addEventListener('focusout', (e) => {
      const cell = this.cellOf(e.target);
      if (cell && this.edit && cell.row === this.edit.row && cell.col === this.edit.col) this.stopEdit();
    });
  }

  // ---------- Çizim ----------

  private toolbar() {
    const bar = document.createElement('div');
    bar.className = 'cm-table-tools';
    const button = (act: Action, text: string, title: string) => {
      const b = bar.appendChild(document.createElement('button'));
      b.type = 'button';
      b.dataset.act = act;
      b.textContent = text;
      b.title = title;
      b.tabIndex = -1;
    };
    for (const item of TOOLS) {
      const label = bar.appendChild(document.createElement('span'));
      label.className = 'cm-table-tools-label';
      label.textContent = item[0];
      for (const [act, text, title] of item[1]) button(act, text, title);
    }
    button('source', L('kaynak'), L('Tablonun Markdown kaynağını düzenle'));
    // mousedown: hücredeki odak kaybolmadan işlem uygulanır.
    bar.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const act = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.act as Action | undefined;
      if (act && e.button === 0) this.run(act);
    });
    return bar;
  }

  private render() {
    const { head, align, rows } = this.table;
    this.grid.textContent = '';
    const addRow = (parent: HTMLElement, cells: string[], tag: 'th' | 'td', row: number) => {
      const tr = parent.appendChild(document.createElement('tr'));
      tr.dataset.row = String(row);
      for (let col = 0; col < head.length; col++) {
        const cell = tr.appendChild(document.createElement(tag));
        cell.className = 'cm-table-cell';
        cell.dataset.row = String(row);
        cell.dataset.col = String(col);
        cell.spellcheck = false;
        cell.innerHTML = this.host.renderInline(cells[col] ?? '');
        if (align[col]) cell.style.textAlign = align[col];
      }
    };
    addRow(this.grid.appendChild(document.createElement('thead')), head, 'th', 0);
    const body = this.grid.appendChild(document.createElement('tbody'));
    rows.forEach((cells, i) => addRow(body, cells, 'td', i + 1));
    this.view.requestMeasure();
  }

  private cellEl({ row, col }: Cell) {
    return this.grid.querySelector<HTMLElement>(`.cm-table-cell[data-row="${row}"][data-col="${col}"]`);
  }

  private cellOf(target: EventTarget | null): Cell | null {
    const el = target instanceof Node ? (target instanceof HTMLElement ? target : target.parentElement)?.closest<HTMLElement>('.cm-table-cell') : null;
    return el && this.grid.contains(el) ? { row: Number(el.dataset.row), col: Number(el.dataset.col) } : null;
  }

  // ---------- Hücre düzenleme ----------

  /** Hücreyi ham Markdown metniyle düzenlenebilir yapar. focus: odağı ve imleci (sona) biz veririz. */
  startEdit(cell: Cell, focus: boolean) {
    const el = this.cellEl(cell);
    if (!el) return;
    if (this.edit && (this.edit.row !== cell.row || this.edit.col !== cell.col)) this.stopEdit();
    if (!this.edit) {
      this.detachSelection();
      this.edit = this.last = cell;
      el.textContent = getCell(this.table, cell.row, cell.col);
      el.contentEditable = 'plaintext-only';
      el.classList.add('cm-table-editing');
    }
    if (!focus) return;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }

  /** Düzenlemeyi bitirir; hücre yeniden işlenmiş haliyle gösterilir. */
  private stopEdit() {
    const cell = this.edit;
    if (!cell) return;
    this.edit = null;
    const el = this.cellEl(cell);
    if (!el) return;
    el.removeAttribute('contenteditable');
    el.classList.remove('cm-table-editing');
    el.innerHTML = this.host.renderInline(getCell(this.table, cell.row, cell.col).trim());
    this.view.requestMeasure();
  }

  private onMouseDown(e: MouseEvent) {
    const target = e.target as HTMLElement;
    if (e.button !== 0 || target.closest('.cm-table-tools')) return;
    const cell = this.cellOf(target);
    if (!cell) {
      // Tablonun dışındaki boşluk: odak hücrede kalsın, editör imleci oynamasın.
      e.preventDefault();
      return;
    }
    if (this.edit && this.edit.row === cell.row && this.edit.col === cell.col) return;
    if (target.closest('a, .tag')) return;
    // Varsayılan davranış engellenmez: tarayıcı odağı ve imleci tıklanan yere kendisi koyar.
    this.startEdit(cell, false);
  }

  private onInput(e: Event) {
    const cell = this.cellOf(e.target);
    if (!cell || !this.edit) return;
    const el = this.cellEl(cell)!;
    this.table = setCell(this.table, cell.row, cell.col, el.textContent ?? '');
    this.write('input.type');
  }

  private onKeyDown(e: KeyboardEvent) {
    if (!this.edit || e.isComposing) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    let handled = true;
    if (e.key === 'Tab' && !mod && !e.altKey) this.move(e.shiftKey ? -1 : 1);
    else if (e.key === 'Enter' && !mod && !e.altKey) {
      if (!e.shiftKey) this.moveDown();
    } else if (e.key === 'Escape') this.leave();
    // Geri al / yinele editörün geçmişinden; tablo updateDOM üzerinden yeniden çizilir.
    else if (mod && !e.altKey && key === 'z') (e.shiftKey ? redo : undo)(this.view);
    else if (mod && !e.altKey && key === 'y') redo(this.view);
    // Ctrl+A yalnız hücreyi seçer; tarayıcıya bırakılırsa bütün editör seçilir ve odak hücreden çıkar.
    else if (mod && !e.altKey && !e.shiftKey && key === 'a') {
      const cell = (e.target as HTMLElement).closest<HTMLElement>('.cm-table-cell');
      if (cell) getSelection()?.selectAllChildren(cell);
    }
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  /** Sıradaki / önceki hücre (satır sonunda alt satıra geçer); son hücreden sonra yeni satır eklenir. */
  private move(delta: number) {
    if (!this.edit) return;
    const n = this.table.head.length;
    const index = this.edit.row * n + this.edit.col + delta;
    if (index < 0) return;
    if (index >= n * (this.table.rows.length + 1)) {
      this.apply(insertRow(this.table, this.table.rows.length), { row: this.table.rows.length + 1, col: 0 });
    } else this.startEdit({ row: Math.floor(index / n), col: index % n }, true);
  }

  private moveDown() {
    if (!this.edit) return;
    const { row, col } = this.edit;
    if (row >= this.table.rows.length) this.apply(insertRow(this.table, this.table.rows.length), { row: row + 1, col });
    else this.startEdit({ row: row + 1, col }, true);
  }

  /** Esc: düzenlemeyi bırakıp editöre döner. */
  private leave() {
    this.stopEdit();
    this.detachSelection();
    this.view.focus();
  }

  /**
   * Editörün (odakta olmayan) imleci tablonun içindeyse dışına alınır; yoksa editör odaklanınca ya da
   * geri alma imleci eski yerine koyunca tablo ham haline dönerdi.
   */
  private detachSelection() {
    const { view } = this;
    const from = view.posAtDOM(this.wrap);
    const to = from + this.source.length;
    const sel = view.state.selection.main;
    if (sel.from > to || sel.to < from) return;
    const anchor = to < view.state.doc.length ? to + 1 : from > 0 ? from - 1 : null;
    if (anchor != null) view.dispatch({ selection: { anchor } });
  }

  // ---------- Belgeye yazma ----------

  /** Tablonun güncel halini belgeye yazar (yalnız değişen aralık). Belge beklenenden farklıysa yazmaz. */
  private write(userEvent: string) {
    const { view } = this;
    const from = view.posAtDOM(this.wrap);
    const old = this.source;
    if (view.state.sliceDoc(from, from + old.length) !== old) return false;
    const next = serializeTable(this.table);
    if (next === old) return true;
    let a = 0;
    const max = Math.min(old.length, next.length);
    while (a < max && old.charCodeAt(a) === next.charCodeAt(a)) a++;
    let b = 0;
    while (b < max - a && old.charCodeAt(old.length - 1 - b) === next.charCodeAt(next.length - 1 - b)) b++;
    // Önce kendi kaydımız güncellenir: updateDOM bu değişikliği "bizim" olarak tanır ve yeniden çizmez.
    this.source = next;
    view.dispatch({ changes: { from: from + a, to: from + old.length - b, insert: next.slice(a, next.length - b) }, userEvent });
    return true;
  }

  /** Yapısal değişiklik (satır/sütun/hizalama): yazar, yeniden çizer ve istenen hücreyi düzenlemeye açar. */
  private apply(table: Table, focus: Cell | null, editing = !!this.edit) {
    this.edit = null;
    this.table = table;
    this.write('input');
    this.render();
    if (focus) {
      const cell = { row: Math.min(focus.row, table.rows.length), col: Math.min(focus.col, table.head.length - 1) };
      this.last = cell;
      if (editing) this.startEdit(cell, true);
    }
  }

  private run(act: Action, at: Cell | null = this.edit ?? this.last, reopen = !!this.edit) {
    const t = this.table;
    const cell = at ?? { row: t.rows.length, col: t.head.length - 1 };
    const { row, col } = cell;
    switch (act) {
      case 'row-above':
        // Başlığın üstüne satır eklenemez; ilk gövde satırı olarak eklenir.
        return this.apply(insertRow(t, Math.max(row - 1, 0)), { row: Math.max(row, 1), col }, reopen);
      case 'row-below':
        return this.apply(insertRow(t, row), { row: row + 1, col }, reopen);
      case 'row-delete':
        return row > 0 ? this.apply(deleteRow(t, row - 1), cell, reopen) : undefined;
      case 'col-left':
        return this.apply(insertColumn(t, col), cell, reopen);
      case 'col-right':
        return this.apply(insertColumn(t, col + 1), { row, col: col + 1 }, reopen);
      case 'col-delete':
        return t.head.length > 1 ? this.apply(deleteColumn(t, col), cell, reopen) : undefined;
      case 'align-left':
      case 'align-center':
      case 'align-right': {
        // Aynı hizalama yeniden seçilirse kaldırılır.
        const align = act.slice(6) as Align;
        return this.apply(setAlign(t, col, t.align[col] === align ? '' : align), cell, reopen);
      }
      case 'source':
        this.stopEdit();
        return this.showSource(this.view, this.wrap, row === 0 ? 0 : row + 1);
    }
  }

  private onContextMenu(e: MouseEvent) {
    const cell = this.cellOf(e.target);
    if (!cell || (e.target as HTMLElement).closest('a, .tag')) return;
    // Düzenlenen hücrede seçili metin varsa tarayıcının kendi menüsü (kopyala/yapıştır) kalsın.
    if (this.edit && !window.getSelection()?.isCollapsed) return;
    this.last = cell;
    const editing = !!this.edit;
    const item = (label: string, act: Action, danger = false) => ({
      label,
      danger,
      run: () => {
        // Menüye tıklanınca hücre odağı kaybeder; işlem sonunda hücre yeniden açılsın.
        this.run(act, cell, editing);
      },
    });
    contextMenu(e, [
      item(L('Üste satır ekle'), 'row-above'),
      item(L('Alta satır ekle'), 'row-below'),
      item(L('Sola sütun ekle'), 'col-left'),
      item(L('Sağa sütun ekle'), 'col-right'),
      null,
      item(L('Sütunu sola hizala'), 'align-left'),
      item(L('Sütunu ortala'), 'align-center'),
      item(L('Sütunu sağa hizala'), 'align-right'),
      null,
      item(L('Satırı sil'), 'row-delete', true),
      item(L('Sütunu sil'), 'col-delete', true),
      null,
      item(L('Kaynağı düzenle'), 'source'),
    ]);
  }

  // ---------- Dışarıdan gelen değişiklik ----------

  /** Belge başka bir yoldan değişti (geri alma, eşitleme…): tablo yeniden çizilir, düzenlenen hücre korunur. */
  sync(source: string, rerender: boolean) {
    if (source === this.source && !rerender) return;
    const cell = this.edit;
    const changed = source !== this.source;
    this.source = source;
    if (changed) this.table = parseTable(source) ?? looseTable(source);
    else if (cell) return; // yalnız bağlantı durumu yenilendi: yazılan hücreye dokunma
    this.edit = null;
    this.render();
    if (cell && this.cellEl(cell)) this.startEdit(cell, true);
  }
}

/** `pos` konumunda başlayan tablonun ilk hücresini düzenlemeye açar (`/tablo` ile eklenince); tablo işlenmemişse false. */
export function focusFirstCell(view: EditorView, pos: number): boolean {
  const from = view.state.doc.lineAt(pos).from;
  const wrap = [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-live-table')].find((el) => view.posAtDOM(el) === from);
  const ui = wrap && controllers.get(wrap);
  ui?.startEdit({ row: 0, col: 0 }, true);
  return !!ui;
}

export class TableWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly version: number,
    readonly host: TableHost,
    readonly showSource: ShowSource,
  ) {
    super();
  }
  eq(other: TableWidget) {
    return other.source === this.source && other.version === this.version;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    controllers.set(wrap, new TableUI(view, wrap, this.source, this.host, this.showSource));
    return wrap;
  }
  /** Aynı tablo değiştiğinde DOM yeniden kurulmaz; böylece yazarken hücredeki odak kaybolmaz. */
  updateDOM(dom: HTMLElement, _view: EditorView, from?: WidgetType) {
    const ui = controllers.get(dom);
    if (!ui) return false;
    ui.sync(this.source, from instanceof TableWidget && from.version !== this.version);
    return true;
  }
  ignoreEvent() {
    return true;
  }
}
