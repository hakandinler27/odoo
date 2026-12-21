// Markdown ekleri (vurgu, yorum, dipnot) için yan etkisiz ortak mantık.
import { splitFrontmatter } from './links.js';

const FENCE_RE = /^\s*(```|~~~)/;
const maskInlineCode = (line) => line.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));

/** Vurgu: `==metin==`. İçerik boşlukla başlayıp bitmez; `===` gibi diziler sayılmaz. */
export const HIGHLIGHT_RE = /(?<!=)==(?![=\s])([^\n]*?)(?<![=\s])==(?!=)/g;

/** Dipnot göndermesi: `[^kimlik]`. */
export const FOOTNOTE_REF_RE = /\[\^([^\]\s^]+)\]/g;

/** Dipnot tanımının satır başı: `[^kimlik]:`. */
export const FOOTNOTE_DEF_RE = /^ {0,3}\[\^([^\]\s^]+)\]:/;

/**
 * `%%yorum%%` aralıklarını bulur. Yorum satır içinde olabilir ya da birden çok satıra yayılabilir
 * (`%%` satırları arasındaki blok). Frontmatter, kod blokları ve satır içi kod içindeki `%%` sayılmaz;
 * kapanmamış bir `%%` yorum başlatmaz.
 * @param {string} text
 * @returns {[number, number][]} `%%` işaretleri dahil [başlangıç, bitiş) aralıkları
 */
export function commentRanges(text) {
  const out = [];
  if (!text.includes('%%')) return out;
  const lines = text.split('\n');
  let offset = 0;
  const skip = splitFrontmatter(text).lines;
  let fence = null;
  // Önceki satırda kapanan çok satırlı bir yorumdan sonra satırın geri kalanına bakılır.
  let resume = 0;
  for (let i = 0; i < lines.length; offset += lines[i].length + 1, i++) {
    const line = lines[i];
    const lineEnd = offset + line.length;
    if (i < skip || resume > lineEnd) continue;
    let col = Math.max(0, resume - offset);
    if (!col) {
      const m = FENCE_RE.exec(line);
      if (m) {
        if (!fence) fence = m[1];
        else if (m[1] === fence) fence = null;
        continue;
      }
      if (fence) continue;
    }
    const masked = maskInlineCode(line);
    for (;;) {
      const open = masked.indexOf('%%', col);
      if (open < 0) break;
      const close = text.indexOf('%%', offset + open + 2);
      if (close < 0) return out;
      out.push([offset + open, close + 2]);
      resume = close + 2;
      if (resume > lineEnd) break;
      col = resume - offset;
    }
  }
  return out;
}

/**
 * Yorumları metinden çıkarır. Satır sayısı korunur (yorumun içindeki satır sonları kalır),
 * böylece işlenmiş çıktıdaki satır numaraları kaynakla eşleşmeyi sürdürür.
 * @param {string} text
 */
export function stripComments(text) {
  const ranges = commentRanges(text);
  if (!ranges.length) return text;
  let out = '';
  let last = 0;
  for (const [from, to] of ranges) {
    out += text.slice(last, from) + text.slice(from, to).replace(/[^\n]/g, '');
    last = to;
  }
  return out + text.slice(last);
}
