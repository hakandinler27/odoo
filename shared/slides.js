// Sunum: bir notu `---` satırlarından slaytlara böler. Yan etkisizdir.
import { fenceTracker } from './fences.js';
import { stripComments } from './extras.js';
import { splitFrontmatter } from './links.js';

const BREAK_RE = /^ {0,3}-{3,}\s*$/;
// `Not:` ile başlayan olağan Türkçe cümleler slayttan silinmesin diye Türkçe biçimi yalnız küçük harfle sayılır.
const NOTE_RE = /^ {0,3}(?:[nN]ote|not):(?:\s+(.*))?$/;
const DEF_RE = /^ {0,3}\[[^\]]+\]:\s*\S/;

/**
 * Notu slaytlara böler. Ayraç: tek başına `---` satırı (frontmatter, kod ve formül blokları içindekiler sayılmaz).
 * Konuşmacı notları: `not: metin` (paragrafın sonuna dek) ya da tek başına `not:` satırı (slaytın sonuna dek).
 * Boş slaytlar atlanır. Bağlantı ve dipnot tanımları (`[ad]: …`) her slaytta geçerli olsun diye hepsine eklenir.
 * @param {string} content
 * @returns {{ md: string, notes: string, line: number, end: number }[]} line/end: slaytın nottaki satır aralığı
 */
export function parseSlides(content) {
  const text = stripComments(content.replace(/\r\n?/g, '\n'));
  const lines = text.split('\n');
  const track = fenceTracker();
  const slides = [];
  const defs = [];
  let cur = null;
  const start = (line) => (cur = { body: [], notes: [], defs: [], line, end: line, mode: null });
  const finish = (end) => {
    cur.end = end;
    slides.push(cur);
  };
  start(splitFrontmatter(text).lines);
  for (let i = cur.line; i < lines.length; i++) {
    const line = lines[i];
    const fenced = !!track(line);
    if (!fenced && BREAK_RE.test(line)) {
      finish(i - 1);
      start(i + 1);
      continue;
    }
    if (cur.mode === 'para' && !line.trim()) cur.mode = null;
    const note = fenced || cur.mode ? null : NOTE_RE.exec(line);
    if (note) {
      cur.mode = note[1]?.trim() ? 'para' : 'rest';
      if (note[1]?.trim()) cur.notes.push(note[1]);
    } else if (cur.mode) cur.notes.push(line);
    else {
      if (!fenced && DEF_RE.test(line)) {
        defs.push(line);
        cur.defs.push(line);
      }
      cur.body.push(line);
    }
    // İki ayrı `not:` paragrafı konuşmacı panelinde de ayrı kalsın.
    if (cur.mode === 'para' && !(lines[i + 1] ?? '').trim()) cur.notes.push('');
  }
  finish(lines.length - 1);
  return slides
    .map(({ body, notes, defs: own, line, end }) => ({ md: trimBlank(body), notes: trimBlank(notes), own, line, end }))
    .filter((s) => s.md.split('\n').some((l) => l.trim() && !(DEF_RE.test(l) && s.own.includes(l))) || s.notes)
    .map(({ own, ...s }) => {
      const extra = defs.filter((d) => !own.includes(d));
      return { ...s, md: extra.length ? `${s.md}\n\n${extra.join('\n\n')}` : s.md };
    });
}
const trimBlank = (lines) => lines.join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();

/** Verilen satırın bulunduğu (ya da ondan önceki) slaytın sırası. */
export function slideAt(slides, line) {
  let at = 0;
  slides.forEach((s, i) => s.line <= line && (at = i));
  return at;
}

/** İçerik kutuya sığana dek küçültme oranı: `fits(oran)` doğru olan en büyük oran (min ile 1 arasında). */
export function fitScale(fits, min = 0.3) {
  if (fits(1)) return 1;
  let [lo, hi] = [min, 1];
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}
