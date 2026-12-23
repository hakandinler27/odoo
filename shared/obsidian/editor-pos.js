// Obsidian Editor konumları ({ line, ch }; ikisi de 0 tabanlı) ile CodeMirror belge konumları arasındaki dönüşümler.
// `doc`, CodeMirror `Text` arayüzünün küçük bir alt kümesidir: lines, length, line(n), lineAt(pos).
import { L } from '../i18n.js';

/**
 * @typedef {{ line: number, ch: number }} EditorPosition
 * @typedef {{ number: number, from: number, to: number, text: string }} DocLine
 * @typedef {{ lines: number, length: number, line(n: number): DocLine, lineAt(pos: number): DocLine }} DocLike
 */

const int = (n, fallback = 0) => (Number.isFinite(n) ? Math.trunc(n) : fallback);

/** Konumu belge sınırlarına çeker. @param {DocLike} doc @param {EditorPosition} pos @returns {EditorPosition} */
export function clampPos(doc, pos) {
  const line = int(pos?.line);
  if (line < 0) return { line: 0, ch: 0 };
  if (line >= doc.lines) {
    const last = doc.line(doc.lines);
    return { line: doc.lines - 1, ch: last.to - last.from };
  }
  const l = doc.line(line + 1);
  const ch = pos.ch === Infinity ? l.to - l.from : int(pos.ch);
  return { line, ch: Math.min(Math.max(ch, 0), l.to - l.from) };
}

/** @param {DocLike} doc @param {EditorPosition} pos */
export function posToOffset(doc, pos) {
  const p = clampPos(doc, pos);
  return doc.line(p.line + 1).from + p.ch;
}

/** @param {DocLike} doc @param {number} offset @returns {EditorPosition} */
export function offsetToPos(doc, offset) {
  const at = Math.min(Math.max(int(offset), 0), doc.length);
  const l = doc.lineAt(at);
  return { line: l.number - 1, ch: at - l.from };
}

/** İki konumu karşılaştırır: -1, 0, 1. @param {EditorPosition} a @param {EditorPosition} b */
export function comparePos(a, b) {
  return a.line !== b.line ? (a.line < b.line ? -1 : 1) : a.ch === b.ch ? 0 : a.ch < b.ch ? -1 : 1;
}

/**
 * [from, to] aralığını sıralı belge konumlarına çevirir (to verilmezse boş aralık).
 * @param {DocLike} doc @param {EditorPosition} from @param {EditorPosition} [to]
 */
export function rangeToOffsets(doc, from, to) {
  const a = posToOffset(doc, from);
  const b = to ? posToOffset(doc, to) : a;
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

/**
 * Konumdaki kelimenin aralığı (yoksa null). @param {DocLike} doc @param {EditorPosition} pos
 * @returns {{ from: EditorPosition, to: EditorPosition } | null}
 */
export function wordAt(doc, pos) {
  const p = clampPos(doc, pos);
  const text = doc.line(p.line + 1).text;
  const isWord = (c) => c != null && /[\p{L}\p{N}_]/u.test(c);
  let start = p.ch;
  let end = p.ch;
  while (start > 0 && isWord(text[start - 1])) start--;
  while (end < text.length && isWord(text[end])) end++;
  return start === end ? null : { from: { line: p.line, ch: start }, to: { line: p.line, ch: end } };
}

/** Testler ve editörsüz kullanım için düz metinden DocLike üretir. @param {string} text @returns {DocLike} */
export function textDoc(text) {
  const lines = String(text).split('\n');
  const starts = [];
  let at = 0;
  for (const l of lines) {
    starts.push(at);
    at += l.length + 1;
  }
  const line = (n) => {
    if (n < 1 || n > lines.length) throw new RangeError(L`Geçersiz satır: ${n}`);
    return { number: n, from: starts[n - 1], to: starts[n - 1] + lines[n - 1].length, text: lines[n - 1] };
  };
  return {
    lines: lines.length,
    length: text.length,
    line,
    lineAt(pos) {
      let lo = 0;
      let hi = lines.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= pos) lo = mid;
        else hi = mid - 1;
      }
      return line(lo + 1);
    },
  };
}
