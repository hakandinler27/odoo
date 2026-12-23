// Kasa genelinde bul ve değiştir: eşleşmeleri bulma ve yeni içeriği hesaplama (saf işlevler).
// Arama sorgusunun TEK bir metin / "ifade" / /regex/ koşulu değiştirilir; tag:, path:, file: ve
// -hariç koşulları yalnızca HANGİ notların etkileneceğini belirler.
import { L } from './i18n.js';
import { matchNote, parseQuery } from './search.js';

/**
 * Sorgudan değiştirilecek koşulu seçer. Kural: sorguda OR olmamalı ve tam olarak bir tane
 * olumlu metin / ifade / regex koşulu bulunmalı (süzgeç koşulları istenildiği kadar olabilir).
 * @param {string} query
 * @returns {{clause: {kind: 'text' | 'regex', value: string, raw?: string}, groups: ReturnType<typeof parseQuery>, reason?: undefined} | {clause: null, reason: string}}
 */
export function replaceTarget(query) {
  const groups = parseQuery(query);
  if (!groups.length) return { clause: null, reason: L('Önce aranacak metni yaz.') };
  if (groups.length > 1) return { clause: null, reason: L('OR içeren sorgularda değiştirme yapılamaz.') };
  const targets = groups[0].filter((c) => !c.neg && (c.kind === 'text' || c.kind === 'regex'));
  if (!targets.length) {
    return { clause: null, reason: L('Değiştirilecek metin yok: sorguya bir kelime, "ifade" ya da /regex/ ekle.') };
  }
  if (targets.length > 1) {
    return { clause: null, reason: L('Sorguda tek bir kelime, "ifade" ya da /regex/ olmalı. Birden çok kelimeyi "tırnak içine" al.') };
  }
  return { clause: targets[0], groups };
}

/**
 * Metni arama ile aynı kurallarla (Türkçe: İ/I/ı/i eş sayılır) katlar ve katlanmış her birimin
 * özgün metindeki aralığını tutar. `fold` uzunluğu değiştirebildiği ("İ" → "i̇" → "i") için
 * eşleşmelerin yeri özgün metne bu eşleme üzerinden taşınır.
 * @param {string} text
 * @returns {{folded: string, start: number[], end: number[]}}
 */
export function foldWithMap(text) {
  let folded = '';
  const start = [];
  const end = [];
  for (let i = 0; i < text.length; ) {
    const len = text.codePointAt(i) > 0xffff ? 2 : 1;
    const next = i + len;
    let low = text.slice(i, next).toLowerCase();
    if (low === '\u0307' && folded.endsWith('i')) {
      // "I" + birleşen nokta: önceki "i" ile tek harf sayılır.
      end[end.length - 1] = next;
      i = next;
      continue;
    }
    if (low === 'i\u0307' || low === 'ı') low = 'i'; // i18n-ignore
    else if (low === 'ς') low = 'σ'; // Sözcük sonu sigması bağlama göre değişir; tek biçime indir.
    for (let k = 0; k < low.length; k++) {
      folded += low[k];
      start.push(i);
      end.push(next);
    }
    i = next;
  }
  return { folded, start, end };
}

const foldNeedle = (s) => foldWithMap(s).folded;

/** `$1`, `$<ad>`, `$&`, `$$`, `` $` ``, `$'` yer tutucularını String.prototype.replace kurallarıyla açar. */
function expand(template, m, input) {
  return template.replace(/\$(\$|&|`|'|\d{1,2}|<[^>]*>)/g, (all, key) => {
    if (key === '$') return '$';
    if (key === '&') return m[0];
    if (key === '`') return input.slice(0, m.index);
    if (key === "'") return input.slice(m.index + m[0].length);
    if (key[0] === '<') {
      if (!m.groups) return all;
      return m.groups[key.slice(1, -1)] ?? '';
    }
    // İki haneli grup yoksa ilk hane grup numarası, ikincisi düz metindir ("$10" → 1. grup + "0").
    let n = Number(key);
    let rest = '';
    if (key.length === 2 && (n === 0 || n >= m.length)) {
      n = Number(key[0]);
      rest = key[1];
    }
    if (n === 0 || n >= m.length) return all;
    return (m[n] ?? '') + rest;
  });
}

/**
 * Koşulun içerikteki örtüşmeyen eşleşmeleri (soldan sağa) ve her birinin yerine geçecek metin.
 * Regex eşleşmeleri satır bazlıdır (`^`/`$` satır başı/sonu); boş eşleşmeler atlanır.
 * @param {string} content
 * @param {{kind: string, value: string, raw?: string}} clause
 * @param {string} replacement
 * @param {{caseSensitive?: boolean}} [opts]
 * @returns {{start: number, end: number, text: string}[]}
 */
export function findMatches(content, clause, replacement = '', { caseSensitive = false } = {}) {
  const out = [];
  if (clause.kind === 'regex') {
    let re;
    try {
      re = new RegExp(clause.value, caseSensitive ? 'gmu' : 'gimu');
    } catch {
      return out;
    }
    for (const m of content.matchAll(re)) {
      if (!m[0]) continue;
      out.push({ start: m.index, end: m.index + m[0].length, text: expand(replacement, m, content) });
    }
    return out;
  }
  if (caseSensitive) {
    const needle = clause.raw ?? clause.value;
    if (!needle) return out;
    for (let at = content.indexOf(needle); at >= 0; at = content.indexOf(needle, at + needle.length)) {
      out.push({ start: at, end: at + needle.length, text: replacement });
    }
    return out;
  }
  const needle = foldNeedle(clause.raw ?? clause.value);
  if (!needle) return out;
  const { folded, start, end } = foldWithMap(content);
  for (let at = folded.indexOf(needle); at >= 0; ) {
    const stop = at + needle.length;
    // Eşleşme, katlanınca birden çok birime açılan bir harfin ortasında başlayıp bitemez.
    const whole = (at === 0 || start[at] !== start[at - 1]) && (stop === folded.length || start[stop] !== start[stop - 1]);
    if (whole) out.push({ start: start[at], end: end[stop - 1], text: replacement });
    at = folded.indexOf(needle, whole ? stop : at + 1);
  }
  return out;
}

const SNIPPET = 160;
const LEAD = 36;

/** Uzun satırı `from` konumundan başlayarak kırpar; vurgu aralıklarını da kaydırır. */
function clip(text, marks, from) {
  const prefix = from ? '…' : '';
  let shown = text.slice(from, from + SNIPPET);
  const cut = from + shown.length < text.length;
  shown = prefix + shown.replace(/\r?\n/g, (nl) => (nl.length === 2 ? ' ↵' : '↵')) + (cut ? '…' : '');
  const max = prefix.length + Math.min(SNIPPET, text.length - from);
  const shifted = [];
  for (const [a, b] of marks) {
    const s = Math.max(a - from, 0) + prefix.length;
    const e = Math.min(b - from + prefix.length, max);
    if (e > s) shifted.push([s, e]);
  }
  return { text: shown, marks: shifted };
}

/**
 * İçerikte koşulun tüm eşleşmelerini değiştirir.
 * `lines`: değişen ilk satırların önce/sonra görünümü; `beforeMarks`/`afterMarks` vurgulanacak
 * [başlangıç, bitiş) aralıklarıdır. Eşleşme yoksa içerik aynen döner ve `count` 0 olur.
 * @param {string} content
 * @param {{kind: string, value: string, raw?: string}} clause
 * @param {string} replacement
 * @param {{caseSensitive?: boolean, maxLines?: number}} [opts]
 * @returns {{content: string, count: number, lineCount: number, lines: {line: number, before: string, after: string, beforeMarks: number[][], afterMarks: number[][]}[]}}
 */
export function planReplace(content, clause, replacement, { caseSensitive = false, maxLines = 5 } = {}) {
  const matches = findMatches(content, clause, replacement, { caseSensitive });
  if (!matches.length) return { content, count: 0, lineCount: 0, lines: [] };

  let out = '';
  let pos = 0;
  for (const m of matches) {
    out += content.slice(pos, m.start) + m.text;
    pos = m.end;
  }
  out += content.slice(pos);

  // Önizleme: aynı satır(lar)a düşen eşleşmeler tek bir "bölge"de toplanır.
  const lines = [];
  let lineCount = 0;
  let lineNo = 0;
  let counted = 0;
  for (let i = 0; i < matches.length; ) {
    const from = content.lastIndexOf('\n', matches[i].start - 1) + 1;
    const lineEnd = (at) => {
      const nl = content.indexOf('\n', at);
      return nl < 0 ? content.length : nl;
    };
    let to = lineEnd(matches[i].end);
    let j = i + 1;
    while (j < matches.length && matches[j].start <= to) to = Math.max(to, lineEnd(matches[j++].end));
    lineCount++;
    if (lines.length < maxLines) {
      for (; counted < from; counted++) if (content.charCodeAt(counted) === 10) lineNo++;
      let before = content.slice(from, to);
      if (before.endsWith('\r')) before = before.slice(0, -1);
      let after = '';
      const beforeMarks = [];
      const afterMarks = [];
      let at = from;
      for (let k = i; k < j; k++) {
        const m = matches[k];
        after += content.slice(at, m.start);
        beforeMarks.push([m.start - from, m.end - from]);
        if (m.text) afterMarks.push([after.length, after.length + m.text.length]);
        after += m.text;
        at = m.end;
      }
      after += content.slice(at, Math.max(at, from + before.length));
      const anchor = matches[i].start - from; // İlk eşleşmeden önceki metin iki tarafta da aynıdır.
      const cut = Math.max(before.length, after.length) > SNIPPET && anchor > LEAD ? anchor - LEAD : 0;
      const b = clip(before, beforeMarks, cut);
      const a = clip(after, afterMarks, cut);
      lines.push({ line: lineNo, before: b.text, after: a.text, beforeMarks: b.marks, afterMarks: a.marks });
    }
    i = j;
  }
  return { content: out, count: matches.length, lineCount, lines };
}

/**
 * Sorguya uyan notlar için değiştirme planı çıkarır.
 * @param {Iterable<{path: string, content: string, tags: string[]}>} notes
 * @param {string} query
 * @param {string} replacement
 * @param {{caseSensitive?: boolean, paths?: string[] | null, maxLines?: number}} [opts] paths: yalnız bu notlar
 * @returns {{reason: string, notes: []} | {reason?: undefined, notes: ({path: string} & ReturnType<typeof planReplace>)[]}}
 */
export function planVaultReplace(notes, query, replacement, { caseSensitive = false, paths = null, maxLines } = {}) {
  const target = replaceTarget(query);
  if (!target.clause) return { reason: target.reason, notes: [] };
  const only = paths ? new Set(paths) : null;
  const out = [];
  for (const note of notes) {
    if (only && !only.has(note.path)) continue;
    if (!matchNote(target.groups, note)) continue;
    const plan = planReplace(note.content, target.clause, replacement, { caseSensitive, maxLines });
    if (plan.count) out.push({ path: note.path, ...plan });
  }
  return { notes: out.sort((a, b) => a.path.localeCompare(b.path, 'tr')) };
}
