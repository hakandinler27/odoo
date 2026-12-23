// PDF vurguları: konum biçimi (`#page=3&rect=…`) ve PDF'in yanındaki "belge (vurgular).md" notu.
// i18n-ignore-file: buradaki Türkçe metinler dosya biçimidir; arayüz dili değişse de aynı yazılır ve okunur.
// Saf işlevler; arayüz tarafı src/pdfview.ts (görüntüleyici) ve src/pdfnotes.ts (not dosyası) içindedir.
//
// Notun biçimi elle okunup düzenlenebilecek düz Markdown'dır. Her vurgu bir bilgi kutusudur:
//
//   > [!vurgu-sarı] [[belge.pdf#page=3&rect=72,700.1,300.5,712.3|Sayfa 3]]
//   > PDF'te seçilen metin.
//   >
//   > **Yorum:** isteğe bağlı yorum
//
//   ^v-k3f9a1
//
// Konum bağlantının içindedir (PDF kullanıcı birimi, sol alt köşe başlangıçlı); PDF dosyasına yazılmaz.
// PDF ile not arasındaki ilişki de bu bağlantılar ve "Kaynak: [[belge.pdf]]" satırıdır: uygulama PDF'i
// yeniden adlandırınca bağlantıları güncellediği için ilişki korunur.
import { basename, dirname, splitFrontmatter, splitLink } from './links.js';
import { pdfPage } from './media.js';

/** Vurgu renkleri; ad nottakiyle (`[!vurgu-sarı]`) aynıdır; arayüzdeki karşılığını src/pdfview.ts verir. */
export const HIGHLIGHT_COLORS = ['sarı', 'yeşil', 'mavi', 'kırmızı'];

const MARK_KEY = 'pdf-vurguları';
const round = (n) => Math.round(n * 10) / 10;

/**
 * @typedef {[number, number, number, number]} Rect x1, y1, x2, y2 (PDF kullanıcı birimi, y yukarı doğru)
 * @typedef {{ page: number, rect: Rect }} PageRect
 * @typedef {{ page: number, rects: PageRect[] }} PdfTarget
 * @typedef {{ id: string, color: string, page: number, rects: PageRect[], quote: string, comment: string, from: number, to: number }} Highlight
 *   from/to: vurgunun nottaki satır aralığı (kimlik satırı dahil)
 */

/**
 * `page=3&rect=x1,y1,x2,y2;x1,y1,x2,y2` parçasını çözer. Seçim başka sayfaya taşıyorsa dikdörtgenin
 * önünde sayfası yazar: `4:72,700,…` (sonrakiler de o sayfadadır). Sayfa yoksa null.
 * @returns {PdfTarget | null}
 */
export function parseTarget(fragment) {
  const text = String(fragment ?? '').replace(/^#/, '');
  const page = pdfPage(text);
  if (!page) return null;
  const rects = [];
  let current = page;
  for (const part of (/(?:^|&)rect=([^&]*)/.exec(text)?.[1] ?? '').split(';')) {
    const m = /^(?:(\d{1,6}):)?(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)$/.exec(part.trim());
    if (!m) continue;
    if (Number(m[1])) current = Number(m[1]);
    const n = m.slice(2).map(Number);
    if (!n.every(Number.isFinite)) continue;
    rects.push({ page: current, rect: [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])] });
  }
  return { page, rects };
}

/** @param {PageRect[]} rects @returns {string} bağlantının `#` sonrası */
export function formatTarget(page, rects) {
  let current = page;
  const parts = rects.map((r) => {
    const prefix = r.page === current ? '' : `${r.page}:`;
    current = r.page;
    return prefix + r.rect.map(round).join(',');
  });
  return `page=${page}` + (parts.length ? `&rect=${parts.join(';')}` : '');
}

/**
 * Seçimin harf/sözcük kutularını satır satır birleştirir (ekran koordinatları: y aşağı doğru).
 * @template {{ left: number, top: number, right: number, bottom: number }} B
 * @param {B[]} boxes belge sırasıyla
 */
export function mergeBoxes(boxes) {
  const out = [];
  for (const b of boxes) {
    if (b.right - b.left < 0.5 || b.bottom - b.top < 0.5) continue;
    const last = out.at(-1);
    if (last) {
      const height = Math.min(last.bottom - last.top, b.bottom - b.top);
      const overlap = Math.min(last.bottom, b.bottom) - Math.max(last.top, b.top);
      const gap = Math.max(b.left - last.right, last.left - b.right);
      if (overlap > height * 0.5 && gap < height * 1.5) {
        last.left = Math.min(last.left, b.left);
        last.top = Math.min(last.top, b.top);
        last.right = Math.max(last.right, b.right);
        last.bottom = Math.max(last.bottom, b.bottom);
        continue;
      }
    }
    out.push({ left: b.left, top: b.top, right: b.right, bottom: b.bottom });
  }
  return out;
}

/** PDF'in vurgu notunun olağan yolu: "Kitaplar/belge.pdf" → "Kitaplar/belge (vurgular).md". */
export function sidecarPath(pdf) {
  const dir = dirname(pdf);
  return (dir ? dir + '/' : '') + basename(pdf).replace(/\.pdf$/i, '') + ' (vurgular).md';
}

/** @param {string} link PDF'e giden bağlantı hedefi ("belge.pdf" ya da "klasör/belge.pdf") */
export const newSidecar = (pdf, link) =>
  `---\n${MARK_KEY}: 1\n---\n# ${basename(pdf).replace(/\.pdf$/i, '')} — vurgular\n\nKaynak: [[${link}]]\n`;

/** Metin bir PDF'in vurgu notuysa PDF'e giden bağlantı hedefi; değilse null. */
export function sidecarSource(text) {
  const { data, body } = splitFrontmatter(text);
  if (!(MARK_KEY in data)) return null;
  const m = /^Kaynak:\s*\[\[([^\[\]\n]+)\]\]/m.exec(body) ?? /\[\[([^\[\]\n|#]+\.pdf)[#|\]]/i.exec(body);
  return m ? splitLink(m[1]).target : null;
}

/** Alıntı düz metindir: Markdown'da anlamı olan işaretler kaçırılır ki bağlantı, etiket ya da biçim oluşmasın. */
export function escapeQuote(text) {
  return String(text)
    .replace(/\u00ad/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<$~^#|]/g, '\\$&')
    .replace(/==/g, '\\=\\=')
    .replace(/%%/g, '\\%\\%')
    .replace(/^([-+>])/, '\\$1')
    .replace(/^(\d+)([.)])/, '$1\\$2');
}
export const unescapeQuote = (text) => text.replace(/\\([!-/:-@[-`{-~])/g, '$1');

const HEAD_RE = /^>\s*\[!([^\]]+)\][+-]?\s*(.*)$/;
const LINK_RE = /\[\[([^\[\]\n]+)\]\]/;
/** Metni olmayan (taranmış sayfadaki) vurgunun dosyadaki alıntısı. */
export const NO_QUOTE = '(metin yok)';
const COMMENT = '**Yorum:** ';
const COMMENT_RE = /^\*\*Yorum:\*\*\s?/;
const ID_RE = /^\s*\^([A-Za-z0-9-]+)\s*$/;
const unquoteLine = (line) => line.replace(/^>\s?/, '');

/**
 * Nottaki vurgular, belge sırasıyla. Vurguya benzemeyen her şey (kullanıcının kendi yazdıkları) atlanır.
 * @returns {Highlight[]}
 */
export function parseHighlights(text) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const head = HEAD_RE.exec(lines[i]);
    const link = head && LINK_RE.exec(head[2]);
    const target = link && parseTarget(splitLink(link[1]).heading);
    if (!target?.rects.length) continue;
    let end = i;
    while (end + 1 < lines.length && /^>/.test(lines[end + 1])) end++;
    const body = lines.slice(i + 1, end + 1).map(unquoteLine);
    const at = body.findIndex((l) => COMMENT_RE.test(l));
    const quote = (at < 0 ? body : body.slice(0, at)).join(' ').replace(/\s+/g, ' ').trim();
    const comment = at < 0 ? '' : body.slice(at).join('\n').replace(COMMENT_RE, '').trim();
    // Kimlik kutunun altında, kendi satırındadır (arada boş satır olabilir).
    let next = end + 1;
    while (next < lines.length && !lines[next].trim()) next++;
    const id = ID_RE.exec(lines[next] ?? '')?.[1] ?? null;
    const color = head[1].toLowerCase().replace(/^vurgu-/, '');
    if (id) {
      out.push({
        id,
        color: HIGHLIGHT_COLORS.includes(color) ? color : HIGHLIGHT_COLORS[0],
        page: target.page,
        rects: target.rects,
        quote: unescapeQuote(quote),
        comment,
        from: i,
        to: next,
      });
      end = next;
    }
    i = end;
  }
  return out;
}

/** Vurgunun not metni (satır dizisi). */
function blockLines(hl, link) {
  const comment = String(hl.comment ?? '').trim();
  return [
    `> [!vurgu-${hl.color}] [[${link}#${formatTarget(hl.page, hl.rects)}|Sayfa ${hl.page}]]`,
    `> ${escapeQuote(hl.quote) || NO_QUOTE}`,
    ...(comment ? ['>', ...(COMMENT + comment).split(/\r?\n/).map((l) => (l.trim() ? `> ${l}` : '>'))] : []),
    '',
    `^${hl.id}`,
  ];
}

export const newHighlightId = () => 'v-' + Math.random().toString(36).slice(2, 8).padEnd(6, '0');

/** Belgedeki yer sırası: sayfa, sonra yukarıdan aşağı, sonra soldan sağa. */
const before = (a, b) => {
  if (a.page !== b.page) return a.page < b.page;
  const [x, y] = [a.rects[0]?.rect, b.rects[0]?.rect];
  return !!x && !!y && (Math.abs(x[3] - y[3]) > 3 ? x[3] > y[3] : x[0] < y[0]);
};

/** Vurguyu belgedeki yerine göre araya (yoksa sona) ekler; notun geri kalanına dokunmaz. */
export function addHighlight(text, hl, link) {
  const lines = String(text).replace(/\s+$/, '').split(/\r?\n/);
  const later = parseHighlights(lines.join('\n')).find((h) => before(hl, h));
  const block = blockLines(hl, link);
  if (later) lines.splice(later.from, 0, ...block, '');
  else lines.push('', ...block);
  return lines.join('\n') + '\n';
}

/** Rengi ve/veya yorumu değiştirir; alıntının kendisi ve konum elle yazıldığı gibi kalır. Vurgu yoksa metin aynen döner. */
export function updateHighlight(text, id, patch) {
  const hl = parseHighlights(text).find((h) => h.id === id);
  if (!hl) return text;
  const lines = text.split(/\r?\n/);
  if (patch.color) lines[hl.from] = lines[hl.from].replace(/\[![^\]]+\]/, `[!vurgu-${patch.color}]`);
  if (patch.comment != null) {
    let end = hl.from;
    while (/^>/.test(lines[end + 1] ?? '')) end++;
    let start = lines.findIndex((l, i) => i > hl.from && i <= end && COMMENT_RE.test(unquoteLine(l)));
    if (start < 0) start = end + 1;
    else while (start - 1 > hl.from && !unquoteLine(lines[start - 1]).trim()) start--;
    const next = String(patch.comment).trim();
    const block = next ? ['>', ...(COMMENT + next).split(/\r?\n/).map((l) => (l.trim() ? `> ${l}` : '>'))] : [];
    lines.splice(start, end + 1 - start, ...block);
  }
  return lines.join('\n');
}

export function removeHighlight(text, id) {
  const hl = parseHighlights(text).find((h) => h.id === id);
  if (!hl) return text;
  const lines = text.split(/\r?\n/);
  let to = hl.to + 1;
  while (to < lines.length && !lines[to].trim()) to++;
  lines.splice(hl.from, to - hl.from);
  return lines.join('\n').replace(/\s+$/, '') + '\n';
}

/** Vurgu ve kaynak bağlantılarının hedefini değiştirir (PDF taşındığında yol gerektiren durumlar için). */
export function retarget(text, link) {
  const lines = text.split('\n');
  const swap = (line) => line.replace(LINK_RE, (_m, inner) => `[[${link}${inner.slice(splitLinkEnd(inner))}]]`);
  for (const hl of parseHighlights(text)) lines[hl.from] = swap(lines[hl.from]);
  const at = lines.findIndex((l) => /^Kaynak:\s*\[\[/.test(l));
  if (at >= 0) lines[at] = swap(lines[at]);
  return lines.join('\n');
}
const splitLinkEnd = (inner) => {
  const i = inner.search(/[#|]/);
  return i < 0 ? inner.length : i;
};
