// Web sayfası kaydetme: defter:// adresinin ayrıştırılması ve notun kurulması (saf işlevler).
import { L } from '../i18n.js';
import { escapeMarkdown } from '../html-md.js';
import { cleanName, cleanTag, frontmatter } from '../import/util.js';
import { checkWebUrl } from '../netaddr.js';

export const PROTOCOL = 'defter';
const MAX_LINK = 60_000;
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max);

/**
 * `defter://clip?url=…&title=…&text=…` isteğini doğrular. Bağlantıya herhangi bir web sayfası tıklatabilir:
 * dönen değer yalnız önizleme penceresini doldurur, hiçbir işi başlatmaz. Tanınmayan her şey null döner.
 * @returns {{ url: string, title: string, text: string } | null}
 */
export function parseClipLink(link) {
  if (typeof link !== 'string' || link.length > MAX_LINK || !/^defter:/i.test(link)) return null;
  let u;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  if (u.protocol !== PROTOCOL + ':' || `${u.host}${u.pathname}`.replace(/^\/+|\/+$/g, '').toLowerCase() !== 'clip') return null;
  const checked = checkWebUrl(u.searchParams.get('url'));
  if (!checked.url) return null;
  return {
    url: checked.url.href,
    title: clean(u.searchParams.get('title'), 300).replace(/\s+/g, ' '),
    text: clean(u.searchParams.get('text'), 20_000),
  };
}

/** Komut satırı bağımsız değişkenlerindeki defter:// bağlantısı (Windows/Linux). */
export const linkFromArgv = (argv) => (Array.isArray(argv) ? argv : []).find((a) => typeof a === 'string' && /^defter:/i.test(a)) ?? null;

/** Seçili düz metin -> Markdown: işaretler kaçışlanır, paragraflar korunur. */
export const plainToMarkdown = (text) =>
  escapeMarkdown(text)
    .split('\n')
    .map((l) => l.replace(/^(\s*)(?=(?:-{3,}|={3,}|\|)\s*)/, (m) => (l.trim() ? m + '\\' : m)).replace(/^(\s*)([-+]|#{1,6}|\d{1,9}[.)])(?=\s|$)/, (_m, s, mark) => s + (mark.length > 1 && /\d/.test(mark) ? mark.slice(0, -1) + '\\' + mark.slice(-1) : '\\' + mark)).replace(/^(\s*)>/, '$1\\>').replace(/^ {4,}|^\t+/, ''))
    .join('\n');

/**
 * @param {{ title: string, url: string, author?: string, date?: string, site?: string, tags?: string[], saved: string, markdown: string }} page
 */
export function clipNote({ title, url, author = '', date = '', site = '', tags = [], saved, markdown }) {
  const heading = escapeMarkdown(title.replace(/\s+/g, ' ').trim());
  const head = frontmatter([
    ['kaynak', url],
    ['site', site],
    ['yazar', author],
    ['tarih', date ? { type: 'date', value: date } : null],
    ['kaydedilme', { type: 'date', value: saved }],
    ['tags', [...new Set(tags.map(cleanTag).filter(Boolean))]],
  ]);
  return `${head}# ${heading || L('Adsız')}\n\n${markdown.trim()}\n`;
}

/** Kasada olmayan bir not yolu. taken: var olan yollar (katlanmış karşılaştırma işlevi). */
export function freeNotePath(dir, title, taken) {
  const parts = String(dir ?? '').split(/[\\/]/).filter((p) => p.trim()).map((p) => cleanName(p, 'Web'));
  const base = [...parts, cleanName(title, 'Web sayfası')] // i18n-ignore: üretilen dosya adı
   .join('/');
  for (let i = 1; ; i++) {
    const path = `${base}${i > 1 ? ' ' + i : ''}.md`;
    if (!taken(path)) return path;
  }
}

/** Markdown'daki görsel adreslerini kaydedilen dosyalara çevirir. saved: adres -> kasa yolu */
export function localizeImages(markdown, saved) {
  return markdown.replace(/!\[([^\]\n]*)\]\((https?:[^()\s]+)\)/g, (all, _alt, url) => {
    const path = saved.get(url);
    return path ? `![[${path.slice(path.lastIndexOf('/') + 1)}]]` : all;
  });
}

/** İçeriğin ilk baytlarından görsel türü; tanınmıyorsa (HTML, SVG, betik…) null. */
export function sniffImage(b) {
  const at = (i, ...v) => v.every((x, k) => b[i + k] === x);
  const str = (i, s) => at(i, ...[...s].map((c) => c.charCodeAt(0)));
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpg';
  if (str(0, 'GIF8')) return 'gif';
  if (str(0, 'RIFF') && str(8, 'WEBP')) return 'webp';
  if (str(4, 'ftypavif') || str(4, 'ftypavis')) return 'avif';
  if (str(0, 'BM') && b.length > 26 && b[14] >= 12) return 'bmp';
  return null;
}
