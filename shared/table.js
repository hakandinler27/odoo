// Markdown tabloları için yan etkisiz ayrıştırma / yazma mantığı (canlı önizlemede yerinde düzenleme).

/**
 * @typedef {'' | 'left' | 'center' | 'right'} Align
 * @typedef {{ head: string[], align: Align[], rows: string[][] }} Table
 */

/**
 * Bir tablo satırını hücrelere böler. `\|` ve `[[a|b]]` içindeki çizgiler ayırıcı sayılmaz;
 * hücre metninde çizgi kaçışsız (`|`) tutulur.
 * @param {string} line
 * @returns {string[]}
 */
export function splitRow(line) {
  const cells = [];
  let cell = '';
  let depth = 0;
  const text = line.trim();
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && text[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (text.startsWith('[[', i)) {
      depth++;
      cell += '[[';
      i++;
    } else if (text.startsWith(']]', i) && depth) {
      depth--;
      cell += ']]';
      i++;
    } else if (ch === '|' && !depth) {
      cells.push(cell);
      cell = '';
    } else cell += ch;
  }
  cells.push(cell);
  if (text.startsWith('|')) cells.shift();
  if (text.endsWith('|') && !text.endsWith('\\|')) cells.pop();
  return cells.map((c) => c.trim());
}

const DELIM_RE = /^:?-+:?$/;

/** Hizalama satırındaki bir hücre (`:--`, `:-:`, `--:`, `---`). @returns {Align} */
function alignOf(cell) {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  return left && right ? 'center' : right ? 'right' : left ? 'left' : '';
}

/**
 * Markdown tablosunu ayrıştırır; ikinci satır hizalama satırı değilse null döner.
 * Satırlar başlığın sütun sayısına tamamlanır (fazla hücreler atılır).
 * @param {string} source
 * @returns {Table | null}
 */
export function parseTable(source) {
  const lines = source.split('\n').filter((l) => l.trim());
  if (lines.length < 2) return null;
  const head = splitRow(lines[0]);
  const delim = splitRow(lines[1]);
  if (!head.length || !delim.length || !delim.every((c) => DELIM_RE.test(c))) return null;
  const n = head.length;
  const fit = (cells) => Array.from({ length: n }, (_, i) => cells[i] ?? '');
  return {
    head,
    align: fit(delim).map(alignOf),
    rows: lines.slice(2).map((l) => fit(splitRow(l))),
  };
}

/** Hücre metnini tablo satırına yazılabilir hale getirir: satır sonları boşluk olur, `|` kaçışlanır. */
export function escapeCell(text) {
  return String(text ?? '')
    .replace(/\s*\r?\n\s*/g, ' ')
    .trim()
    .replace(/\\?\|/g, '\\|');
}

const width = (s) => [...s].length;
const DELIM = { '': ['-', '-'], left: [':', '-'], center: [':', ':'], right: ['-', ':'] };

/**
 * Tabloyu sütunları hizalanmış Markdown olarak yazar (sonunda satır sonu yoktur).
 * @param {Table} table
 * @returns {string}
 */
export function serializeTable(table) {
  const n = table.head.length;
  const rows = [table.head, ...table.rows].map((r) => Array.from({ length: n }, (_, i) => escapeCell(r[i])));
  const widths = Array.from({ length: n }, (_, i) => Math.max(3, ...rows.map((r) => width(r[i]))));
  const pad = (text, i) => {
    const gap = widths[i] - width(text);
    const a = table.align[i];
    if (a === 'right') return ' '.repeat(gap) + text;
    if (a === 'center') return ' '.repeat(gap >> 1) + text + ' '.repeat(gap - (gap >> 1));
    return text + ' '.repeat(gap);
  };
  const line = (cells) => '| ' + cells.join(' | ') + ' |';
  const delim = widths.map((w, i) => {
    const [l, r] = DELIM[table.align[i] ?? ''] ?? DELIM[''];
    return l + '-'.repeat(w - 2) + r;
  });
  return [line(rows[0].map(pad)), line(delim), ...rows.slice(1).map((r) => line(r.map(pad)))].join('\n');
}

// ---------- Düzenleme işlemleri (hepsi yeni bir tablo döndürür) ----------
// Satır numarası 0 = başlık, 1.. = gövde satırları.

const clone = (t) => ({ head: [...t.head], align: [...t.align], rows: t.rows.map((r) => [...r]) });
const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);

/** @param {Table} table @param {number} row @param {number} col @returns {string} */
export function getCell(table, row, col) {
  return (row === 0 ? table.head : table.rows[row - 1])?.[col] ?? '';
}

/** @param {Table} table @param {number} row @param {number} col @param {string} text @returns {Table} */
export function setCell(table, row, col, text) {
  const t = clone(table);
  const target = row === 0 ? t.head : t.rows[row - 1];
  if (target && col >= 0 && col < t.head.length) target[col] = String(text).replace(/\s*\r?\n\s*/g, ' ');
  return t;
}

/** `index`. gövde satırının (0 tabanlı) önüne boş satır ekler; index = rows.length sona ekler. */
export function insertRow(table, index) {
  const t = clone(table);
  t.rows.splice(clamp(index, 0, t.rows.length), 0, t.head.map(() => ''));
  return t;
}

/** Gövde satırını siler (başlık silinemez). */
export function deleteRow(table, index) {
  const t = clone(table);
  if (index >= 0 && index < t.rows.length) t.rows.splice(index, 1);
  return t;
}

/** `index`. sütunun önüne boş sütun ekler; index = sütun sayısı sona ekler. */
export function insertColumn(table, index) {
  const t = clone(table);
  const at = clamp(index, 0, t.head.length);
  t.head.splice(at, 0, '');
  t.align.splice(at, 0, '');
  for (const r of t.rows) r.splice(at, 0, '');
  return t;
}

/** Sütunu siler (son kalan sütun silinemez). */
export function deleteColumn(table, index) {
  const t = clone(table);
  if (t.head.length < 2 || index < 0 || index >= t.head.length) return t;
  t.head.splice(index, 1);
  t.align.splice(index, 1);
  for (const r of t.rows) r.splice(index, 1);
  return t;
}

/** @param {Table} table @param {number} col @param {Align} align @returns {Table} */
export function setAlign(table, col, align) {
  const t = clone(table);
  if (col >= 0 && col < t.head.length) t.align[col] = align;
  return t;
}
