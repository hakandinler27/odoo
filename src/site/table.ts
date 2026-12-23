// ```tablo bloklarının durağan (salt okunur) çıktısı. Satır seçimi, filtre, sıralama ve gruplama uygulamadakiyle
// aynı mantığı kullanır (shared/table-view.js); çıktıdaki sınıflar da aynıdır, böylece stiller ortak kalır.
import { weekdayNames } from '../../shared/daily.js';
import { L, lang, locale } from '../../shared/i18n.js';
import { boardColumns, coverTarget, dayEvents, dayParts, dayText, emptyLabel, eventMonths, fitZoom, monthTitle, monthWeeks, timelineRange, timelineTicks, today, viewColumns, weekSegments } from '../../shared/table-layouts.js';
import { cellValue, columnType, formatDate, keyName, parseSpec, runTable, specLang, summarize, summaryLabels, valueType, type resolveColumn } from '../../shared/table-view.js';
import { escapeHtml as esc } from '../../shared/site.js';
import type { DayEvent } from '../table-calendar';
import type { PropValue, TableRow } from '../types';

type Column = ReturnType<typeof resolveColumn>;
type ColType = ReturnType<typeof columnType>;
type Group = { key: unknown; label: string; rows: TableRow[] };

export interface TableSite {
  /** Sorguya uyan satırlar; yalnız dışa aktarılan notlar. */
  rows(query: string, counts: boolean): Promise<TableRow[]>;
  /** Notun sayfasına bağlantı HTML'i. */
  noteLink(path: string, text: string, cls: string): string;
  /** Özellik değerindeki `[[bağlantı]]`: sitede varsa bağlantı, yoksa soluk metin. */
  wikiLink(inner: string, from: string): string;
  /** Kapak görselinin adresi; yoksa (ya da sitede yüklenmeyecekse) null. */
  image?(target: string, from: string): string | null;
}

/** Durağan takvimde çizilen en çok ay; kalan kayıtlar altında listelenir. */
const MAX_MONTHS = 12;

const number = new Intl.NumberFormat(locale(), { maximumFractionDigits: 6 });
const WIKI_RE = /^\[\[([^\[\]]+)\]\]$/;

export async function tableHtml(source: string, site: TableSite): Promise<string> {
  const { spec, errors } = parseSpec(source);
  if (errors.length) {
    return (
      `<div class="tv-error"><div class="tv-error-title">${L('Tablo tanımı okunamadı')}</div>` +
      `<ul class="tv-error-list">${errors.map((e: string) => `<li>${esc(e)}</li>`).join('')}</ul></div>`
    );
  }
  const columns: Column[] = spec.columns;
  const counts =
    [...columns, ...spec.sort.map((s: { col: Column }) => s.col), spec.group].some((c) => c?.id === 'links' || c?.id === 'backlinks') ||
    /ba[gğ]lant[ıi]lar|links/i.test(spec.filterText);
  const rows = await site.rows(spec.source, counts);
  const board = spec.view === 'pano';
  const auto = viewColumns(spec, spec.view, rows) as { group: Column | null; date: Column | null; end: Column | null };
  const res = runTable(board ? { ...spec, group: null } : spec, rows);
  const groups = res.groups as Group[];
  if (!res.shown && !(board && spec.groups.length && auto.group)) return `<div class="tv-empty">${L('Eşleşen not yok.')}</div>`;
  const types = new Map<Column, ColType>(columns.map((c) => [c, columnType(rows, c)]));

  const text = (value: string | number | boolean, from: string) => {
    const wiki = WIKI_RE.exec(String(value));
    return wiki ? site.wikiLink(wiki[1], from) : esc(String(value));
  };
  const content = (row: TableRow, col: Column): string => {
    if (col.id === 'file') return site.noteLink(row.path, row.name, 'tv-file');
    const type = types.get(col)!;
    const value = cellValue(row, col) as PropValue;
    const kind = valueType(value);
    if (type === 'checkbox' || kind === 'checkbox') return `<input type="checkbox" class="tv-check" disabled${value === true ? ' checked' : ''}>`;
    if (kind === 'empty' || (Array.isArray(value) && !value.length)) return '';
    if (Array.isArray(value)) return `<span class="tv-chips">${value.map((v) => `<span class="tv-chip">${text(v, row.path)}</span>`).join('')}</span>`;
    if (type === 'datetime' && typeof value === 'number') return `<span class="tv-date">${esc(formatDate(value, false))}</span>`;
    if (kind === 'date') return `<span class="tv-date">${esc(formatDate(value))}</span>`;
    if (typeof value === 'number') return esc(number.format(value));
    return text(value as string | boolean, row.path);
  };
  const cell = (tag: string, row: TableRow, col: Column) =>
    `<${tag} class="tv-cell${types.get(col) === 'number' ? ' tv-num' : ''}">${content(row, col)}</${tag}>`;
  const groupHead = (g: Group) =>
    `<span class="tv-group-label">${esc(g.key == null ? emptyLabel() : g.label)}</span><span class="tv-group-count">${g.rows.length}</span>`;
  const rest = columns.filter((c) => c.id !== 'file');
  const cover = (row: TableRow) => {
    const target = spec.cover && coverTarget(cellValue(row, spec.cover));
    const url = target && site.image?.(target, row.path);
    return url ? `<img class="tv-cover" alt="" src="${esc(url)}">` : '';
  };
  const card = (row: TableRow, fields: Column[]) =>
    `<div class="tv-card tv-row">${cover(row)}<div class="tv-card-title">${site.noteLink(row.path, row.name, 'tv-file')}</div>` +
    `${fields.map((c) => `<div class="tv-field"><span class="tv-label">${esc(c.label)}</span>${cell('div', row, c)}</div>`).join('')}</div>`;
  const missing = (key: 'group' | 'date') => `<div class="tv-empty">${L`Bu görünüm için “${keyName(key, specLang(source, lang()))}:” satırı gerekir.`}</div>`;

  if (board) {
    const by = auto.group;
    if (!by) return missing('group');
    const cols = boardColumns(runTable({ ...spec, group: by, limit: 0 } as any, rows).groups, spec.groups, columnType(rows, by)) as Group[];
    const fields = rest.filter((c) => !(c.id === by.id && c.key === by.key));
    const filled = (row: TableRow) => fields.filter((c) => content(row, c));
    return `<div class="tv-board tv-static">${cols
      .map((c) => {
        const mine = groups[0].rows.filter((row) => c.rows.includes(row));
        const head = groupHead({ ...c, rows: mine });
        return `<section class="tv-col"><header class="tv-col-head">${head}</header><div class="tv-col-list">${mine.map((row) => card(row, filled(row))).join('')}</div></section>`;
      })
      .join('')}</div>`;
  }

  if (spec.view === 'takvim' || spec.view === 'zaman') {
    const { date, end } = auto;
    if (!date) return missing('date');
    const all = [...new Set(groups.flatMap((g) => g.rows))];
    const { events, undated } = dayEvents(all, date, end) as { events: DayEvent[]; undated: TableRow[] };
    const link = (row: TableRow) => site.noteLink(row.path, row.name, 'tv-file');
    const span = (e: DayEvent) => dayText(e.start) + (e.end > e.start ? ' – ' + dayText(e.end) : '');
    const loose = undated.length ? `<div class="tv-undated"><b>${L('Tarihsiz')}</b> ${undated.map(link).join(', ')}</div>` : '';
    if (!events.length) return `<div class="tv-empty">${L('Tarihi olan not yok.')}</div>${loose}`;
    if (spec.view === 'takvim') return calendar(events) + loose;
    return timeline(events) + loose;

    function calendar(list: DayEvent[]) {
      const months = eventMonths(list, today(), MAX_MONTHS) as { y: number; m: number }[];
      const drawn = new Set<DayEvent>();
      const html = months.map(({ y, m }) => {
        const weeks = (monthWeeks(y, m) as number[]).map((week) => {
          const segs = weekSegments(list, week) as { ev: DayEvent; lane: number; from: number; to: number; before: boolean; after: boolean }[];
          const lanes = Math.max(0, ...segs.map((s) => s.lane + 1));
          const days = Array.from({ length: 7 }, (_, i) => {
            const p = dayParts(week + i);
            return `<div class="tv-day${p.m === m ? '' : ' other'}${i > 4 ? ' weekend' : ''}" style="grid-column:${i + 1}"><span class="tv-day-num">${p.d}</span></div>`;
          }).join('');
          const items = segs.map((s) => {
            drawn.add(s.ev);
            const time = s.ev.time && !s.before ? `<span class="tv-event-time">${esc(s.ev.time)}</span>` : '';
            const cls = 'tv-event' + (s.before ? ' before' : '') + (s.after ? ' after' : '') + (s.ev.end > s.ev.start ? ' span' : '');
            return `<div class="${cls}" style="grid-column:${s.from + 1} / ${s.to + 2};grid-row:${s.lane + 2}">${time}${link(s.ev.row)}</div>`;
          }).join('');
          return `<div class="tv-week" style="--lanes:${lanes}">${days}${items}</div>`;
        }).join('');
        return `<div class="tv-cal"><div class="tv-nav-title">${monthTitle(y, m)}</div><div class="tv-cal-grid"><div class="tv-cal-head">${weekdayNames().map((d) => `<span>${d}</span>`).join('')}</div>${weeks}</div></div>`;
      }).join('');
      const others = list.filter((e) => !drawn.has(e)).sort((a, b) => a.start - b.start);
      const tail = others.length ? `<div class="tv-undated"><b>${L('Diğer tarihler')}</b> ${others.map((e) => `${span(e)}: ${link(e.row)}`).join(', ')}</div>` : '';
      return `<div class="tv-static">${html}</div>${tail}`;
    }

    /** Bütün aralık sayfa genişliğine sığdırılır (konumlar yüzde olarak). */
    function timeline(list: DayEvent[]) {
      const days = Math.max(...list.map((e) => e.end)) - Math.min(...list.map((e) => e.start)) + 1;
      const pad = Math.max(1, Math.round(days * 0.03));
      const { from, to } = timelineRange(list, { pad, min: 14, max: Infinity, center: 0 }) as { from: number; to: number };
      const total = to - from + 1;
      // i18n-ignore
      const zoom = fitZoom(total) as 'gün' | 'hafta' | 'ay' | 'yıl';
      const ticks = timelineTicks(from, to, zoom) as { top: { from: number; to: number; label: string }[]; bottom: { from: number; to: number; label: string }[] };
      const pos = (a: number, b: number) => `left:${(((a - from) / total) * 100).toFixed(3)}%;width:${(((b - a + 1) / total) * 100).toFixed(3)}%`;
      // Sığmayan etiket yazılmaz; çok uzun aralıkta alt sıra seyrekleşir.
      const tick = (min: number) => (t: { from: number; to: number; label: string }) => `<div class="tv-tick" style="${pos(t.from, t.to)}"><span>${(t.to - t.from + 1) / total >= min ? esc(t.label) : ''}</span></div>`;
      const lines = ticks.bottom.length <= 80 ? ticks.bottom.map((t) => `<i style="${pos(t.from, t.from)}"></i>`).join('') : '';
      const body = groups
        .map((g) => {
          const mine = list.filter((e) => g.rows.includes(e.row));
          const order = [...new Set((spec.sort.length ? mine : [...mine].sort((a, b) => a.start - b.start || a.end - b.end)).map((e) => e.row))];
          if (!order.length) return '';
          const title = spec.group ? `<div class="tv-tl-group"><div class="tv-tl-group-label">${groupHead({ ...g, rows: order })}</div></div>` : '';
          return title + order.map((row) => {
            const own = mine.filter((e) => e.row === row);
            const bars = own.map((e) => `<div class="tv-bar" style="${pos(e.start, e.end)}"></div>`).join('');
            return `<div class="tv-tl-row"><div class="tv-tl-label">${link(row)}<span class="tv-tl-dates">${own.map(span).join(', ')}</span></div><div class="tv-tl-track">${bars}</div></div>`;
          }).join('');
        })
        .join('');
      const head = `${ticks.top.length ? `<div class="tv-tl-top">${ticks.top.map(tick(0.09)).join('')}</div>` : ''}<div class="tv-tl-bottom">${ticks.bottom.map(tick(0.02)).join('')}</div>`;
      return `<div class="tv-tl-scroll tv-static"><div class="tv-tl"><div class="tv-tl-head"><div class="tv-tl-corner"></div><div class="tv-tl-ticks">${head}</div></div><div class="tv-tl-body"><div class="tv-tl-lines">${lines}</div>${body}</div></div></div>`;
    }
  }

  if (spec.view === 'tablo') {
    const first = (spec.sort as { col: Column; desc: boolean }[])[0];
    const head = columns
      .map((col) => {
        const sorted = first && first.col.id === col.id && (col.id !== 'prop' || first.col.key === col.key);
        const cls = 'tv-th' + (types.get(col) === 'number' ? ' tv-num' : '') + (sorted ? (first.desc ? ' sorted-desc' : ' sorted-asc') : '');
        return `<th class="${cls}">${esc(col.label)}</th>`;
      })
      .join('');
    const bodies = groups
      .map((g) => {
        const title = spec.group ? `<tr class="tv-group-head"><th colspan="${columns.length}">${groupHead(g)}</th></tr>` : '';
        return `<tbody class="tv-group">${title}${g.rows.map((row) => `<tr class="tv-row">${columns.map((c) => cell('td', row, c)).join('')}</tr>`).join('')}</tbody>`;
      })
      .join('');
    const unique = [...new Set(groups.flatMap((g) => g.rows))];
    const sums = columns.map((col) => {
      const items = (spec.summary as { col: Column; fn: keyof ReturnType<typeof summaryLabels> }[]).filter((s) => s.col === col).map((s) => {
        const value = summarize(unique, col, s.fn);
        const shown = value == null ? '—' : s.fn === 'count' || (typeof value === 'number' && types.get(col) !== 'datetime') ? number.format(value as number) : formatDate(value, false);
        return `<div><span class="tv-label">${summaryLabels()[s.fn]}</span> <b>${esc(shown)}</b></div>`;
      });
      return `<td${types.get(col) === 'number' ? ' class="tv-num"' : ''}>${items.join('')}</td>`;
    });
    const foot = spec.summary.length ? `<tfoot><tr class="tv-summary">${sums.join('')}</tr></tfoot>` : '';
    return `<div class="tv-scroll"><table class="tv-table"><thead><tr>${head}</tr></thead>${bodies}${foot}</table></div>`;
  }
  const list = (items: TableRow[]) =>
    `<ul class="tv-list">${items
      .map(
        (row) =>
          `<li class="tv-row">${site.noteLink(row.path, row.name, 'tv-file')}<span class="tv-fields">` +
          `${rest.map((c) => `<span class="tv-field" title="${esc(c.label)}">${cell('span', row, c)}</span>`).join('')}</span></li>`,
      )
      .join('')}</ul>`;
  const cards = (items: TableRow[]) => `<div class="tv-cards">${items.map((row) => card(row, rest)).join('')}</div>`;
  const make = spec.view === 'liste' ? list : cards;
  return `<div class="tv-groups">${groups
    .map((g) => `<div class="tv-group">${spec.group ? `<div class="tv-group-head">${groupHead(g)}</div>` : ''}${make(g.rows)}</div>`)
    .join('')}</div>`;
}
