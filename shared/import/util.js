// İçe aktarıcıların ortak yardımcıları: güvenli adlar, frontmatter, tarihler, Markdown bağlantılarını yeniden yazma.
import { isElement, parseHtml } from '../html.js';
import { L } from '../i18n.js';
import { cleanKey, formatProp } from '../props.js';

const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
const utf8 = new TextEncoder();

/**
 * Metinden dosya/klasör adı üretir: işletim sistemlerinin ve [[bağlantı]] sözdiziminin kabul etmediği
 * karakterler, baştaki noktalar (gizli dosya) ve sondaki nokta/boşluklar atılır, uzunluk sınırlanır.
 */
export function cleanName(name, fallback = L('Adsız')) {
  let s = String(name ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufffd]/g, '')
    .replace(/[\\/:|]/g, '-')
    .replace(/[*?"<>#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (s.toLowerCase() === 'node_modules') s = 'node-modules';
  if ([...s].length > 100) s = [...s].slice(0, 100).join('');
  while (utf8.encode(s).length > 180) s = [...s].slice(0, -4).join('');
  s = s.replace(/^[.\s]+|[.\s]+$/g, '');
  if (!s || /^[-\s]+$/.test(s)) return fallback;
  return RESERVED.test(s) ? '_' + s : s;
}

/** Dosya adı: gövde ve uzantı ayrı temizlenir (uzun adlarda uzantı kaybolmasın). */
export function cleanFileName(name, fallback = L('dosya')) {
  const m = /^(.*?)(\.[A-Za-z\d]{1,12})?$/s.exec(String(name ?? '').trim());
  return cleanName(m?.[1], fallback) + (m?.[2] ?? '').toLowerCase();
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
export const isoDate = (d) => `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Epoch ms -> yerel "2026-12-22T14:05:00"; geçersizse null. */
export function isoDateTime(ms) {
  const d = new Date(ms);
  if (ms == null || Number.isNaN(d.getTime()) || d.getFullYear() < 1900 || d.getFullYear() > 9999) return null;
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
/** "20260102T030405Z" (ENEX) ya da ISO metni -> epoch ms; okunamazsa null. */
export function parseTime(text) {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(String(text ?? '').trim());
  const ms = m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : Date.parse(String(text ?? '').trim());
  return Number.isFinite(ms) ? ms : null;
}

/** Etiket adını Onedaisy Note'un etiket sözdizimine uydurur ("iş listesi" -> "iş-listesi"); olmuyorsa ''. */
export function cleanTag(tag) {
  return String(tag ?? '')
    .normalize('NFC')
    .trim()
    .replace(/^#/, '')
    .replace(/[^\p{L}\p{N}_/-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/\/{2,}/g, '/')
    .replace(/^[-/]+|[-/]+$/g, '');
}

/**
 * Frontmatter bloğu üretir. Boş değerler atlanır; hiçbiri kalmazsa '' döner.
 * @param {[string, any][]} props değer: metin, sayı, doğru/yanlış, metin listesi ya da { type, value }
 */
export function frontmatter(props) {
  const lines = [];
  const used = new Set();
  for (const [rawKey, raw] of props) {
    const key = cleanKey(rawKey);
    if (!key || used.has(key) || raw == null || raw === '' || (Array.isArray(raw) && !raw.length)) continue;
    used.add(key);
    const typed = typeof raw === 'object' && !Array.isArray(raw);
    const value = typed ? raw.value : raw;
    if (value == null) continue;
    const type = typed ? raw.type : Array.isArray(value) ? 'list' : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'checkbox' : 'text';
    const clean = type === 'text' ? String(value).replace(/\s*[\r\n]+\s*/g, ' ').trim() : Array.isArray(value) ? value.map((v) => String(v).replace(/\s+/g, ' ').trim()) : value;
    if (clean === '') continue;
    lines.push(formatProp({ key, type, value: clean, raw: null }));
  }
  return lines.length ? `---\n${lines.join('\n')}\n---\n` : '';
}
export const dateProp = (ms) => {
  const value = isoDateTime(ms);
  return value ? { type: 'datetime', value } : null;
};

// ---------- Markdown ----------

const FENCE = /^\s*(`{3,}|~{3,})/;

/** Kod blokları dışındaki satırları dönüştürür. fn(satır, sıra) yeni satırı döndürür. */
export function mapProse(md, fn) {
  const lines = md.split('\n');
  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const m = FENCE.exec(lines[i]);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !lines[i].trim().slice(m[1].length).trim()) fence = '';
      continue;
    }
    if (m) fence = m[1];
    else lines[i] = fn(lines[i], i);
  }
  return lines.join('\n');
}

/** Satır içi kodun dışındaki parçaları dönüştürür. */
export function mapOutsideCode(line, fn) {
  if (!line.includes('`')) return fn(line);
  let out = '';
  let last = 0;
  for (let at = line.indexOf('`'); at >= 0; at = line.indexOf('`', at)) {
    let end = at;
    while (line[end] === '`') end++;
    const tick = line.slice(at, end);
    let close = line.indexOf(tick, end);
    while (close >= 0 && (line[close + tick.length] === '`' || line[close - 1] === '`')) {
      while (line[close] === '`') close++;
      close = line.indexOf(tick, close);
    }
    if (close < 0) {
      at = end;
      if (line.length > 20000) break;
      continue;
    }
    out += fn(line.slice(last, at)) + line.slice(at, close + tick.length);
    last = at = close + tick.length;
  }
  return out + fn(line.slice(last));
}

/** `](` sonrasındaki hedefi okur: `<…>`, dengeli ayraçlar, isteğe bağlı "başlık". */
function readTarget(s, at) {
  let i = at;
  while (s[i] === ' ') i++;
  let href = '';
  if (s[i] === '<') {
    const end = s.indexOf('>', i);
    if (end < 0 || end - i > 2000) return null;
    href = s.slice(i + 1, end);
    i = end + 1;
  } else {
    const start = i;
    let depth = 0;
    const stop = Math.min(s.length, i + 2000);
    // Bazı uygulamalar boşluğu kodlamadan yazar; hedef, dengeli kapanan ayraca ya da " başlığa kadar sürer.
    for (; i < stop; i++) {
      if (s[i] === '\\') i++;
      else if (s[i] === '(') depth++;
      else if (s[i] === ')' && depth-- === 0) break;
      else if (s[i] === ' ' && /^ +["'][^"']*["']\s*\)/.test(s.slice(i, i + 300))) break;
    }
    if (i >= stop) return null;
    href = s.slice(start, i).trim();
  }
  const m = /^\s*(?:(["'])([^"']{0,280})\1)?\s*\)/.exec(s.slice(i, i + 300));
  return m ? { href, end: i + m[0].length } : null;
}

/**
 * Markdown bağlantılarını ve görsellerini (ham <img> dahil) yeniden yazar; kod blokları ve satır içi kod atlanır.
 * @param {string} md
 * @param {(link: { embed: boolean, text: string, href: string }) => string | null} fn null: olduğu gibi kalır
 */
export function rewriteMdLinks(md, fn) {
  const part = (s) => {
    let out = '';
    let last = 0;
    if (s.includes('](')) {
      const open = [];
      for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (c === '\\') i++;
        else if (c === '[') open.push(i);
        else if (c === ']') {
          const from = open.pop();
          if (from == null || s[i + 1] !== '(') continue;
          const target = readTarget(s, i + 2);
          if (!target) continue;
          const embed = s[from - 1] === '!' && s[from - 2] !== '\\';
          const start = embed ? from - 1 : from;
          if (start < last) continue; // Görseli saran bağlantı: içteki görsel zaten yazıldı.
          const next = fn({ embed, text: s.slice(from + 1, i), href: target.href });
          if (next != null) {
            out += s.slice(last, start) + next;
            last = target.end;
          }
          i = target.end - 1;
          if (!embed) open.length = 0;
        }
      }
    }
    out += s.slice(last);
    if (!/<img\s/i.test(out)) return out;
    return out.replace(/<img\s[^<>]{1,4000}>/gi, (tag) => {
      const img = parseHtml(tag).children.find(isElement);
      return (img?.attrs.src && fn({ embed: true, text: img.attrs.alt ?? '', href: img.attrs.src })) || tag;
    });
  };
  return mapProse(md, (line) => (line.includes('](') || /<img\s/i.test(line) ? mapOutsideCode(line, part) : line));
}

export const isExternal = (href) => /^(?:[a-z][a-z\d+.-]+:|\/\/|#)/i.test(href);

export function decodePath(href) {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

/** Göreli adresi, bulunduğu dosyanın klasörüne göre çözer; `#çapa` ayrılır. */
export function resolveHref(from, href) {
  const hash = href.indexOf('#');
  const path = decodePath((hash >= 0 ? href.slice(0, hash) : href).replace(/\?.*$/, '')).replace(/\\/g, '/');
  const base = path.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const p of path.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') base.pop();
    else base.push(p);
  }
  return { path: base.join('/').normalize('NFC'), anchor: hash >= 0 ? decodePath(href.slice(hash + 1)) : '' };
}

/** İlk satırı ad olarak kullanılabilecek kısa bir metne çevirir. */
export function titleFrom(text) {
  const line = String(text ?? '').split('\n').map((l) => l.replace(/^[\s>#*+-]+|[*_`~]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim()).find(Boolean) ?? '';
  return [...line].slice(0, 60).join('').trim();
}

/** Base64 -> bayt; bozuk veri null döner. */
export function fromBase64(text) {
  const clean = text.replace(/\s+/g, '');
  if (!/^[A-Za-z\d+/]*={0,2}$/.test(clean)) return null;
  try {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(clean, 'base64'));
    return Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const MIME = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/avif': 'avif',
  'application/pdf': 'pdf', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/ogg': 'ogg', 'audio/flac': 'flac',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'text/plain': 'txt', 'application/zip': 'zip', 'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};
export const extensionForMime = (mime) => MIME[String(mime ?? '').toLowerCase().split(';')[0].trim()] ?? 'bin';

const WIKI = /(!?)\[\[([^[\]\n]+?)\]\]/g;
/** `[[hedef#başlık|ad]]` bağlantılarını yeniden yazar. fn null döndürürse bağlantı olduğu gibi kalır. */
export function rewriteWikiLinks(md, fn) {
  if (!md.includes('[[')) return md;
  return mapProse(md, (line) =>
    line.includes('[[')
      ? mapOutsideCode(line, (s) =>
          s.replace(WIKI, (all, bang, inner) => {
            const pipe = inner.indexOf('|');
            const left = pipe >= 0 ? inner.slice(0, pipe).replace(/\\$/, '') : inner;
            const hash = left.indexOf('#');
            const next = fn({
              embed: bang === '!',
              target: (hash >= 0 ? left.slice(0, hash) : left).trim(),
              anchor: hash >= 0 ? left.slice(hash + 1).trim() : '',
              alias: pipe >= 0 ? inner.slice(pipe + 1).trim() : '',
            });
            return next == null ? all : next;
          }),
        )
      : line,
  );
}

/** Tablo satırlarında `[[ad|metin]]` içindeki `|` hücreyi bölmesin. */
export const escapeTablePipes = (md) =>
  mapProse(md, (line) => (/^\s*\|/.test(line) && line.includes('[[') ? line.replace(WIKI, (all) => all.replace(/\\?\|/g, '\\|')) : line));
