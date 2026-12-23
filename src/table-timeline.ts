// Tablo bloğunun zaman görünümü (Gantt): her not bir satır, `tarih:` – `bitiş:` arası bir çubuk.
// Çubuk sürüklenince kaydırılır, uçlarından çekilince uzar / kısalır; tarihler notlara yazılır.
import { L } from '../shared/i18n.js';
import { dayEvents, dayShort, dayTitle, emptyLabel, moveEvent, newDay, placeRow, resizeEvent, timelineRange, timelineTicks, today, ZOOM } from '../shared/table-layouts.js';
import { canMove, type DayEvent, eventTitle, undatedTray } from './table-calendar';
import { draggable, edgeScroller } from './table-drag';
import type { Change, Column, ViewContext } from './tableview';
import type { TableRow } from './types';
import { h } from './ui';

type Zoom = 'gün' | 'hafta' | 'ay'; // i18n-ignore
type Edge = 'start' | 'end';
const ZOOMS: [Zoom, string][] = [['gün', L('Gün')], ['hafta', L('Hafta')], ['ay', L('Ay')]]; // i18n-ignore

export function timelineView(ctx: ViewContext, date: Column, end: Column | null, groups: { key: unknown; label: string; rows: TableRow[] }[], sorted: boolean): HTMLElement {
  const { state } = ctx;
  const now = today();
  const zoom = (state.zoom ?? ctx.spec.zoom) as Zoom;
  const { px, max } = ZOOM[zoom];
  const shown = [...new Set(groups.flatMap((g) => g.rows))];
  const { events, undated } = dayEvents(shown, date, end) as { events: DayEvent[]; undated: TableRow[] };
  // İlk açılışta bugün görünür; bütün kayıtlar bugünden uzaksa en yakındaki.
  const near = events.reduce<number | null>((best, e) => {
    const at = e.start <= now && e.end >= now ? now : Math.abs(e.start - now) < Math.abs(e.end - now) ? e.start : e.end;
    return best == null || Math.abs(at - now) < Math.abs(best - now) ? at : best;
  }, null);
  const center = state.center ?? near ?? now;
  // i18n-ignore
  const range = timelineRange(events, { pad: zoom === 'gün' ? 7 : zoom === 'hafta' ? 21 : 60, min: Math.ceil(1100 / px), max, center }) as { from: number; to: number; clipped: boolean };
  const { from, to } = range;
  const width = (to - from + 1) * px;
  const x = (day: number) => (day - from) * px;

  const scroller = h('div', { className: 'tv-tl-scroll', tabIndex: -1 });
  const labelW = () => scroller.querySelector<HTMLElement>('.tv-tl-corner')?.offsetWidth ?? 0;
  const dayAt = (clientX: number) => from + Math.floor((clientX - scroller.getBoundingClientRect().left - labelW() + scroller.scrollLeft) / px);
  const viewDays = () => Math.max(1, (scroller.clientWidth - labelW()) / px);
  /** Günü görünür alanın `at` oranına getirir; çizilen aralığın dışındaysa aralık kayar. */
  function goTo(day: number, at = 0.4) {
    if (range.clipped && (day < from + viewDays() / 2 || day > to - viewDays() / 2)) {
      state.center = Math.round(day);
      state.left = day - viewDays() * at;
      return ctx.redraw();
    }
    scroller.scrollTo({ left: x(day) - viewDays() * px * at, behavior: 'smooth' });
  }
  const visibleCenter = () => from + scroller.scrollLeft / px + viewDays() / 2;

  // ----- Çubuklar -----
  // i18n-ignore
  const eventId = (ev: DayEvent) => `çubuk:${ev.row.path}|${ev.index ?? ''}`;
  const dates = (a: number, b: number) => (a === b ? dayShort(a) : `${dayShort(a)} – ${dayShort(b)}`);

  function write(ev: DayEvent, changes: Change[]) {
    if (!changes.length) return;
    state.focus = eventId(ev);
    void ctx.write(ev.row, changes);
  }
  function bar(ev: DayEvent) {
    const can = canMove(ctx, ev, date, end);
    // Uçlar ancak iki tarih de yazılabiliyorsa çekilir (bitişi olmayan nota bitiş eklenir).
    const sizable = !!end && ev.index == null && ctx.editable(ev.row, end) && ctx.editable(ev.row, date);
    const w = (ev.end - ev.start + 1) * px;
    const text = h('span', { className: 'tv-bar-text' }, w > 84 ? dates(ev.start, ev.end) : '');
    const el = h('div', { className: 'tv-bar' + (can ? ' movable' : '') + (ev.swapped ? ' swapped' : ''), tabIndex: 0, title: eventTitle(ev, sizable ? '\n' + L('Uçlarından çekerek uzat') : ''), dataset: { focus: eventId(ev) } }, text);
    const place = (a: number, b: number) => {
      el.style.left = x(a) + 'px';
      el.style.width = Math.max((b - a + 1) * px, 6) + 'px';
    };
    place(ev.start, ev.end);
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `${ev.row.name}, ${dayTitle(ev.start)}${ev.end > ev.start ? ' – ' + dayTitle(ev.end) : ''}`);
    el.addEventListener('click', (e) => ctx.open(ev.row, e.ctrlKey || e.metaKey));
    el.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey) return;
      const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (e.key === 'Enter' && !e.altKey) ctx.open(ev.row, false);
      else if (by && e.shiftKey && e.altKey) sizable && write(ev, resizeEvent(ev, ctx.rows, date, end, 'end', ev.end + by) as Change[]);
      else if (by && e.shiftKey) can && write(ev, moveEvent(ev, date, end, by) as Change[]);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });

    /** Çubuk yerinde oynatılır; altındaki balon yeni tarihleri gösterir. */
    const dragBar = (source: HTMLElement, edge: Edge | null) =>
      draggable(source, (x0) => {
        const grabbed = (x0 - scroller.getBoundingClientRect().left + scroller.scrollLeft) / px;
        const scroll = edgeScroller();
        const tip = h('div', { className: 'tv-bar-tip' });
        el.append(tip);
        el.classList.add('dragging');
        let last = x0;
        const next = (cx: number) => {
          const delta = Math.round((cx - scroller.getBoundingClientRect().left + scroller.scrollLeft) / px - grabbed);
          if (!edge) return { delta, a: ev.start + delta, b: ev.end + delta };
          return { delta, a: edge === 'start' ? Math.min(ev.start + delta, ev.end) : ev.start, b: edge === 'end' ? Math.max(ev.end + delta, ev.start) : ev.end };
        };
        const show = () => {
          const { a, b } = next(last);
          place(a, b);
          tip.style.left = Math.max(0, scroller.scrollLeft - x(a)) + 'px'; // Çubuğun başı görünmüyorsa balon görünür kısımda durur.
          tip.textContent = b > a ? L`${dates(a, b)} (${b - a + 1} gün)` : dates(a, b);
        };
        scroller.addEventListener('scroll', show);
        let done = false;
        return {
          move(cx, cy) {
            last = cx;
            show();
            scroll.move(cx, cy, [scroller]);
          },
          drop(cx) {
            const { delta, a, b } = next(cx);
            done = !!delta;
            if (delta) write(ev, (edge ? resizeEvent(ev, ctx.rows, date, end, edge, edge === 'start' ? a : b) : moveEvent(ev, date, end, delta)) as Change[]);
          },
          end() {
            scroll.stop();
            scroller.removeEventListener('scroll', show);
            tip.remove();
            el.classList.remove('dragging');
            // `end` bırakmadan önce çağrılır; yazılmadıysa (Esc) çubuk eski yerine döner.
            queueMicrotask(() => !done && place(ev.start, ev.end));
          },
        };
      });
    if (sizable) {
      for (const edge of ['start', 'end'] as Edge[]) {
        const grip = h('span', { className: 'tv-grip ' + edge });
        el.append(grip);
        dragBar(grip, edge);
      }
    }
    if (can) dragBar(el, null);
    return el;
  }

  // ----- Satırlar -----
  /** Çubuğu görünür alanın dışında kalan satırlarda, tarihe götüren ok. */
  const jumps: { jump: HTMLElement; list: DayEvent[] }[] = [];
  const markJumps = () => {
    const left = from + scroller.scrollLeft / px;
    const right = left + viewDays();
    for (const { jump, list } of jumps) {
      jump.hidden = list.some((e) => e.end + 1 > left && e.start < right);
      if (!jump.hidden) jump.textContent = list[0].start >= right ? '→' : '←';
    }
  };
  const line = (row: TableRow, list: DayEvent[]) => {
    const track = h('div', { className: 'tv-tl-track' });
    for (const e of list) if (e.end >= from && e.start <= to) track.append(bar(e));
    const jump = h('button', { className: 'tv-tl-jump', type: 'button', title: L`Tarihe git: ${dayTitle(list[0].start)}`, hidden: true, onclick: () => goTo(list[0].start) });
    jumps.push({ jump, list });
    return h('div', { className: 'tv-tl-row tv-row', dataset: { note: row.path } }, h('div', { className: 'tv-tl-label' }, ctx.fileLink(row), jump), track);
  };
  const ticks = timelineTicks(from, to, zoom) as { top: Tick[]; bottom: Tick[] };
  type Tick = { from: number; to: number; label: string; weekend?: boolean };
  const tick = (t: Tick) => {
    // i18n-ignore
    const el = h('div', { className: 'tv-tick' + (t.weekend ? ' weekend' : '') + (zoom === 'gün' && t.from === now ? ' today' : '') }, h('span', {}, (t.to - t.from + 1) * px > 15 ? t.label : ''));
    el.style.left = x(t.from) + 'px';
    el.style.width = (t.to - t.from + 1) * px + 'px';
    return el;
  };
  const gridLines = h('div', { className: 'tv-tl-lines' }, ...ticks.bottom.map((t) => {
    const el = h('i', { className: t.weekend ? 'weekend' : '' });
    el.style.left = x(t.from) + 'px';
    if (t.weekend) el.style.width = px + 'px';
    return el;
  }));
  if (now >= from && now <= to) {
    const mark = h('b', {});
    mark.style.left = x(now) + px / 2 + 'px';
    gridLines.append(mark);
  }
  const body = h('div', { className: 'tv-tl-body' }, gridLines);
  for (const g of groups) {
    const mine = events.filter((e) => g.rows.includes(e.row));
    const order = [...new Set((sorted ? mine : [...mine].sort((a, b) => a.start - b.start || a.end - b.end)).map((e) => e.row))];
    if (!order.length) continue;
    if (ctx.spec.group) {
      body.append(h('div', { className: 'tv-tl-group' }, h('div', { className: 'tv-tl-group-label' }, h('span', { className: 'tv-group-label' }, g.key == null ? emptyLabel() : g.label), h('span', { className: 'tv-group-count' }, String(order.length)))));
    }
    for (const row of order) body.append(line(row, mine.filter((e) => e.row === row)));
  }
  if (!events.length) body.append(h('div', { className: 'tv-tl-empty' }, L('Tarihi olan not yok.')));
  const inner = h(
    'div',
    { className: 'tv-tl' },
    h(
      'div',
      { className: 'tv-tl-head' },
      h('div', { className: 'tv-tl-corner' }),
      h('div', { className: 'tv-tl-ticks' }, h('div', { className: 'tv-tl-top' }, ...ticks.top.map(tick)), h('div', { className: 'tv-tl-bottom' }, ...ticks.bottom.map(tick))),
    ),
    body,
  );
  inner.style.setProperty('--w', width + 'px');
  scroller.append(inner);

  // Kaydırma konumu gün olarak saklanır; yeniden çizimde ve ölçek değişince aynı yer görünür. Yerleşim belli olunca uygulanır.
  let ready = false;
  const settle = new ResizeObserver(() => {
    if (!scroller.clientWidth) return;
    settle.disconnect();
    // İlk açılış: bütün kayıtlar sığıyorsa hepsi ortalanır, sığmıyorsa bugün (ya da en yakın kayıt) görünür.
    const [a, b] = [Math.min(...events.map((e) => e.start)), Math.max(...events.map((e) => e.end)) + 1];
    const start = events.length && b - a <= viewDays() ? (a + b - viewDays()) / 2 : center - viewDays() * 0.4;
    const left = state.mid != null ? state.mid - viewDays() / 2 : (state.left ?? start);
    scroller.scrollLeft = (left - from) * px;
    state.mid = null;
    ready = true;
    markJumps();
  });
  settle.observe(scroller);
  scroller.addEventListener('scroll', () => {
    if (!ready || !scroller.isConnected) return;
    state.left = from + scroller.scrollLeft / px;
    markJumps();
  });

  const setZoom = (z: Zoom) => {
    if (z === zoom) return;
    state.mid = visibleCenter();
    if (range.clipped) state.center = Math.round(state.mid);
    if (ctx.save({ zoom: z })) return;
    state.zoom = z;
    ctx.redraw();
  };
  const page = (dir: number) => goTo(visibleCenter() + dir * viewDays() * 0.8, 0.5);
  const btn = (label: string, title: string, run: () => void) => {
    const b = h('button', { type: 'button', title, dataset: { focus: 'zaman:' + title }, onclick: run }, label);
    b.setAttribute('aria-label', title);
    return b;
  };
  return h(
    'div',
    { className: 'tv-time' },
    h(
      'div',
      { className: 'tv-nav' },
      btn('‹', L('Geri@@zaman'), () => page(-1)),
      btn(L('Bugün'), L('Bugüne git'), () => goTo(now)),
      btn('›', L('İleri@@zaman'), () => page(1)),
      h(
        'div',
        { className: 'tv-views tv-zoom' },
        ...ZOOMS.map(([z, label]) => {
          // i18n-ignore
          const b = h('button', { className: 'tv-view-btn' + (z === zoom ? ' active' : ''), type: 'button', dataset: { zoom: z, focus: 'ölçek:' + z }, onclick: () => setZoom(z) }, label);
          b.setAttribute('aria-pressed', String(z === zoom));
          return b;
        }),
      ),
      date.id === 'prop' && h('button', { className: 'tv-add', type: 'button', dataset: { focus: 'zaman+' }, onclick: () => void ctx.create([{ col: date, value: newDay(ctx.rows, date, now) }], dayTitle(now)) }, L('+ Yeni not')),
    ),
    scroller,
    undatedTray(ctx, undated, date, (el, row) =>
      draggable(el, () => {
        const ghost = el.cloneNode(true) as HTMLElement;
        const tip = h('span', { className: 'tv-event-time' });
        ghost.append(tip);
        const scroll = edgeScroller();
        const at = (cx: number, cy: number) => {
          const over = document.elementFromPoint(cx, cy)?.closest<HTMLElement>('.tv-tl-scroll');
          return over === scroller && cx > scroller.getBoundingClientRect().left + labelW() ? dayAt(cx) : null;
        };
        el.classList.add('dragging');
        return {
          ghost,
          move(cx, cy) {
            const day = at(cx, cy);
            tip.textContent = day == null ? '' : dayShort(day);
            scroller.classList.toggle('drop', day != null);
            scroll.move(cx, cy, [scroller]);
          },
          drop(cx, cy) {
            const day = at(cx, cy);
            if (day != null) void ctx.write(row, placeRow(row, ctx.rows, date, day) as Change[]);
          },
          end() {
            scroll.stop();
            scroller.classList.remove('drop');
            el.classList.remove('dragging');
          },
        };
      }),
    ),
  );
}
