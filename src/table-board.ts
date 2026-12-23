// Tablo bloğunun pano (kanban) görünümü: `grupla:` özelliğine göre sütunlar. Kart taşınınca özellik o nota yazılır.
import { L } from '../shared/i18n.js';
import { boardColumns, emptyLabel, moveValue, typedValue } from '../shared/table-layouts.js';
import { boolText, cellValue, columnType, joinList, runTable, valueType } from '../shared/table-view.js';
import { draggable, edgeScroller } from './table-drag';
import type { Column, ViewContext } from './tableview';
import type { PropValue, TableRow } from './types';
import { h, promptText, quickPick } from './ui';

type BoardColumn = { key: string | number | boolean | null; label: string; rows: TableRow[]; listed: boolean };

export function boardView(ctx: ViewContext, group: Column, shown: TableRow[]): HTMLElement {
  const type = columnType(ctx.rows, group);
  const writable = group.id === 'prop';
  // Sütunlar hızlı filtreden etkilenmez (yazarken sütunlar kaybolmasın); kartlar etkilenir.
  const all = runTable({ ...ctx.spec, group, limit: 0 }, ctx.rows).groups;
  const columns = boardColumns(all, ctx.spec.groups, type) as BoardColumn[];
  for (const c of columns) {
    const has = new Set(c.rows);
    c.rows = shown.filter((r) => has.has(r));
  }
  const title = (c: BoardColumn) => c.label;
  const fields = ctx.columns.filter((c) => c.id !== 'file' && !(c.id === group.id && c.key === group.key));

  function move(row: TableRow, from: BoardColumn, to: BoardColumn) {
    if (from === to) return;
    const value = moveValue(cellValue(row, group), from.key, to.key, type) as PropValue;
    ctx.state.focus = cardId(row, to);
    void ctx.write(row, [{ col: group, value }]);
  }
  async function pick(row: TableRow, from: BoardColumn) {
    const res = await quickPick(
      L`“${row.name}” nereye taşınsın?`,
      columns.filter((c) => c !== from).map((c) => ({ label: title(c), detail: L`${c.rows.length} not`, value: String(columns.indexOf(c)) })),
      { create: false },
    );
    if (res && 'value' in res) move(row, from, columns[Number(res.value)]);
  }

  // ----- Sütun düzeni (blok kaynağındaki `gruplar:` satırı) -----
  const name = (c: BoardColumn) => (c.key == null ? emptyLabel(ctx.lang) : typeof c.key === 'boolean' ? boolText(c.key, ctx.lang) : String(c.key));
  /** Sıra yazılırken "Değer yok" ancak yeri değiştirildiyse satıra girer. */
  const saveOrder = (order: BoardColumn[]) => {
    const names = order.filter((c, i) => c.key != null || c.listed || i < order.length - 1).map(name);
    ctx.save({ group: group.key, groups: joinList(names) });
  };
  async function columnMenu(c: BoardColumn) {
    const i = columns.indexOf(c);
    const items = [
      i > 0 && { label: L('Sola taşı'), detail: '', value: 'left' },
      i < columns.length - 1 && { label: L('Sağa taşı'), detail: '', value: 'right' },
      c.listed && !c.rows.length && type !== 'checkbox' && { label: L('Boş sütunu kaldır'), detail: '', value: 'remove' },
    ].filter((x) => !!x);
    const res = await quickPick(L`“${title(c)}” sütunu`, items, { create: false });
    if (!res || !('value' in res)) return;
    const order = columns.filter((x) => x !== c);
    if (res.value !== 'remove') order.splice(i + (res.value === 'left' ? -1 : 1), 0, c);
    saveOrder(order);
  }
  async function addColumn() {
    const text = await promptText(L('Yeni pano sütunu'), '', (v) => (columns.some((c) => c.label.toLocaleLowerCase('tr') === v.toLocaleLowerCase('tr')) ? L('Bu sütun zaten var') : null));
    if (!text) return;
    const last = columns.at(-1);
    const fresh = { key: typedValue(text, type), label: text, rows: [], listed: true } as BoardColumn;
    saveOrder(last && last.key == null && !last.listed ? [...columns.slice(0, -1), fresh, last] : [...columns, fresh]);
  }

  // ----- Kartlar -----
  const cardId = (row: TableRow, c: BoardColumn) => `kart:${row.path}|${c.label}`;
  function card(row: TableRow, c: BoardColumn) {
    const can = writable && ctx.editable(row, group);
    const el = h(
      'div',
      { className: 'tv-card tv-row' + (can ? ' movable' : ''), tabIndex: 0, dataset: { note: row.path, focus: cardId(row, c) } },
      ctx.cover(row),
      h('div', { className: 'tv-card-title' }, ctx.fileLink(row)),
      ...fields
        .filter((f) => !['empty', 'list'].includes(valueType(cellValue(row, f))) || (cellValue(row, f) as unknown[] | null)?.length)
        .map((f) => h('div', { className: 'tv-field' }, h('span', { className: 'tv-label' }, f.label), ctx.cell('div', row, f))),
    );
    el.setAttribute('role', 'listitem');
    if (can) {
      const btn = h('button', { className: 'tv-move', type: 'button', title: L('Başka sütuna taşı (Shift+← / →)'), onclick: () => void pick(row, c) }, '⇄');
      btn.setAttribute('aria-label', L`“${row.name}” notunu başka sütuna taşı`);
      el.append(btn);
      dragCard(el, row, c);
    }
    el.addEventListener('keydown', (e) => {
      if (e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
      const [ci, ri] = [columns.indexOf(c), c.rows.indexOf(row)];
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      const go = (to?: TableRow, col?: BoardColumn) => to && col && ctx.focus(cardId(to, col));
      if (e.key === 'Enter') ctx.open(row, false);
      else if (step && e.shiftKey) can && columns[ci + step] && move(row, c, columns[ci + step]);
      else if (e.shiftKey) return;
      else if (step) {
        let i = ci + step;
        while (columns[i] && !columns[i].rows.length) i += step;
        if (columns[i]) go(columns[i].rows[Math.min(ri, columns[i].rows.length - 1)], columns[i]);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') go(c.rows[ri + (e.key === 'ArrowUp' ? -1 : 1)], c);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    return el;
  }

  function dragCard(el: HTMLElement, row: TableRow, from: BoardColumn) {
    draggable(el, () => {
      const scroll = edgeScroller();
      let over: HTMLElement | null = null;
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.style.width = el.offsetWidth + 'px';
      el.classList.add('dragging');
      const at = (x: number, y: number) => {
        const col = document.elementFromPoint(x, y)?.closest<HTMLElement>('.tv-col') ?? null;
        return col && ctx.owns(col) ? col : null;
      };
      return {
        ghost,
        move(x, y) {
          const col = at(x, y);
          if (col !== over) {
            over?.classList.remove('drop');
            (over = col)?.classList.toggle('drop', col?.dataset.group !== from.label);
          }
          scroll.move(x, y, [col?.querySelector<HTMLElement>('.tv-col-list'), (col ?? el).closest<HTMLElement>('.tv-board')]);
        },
        drop(x, y) {
          const label = at(x, y)?.dataset.group;
          const to = columns.find((c) => c.label === label);
          if (to) move(row, from, to);
        },
        end() {
          scroll.stop();
          over?.classList.remove('drop');
          el.classList.remove('dragging');
        },
      };
    });
  }

  const canSave = writable && ctx.persistent;
  const board = h(
    'div',
    { className: 'tv-board', dataset: { keep: 'board' } },
    ...columns.map((c) => {
      const list = h('div', { className: 'tv-col-list', dataset: { keep: 'col:' + c.label } }, ...c.rows.map((row) => card(row, c)));
      list.setAttribute('role', 'list');
      list.setAttribute('aria-label', title(c));
      // i18n-ignore
      const more = canSave && h('button', { className: 'tv-col-menu', type: 'button', title: L('Sütun sırası'), dataset: { focus: 'sütun:' + c.label }, onclick: () => void columnMenu(c) }, '⋯');
      const add =
        writable &&
        h(
          'button',
          {
            className: 'tv-add',
            type: 'button',
            dataset: { focus: 'ekle:' + c.label },
            onclick: () => void ctx.create([{ col: group, value: c.key == null ? null : type === 'list' ? [c.key] : c.key }], title(c)),
          },
          L('+ Yeni not'),
        );
      const col = h(
        'section',
        { className: 'tv-col', dataset: { group: c.label } },
        h('header', { className: 'tv-col-head' }, h('span', { className: 'tv-group-label' + (c.key == null ? ' tv-none' : '') }, title(c)), h('span', { className: 'tv-group-count' }, String(c.rows.length)), more),
        list,
        add,
      );
      return col;
    }),
    // i18n-ignore
    canSave && type !== 'checkbox' && h('button', { className: 'tv-add tv-col-add', type: 'button', dataset: { focus: 'sütun+' }, onclick: () => void addColumn() }, L('+ Sütun')),
  );
  return board;
}
