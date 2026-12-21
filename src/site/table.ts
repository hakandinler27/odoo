// ```tablo bloklarının durağan (salt okunur) çıktısı. Satır seçimi, filtre, sıralama ve gruplama uygulamadakiyle
// aynı mantığı kullanır (shared/table-view.js); çıktıdaki sınıflar da aynıdır, böylece stiller ortak kalır.
import { cellValue, columnType, formatDate, parseSpec, runTable, valueType, type resolveColumn } from '../../shared/table-view.js';
import { escapeHtml as esc } from '../../shared/site.js';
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
}

const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 6 });
const WIKI_RE = /^\[\[([^\[\]]+)\]\]$/;

export async function tableHtml(source: string, site: TableSite): Promise<string> {
  const { spec, errors } = parseSpec(source);
  if (errors.length) {
    return (
      `<div class="tv-error"><div class="tv-error-title">Tablo tanımı okunamadı</div>` +
      `<ul class="tv-error-list">${errors.map((e: string) => `<li>${esc(e)}</li>`).join('')}</ul></div>`
    );
  }
  const columns: Column[] = spec.columns;
  const counts =
    [...columns, ...spec.sort.map((s: { col: Column }) => s.col), spec.group].some((c) => c?.id === 'links' || c?.id === 'backlinks') ||
    /ba[gğ]lant[ıi]lar|links/i.test(spec.filterText);
  const rows = await site.rows(spec.source, counts);
  const res = runTable(spec, rows);
  const groups = res.groups as Group[];
  if (!res.shown) return `<div class="tv-empty">Eşleşen not yok.</div>`;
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
    `<span class="tv-group-label">${esc(g.key == null ? 'Değer yok' : g.label)}</span><span class="tv-group-count">${g.rows.length}</span>`;
  const rest = columns.filter((c) => c.id !== 'file');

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
    return `<div class="tv-scroll"><table class="tv-table"><thead><tr>${head}</tr></thead>${bodies}</table></div>`;
  }
  const list = (items: TableRow[]) =>
    `<ul class="tv-list">${items
      .map(
        (row) =>
          `<li class="tv-row">${site.noteLink(row.path, row.name, 'tv-file')}<span class="tv-fields">` +
          `${rest.map((c) => `<span class="tv-field" title="${esc(c.label)}">${cell('span', row, c)}</span>`).join('')}</span></li>`,
      )
      .join('')}</ul>`;
  const cards = (items: TableRow[]) =>
    `<div class="tv-cards">${items
      .map(
        (row) =>
          `<div class="tv-card tv-row"><div class="tv-card-title">${site.noteLink(row.path, row.name, 'tv-file')}</div>` +
          `${rest.map((c) => `<div class="tv-field"><span class="tv-label">${esc(c.label)}</span>${cell('div', row, c)}</div>`).join('')}</div>`,
      )
      .join('')}</div>`;
  const make = spec.view === 'liste' ? list : cards;
  return `<div class="tv-groups">${groups
    .map((g) => `<div class="tv-group">${spec.group ? `<div class="tv-group-head">${groupHead(g)}</div>` : ''}${make(g.rows)}</div>`)
    .join('')}</div>`;
}
