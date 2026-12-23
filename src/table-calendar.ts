// Tablo bloğunun takvim görünümü: `tarih:` (ve isteğe bağlı `bitiş:`) özelliğine göre ay ızgarası.
import { weekdayNames } from '../shared/daily.js';
import { L } from '../shared/i18n.js';
import { dayEvents, dayNumber, dayParts, dayTitle, hiddenPerDay, monthTitle, monthWeeks, moveEvent, newDay, placeRow, today, weekSegments } from '../shared/table-layouts.js';
import { draggable } from './table-drag';
import type { Change, Column, ViewContext } from './tableview';
import type { TableRow } from './types';
import { h } from './ui';

export type DayEvent = { row: TableRow; index: number | null; start: number; end: number; hasStart: boolean; hasEnd: boolean; time: string; swapped: boolean };
/** Hafta satırında görünen en çok kayıt; kalanlar "+N daha" ile açılır. */
const LANES = 3;

/** Tarihsiz notlar: kapalı bir kutuda listelenir; bir güne sürüklenebilir ya da klavyeyle tarih verilebilir. */
export function undatedTray(ctx: ViewContext, rows: TableRow[], date: Column, drag: (el: HTMLElement, row: TableRow) => void) {
  if (!rows.length) return null;
  const box = h('details', { className: 'tv-undated', open: ctx.state.tray });
  box.addEventListener('toggle', () => (ctx.state.tray = box.open));
  box.append(
    h('summary', { dataset: { focus: 'tarihsiz' } }, L('Tarihsiz'), h('span', { className: 'tv-group-count' }, String(rows.length))),
    h(
      'div',
      { className: 'tv-undated-list' },
      ...rows.map((row) => {
        const can = ctx.editable(row, date);
        const chip = h('div', { className: 'tv-event tv-row' + (can ? ' movable' : ''), tabIndex: 0, dataset: { note: row.path, focus: 'tarihsiz:' + row.path } }, ctx.fileLink(row));
        chip.title = can ? L('Bir güne sürükle ya da T ile bugüne koy') : row.path;
        if (can) drag(chip, row);
        chip.addEventListener('keydown', (e) => {
          if (e.target !== chip || e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === 'Enter') ctx.open(row, false);
          else if (can && e.key.toLowerCase() === 't') void ctx.write(row, placeRow(row, ctx.rows, date, today()) as Change[]);
          else return;
          e.preventDefault();
          e.stopPropagation();
        });
        return chip;
      }),
    ),
  );
  return box;
}

/** İpucu: ad, tarihler ve görünümdeki öteki sütunlar. */
export const eventTitle = (ev: DayEvent, extra = '') =>
  `${ev.row.name}\n${dayTitle(ev.start)}${ev.time ? ' ' + ev.time : ''}${ev.end > ev.start ? ' – ' + dayTitle(ev.end) : ''}${ev.swapped ? '\n' + L('Bitiş tarihi başlangıçtan önce') : ''}${extra}`;

export const canMove = (ctx: ViewContext, ev: DayEvent, date: Column, end: Column | null) =>
  (!ev.hasStart || ctx.editable(ev.row, date)) && (!ev.hasEnd || (!!end && ctx.editable(ev.row, end)));

export function calendarView(ctx: ViewContext, date: Column, end: Column | null, shown: TableRow[]): HTMLElement {
  const { state } = ctx;
  const now = today();
  const { events, undated } = dayEvents(shown, date, end) as { events: DayEvent[]; undated: TableRow[] };
  const month = (state.month ??= { y: dayParts(now).y, m: dayParts(now).m });
  const show = (n: number) => {
    const { y, m } = dayParts(n);
    state.month = { y, m };
  };
  const step = (by: number) => {
    show(dayNumber(month.y, month.m + by, 1));
    state.day = null;
    ctx.redraw();
  };
  const weeks = monthWeeks(month.y, month.m) as number[];
  const inMonth = (n: number) => dayParts(n).m === month.m;
  // Klavyeyle gezilen gün: seçili, yoksa bugün, yoksa ayın ilk günü.
  const first = dayNumber(month.y, month.m, 1);
  const cursor = state.day != null && inMonth(state.day) && dayParts(state.day).y === month.y ? state.day : weeks[0] <= now && now <= weeks.at(-1)! + 6 && inMonth(now) ? now : first;
  const canCreate = date.id === 'prop';
  const create = (n: number) => void (canCreate && ctx.create([{ col: date, value: newDay(ctx.rows, date, n) }], dayTitle(n)));

  // ----- Sürükleme -----
  let turn: ReturnType<typeof setTimeout> | undefined;
  /** `offset`: çok günlü kayıtta tutulan gün ile başlangıç arasındaki fark. */
  function dragTo(el: HTMLElement, span: number, offsetAt: (x: number, y: number) => number, drop: (start: number) => void) {
    draggable(el, (x0, y0) => {
      const offset = offsetAt(x0, y0);
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.removeAttribute('style');
      ghost.style.width = Math.min(el.offsetWidth, 220) + 'px';
      el.classList.add('dragging');
      let nav: Element | null = null;
      let marked: Element[] = [];
      const mark = (days: Element[]) => {
        for (const d of marked) d.classList.remove('drop');
        for (const d of days) d.classList.add('drop');
        marked = days;
      };
      return {
        ghost,
        move(x, y) {
          const day = dayAt(x, y);
          const root = day?.closest('.tv-cal');
          mark(day && root ? Array.from({ length: span }, (_, i) => root.querySelector(`[data-day="${Number(day.dataset.day) - offset + i}"]`)).filter((d) => !!d) : []);
          // Ok düğmesinin üstünde bekleyince ay değişir.
          const btn = document.elementFromPoint(x, y)?.closest<HTMLElement>('.tv-nav button[data-step]') ?? null;
          if (btn === nav) return;
          clearTimeout(turn);
          if ((nav = btn) && ctx.owns(btn!)) turn = setTimeout(() => ((nav = null), btn!.click()), 650);
        },
        drop(x, y) {
          const day = dayAt(x, y);
          if (day) drop(Number(day.dataset.day) - offset);
        },
        end() {
          clearTimeout(turn);
          mark([]);
          el.classList.remove('dragging');
        },
      };
    });
  }
  const dayAt = (x: number, y: number) => {
    const day = document.elementsFromPoint(x, y).find((e) => e.matches('.tv-day[data-day]')) as HTMLElement | undefined;
    return day && ctx.owns(day) ? day : null;
  };
  const shift = (ev: DayEvent, delta: number) => {
    if (!delta) return;
    state.focus = eventId(ev, ev.start + delta);
    void ctx.write(ev.row, moveEvent(ev, date, end, delta) as Change[]);
  };
  // i18n-ignore
  const eventId = (ev: DayEvent, start = ev.start) => `kayıt:${ev.row.path}|${ev.index ?? ''}|${start}`;

  function eventEl(ev: DayEvent, seg: { from: number; to: number; before: boolean; after: boolean }) {
    const can = canMove(ctx, ev, date, end);
    const el = h(
      'div',
      { className: 'tv-event tv-row' + (seg.before ? ' before' : '') + (seg.after ? ' after' : '') + (ev.end > ev.start ? ' span' : '') + (can ? ' movable' : ''), tabIndex: 0, title: eventTitle(ev), dataset: { note: ev.row.path, focus: eventId(ev) } },
      ev.time && !seg.before && h('span', { className: 'tv-event-time' }, ev.time),
      ctx.fileLink(ev.row),
    );
    el.style.gridColumn = `${seg.from + 1} / ${seg.to + 2}`;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `${ev.row.name}, ${dayTitle(ev.start)}${ev.end > ev.start ? ' – ' + dayTitle(ev.end) : ''}`);
    el.addEventListener('click', (e) => e.target === el && ctx.open(ev.row, e.ctrlKey || e.metaKey));
    el.addEventListener('keydown', (e) => {
      if (e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
      const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (e.key === 'Enter') ctx.open(ev.row, false);
      else if (by && e.shiftKey && can) {
        if (!inMonth(ev.start + by)) show(ev.start + by); // Kayıt başka aya geçtiyse o ay gösterilir.
        shift(ev, by);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    if (can) dragTo(el, Math.min(ev.end - ev.start + 1, 42), (x, y) => Math.max(0, Number(dayAt(x, y)?.dataset.day ?? ev.start) - ev.start), (start) => shift(ev, start - ev.start));
    return el;
  }

  function dayEl(n: number, at: number) {
    // i18n-ignore
    const el = h('div', { className: 'tv-day' + (inMonth(n) ? '' : ' other') + (n === now ? ' today' : '') + (at > 4 ? ' weekend' : ''), tabIndex: n === cursor ? 0 : -1, dataset: { day: String(n), focus: 'gün:' + n } });
    el.append(h('span', { className: 'tv-day-num' }, String(dayParts(n).d)));
    el.style.gridColumn = String(at + 1);
    el.setAttribute('role', 'gridcell');
    const busy = events.filter((e) => e.start <= n && e.end >= n).length;
    el.setAttribute('aria-label', dayTitle(n) + (busy ? ', ' + L`${busy} kayıt` : ''));
    if (n === now) el.setAttribute('aria-current', 'date');
    if (canCreate) el.title = L('Bu güne not ekle');
    el.addEventListener('click', () => create(n));
    el.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      const go = (day: number) => {
        state.day = day;
        state.focus = 'gün:' + day; // i18n-ignore
        show(day);
        ctx.redraw();
      };
      if (by) go(n + by);
      else if (e.key === 'PageUp' || e.key === 'PageDown') {
        const { y, m, d } = dayParts(n);
        const to = m + (e.key === 'PageUp' ? -1 : 1);
        go(Math.min(dayNumber(y, to, d), dayNumber(y, to + 1, 1) - 1));
      } else if (e.key === 'Enter' || e.key === ' ') create(n);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    return el;
  }

  const grid = h('div', { className: 'tv-cal-grid' });
  grid.setAttribute('role', 'grid');
  grid.setAttribute('aria-label', monthTitle(month.y, month.m));
  grid.append(h('div', { className: 'tv-cal-head' }, ...weekdayNames().map((d) => h('span', {}, d))));
  for (const week of weeks) {
    const segs = weekSegments(events, week) as { ev: DayEvent; lane: number; from: number; to: number; before: boolean; after: boolean }[];
    const total = Math.max(0, ...segs.map((s) => s.lane + 1));
    const open = state.weeks.has(week);
    const lanes = open ? total : Math.min(total, LANES);
    const hidden = hiddenPerDay(segs, lanes) as number[];
    const el = h('div', { className: 'tv-week' }, ...hidden.map((_, i) => dayEl(week + i, i)));
    el.setAttribute('role', 'row');
    el.style.setProperty('--lanes', String(lanes));
    for (const s of segs) {
      if (s.lane >= lanes) continue;
      const node = eventEl(s.ev, s);
      node.style.gridRow = String(s.lane + 2);
      el.append(node);
    }
    const toggle = (label: string, i: number, tip: string) => {
      const btn = h('button', { className: 'tv-more', type: 'button', title: tip, dataset: { focus: `daha:${week}` } }, label);
      btn.style.gridColumn = String(i + 1);
      btn.style.gridRow = String(lanes + 2);
      btn.setAttribute('aria-expanded', String(open));
      btn.onclick = () => {
        if (!state.weeks.delete(week)) state.weeks.add(week);
        ctx.redraw();
      };
      return btn;
    };
    hidden.forEach((n, i) => n && el.append(toggle(L`+${n} daha`, i, L('Bu haftanın bütün kayıtlarını göster'))));
    if (open && total > LANES) el.append(toggle(L('Daralt@@hafta'), 0, L('Haftayı daralt')));
    grid.append(el);
  }

  const nav = (label: string, by: number, title: string) => {
    const b = h('button', { type: 'button', title, dataset: { step: String(by), focus: 'ay' + by }, onclick: () => step(by) }, label);
    b.setAttribute('aria-label', title);
    return b;
  };
  return h(
    'div',
    { className: 'tv-cal' },
    h(
      'div',
      { className: 'tv-nav' },
      nav('‹', -1, L('Önceki ay')),
      // i18n-ignore
      h('button', { type: 'button', dataset: { focus: 'bugün' }, onclick: () => ((state.month = null), (state.day = now), ctx.redraw()) }, L('Bugün')),
      nav('›', 1, L('Sonraki ay')),
      h('span', { className: 'tv-nav-title' }, monthTitle(month.y, month.m)),
    ),
    grid,
    undatedTray(ctx, undated, date, (el, row) => dragTo(el, 1, () => 0, (n) => void ctx.write(row, placeRow(row, ctx.rows, date, n) as Change[]))),
  );
}
