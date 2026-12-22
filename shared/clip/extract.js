// Web sayfasından asıl yazıyı ayıklar (Readability yaklaşımının küçük bir uyarlaması): menü, reklam, yorum ve yan
// sütunlar atılır, metin yoğunluğu en yüksek kapsayıcı bulunur. Saf işlevlerdir; ağa ya da DOM'a dokunmaz.
import { cleanText, descendants, findAll, findFirst, isElement, parseHtml, textOf } from '../html.js';
import { htmlToMarkdown } from '../html-md.js';

const set = (s) => new Set(s.split(' '));
const DROP = set('script style noscript template nav footer form button select textarea dialog aside object embed applet');
const UNLIKELY =
  /(?:^|[\s_-])(?:ad|ads|advert\w*|banner|breadcrumbs?|combx|comments?|yorumlar|community|consent|cookies?|disqus|extra|gdpr|legends|login|menu|masthead|modal|navbar|navigation|newsletter|outbrain|pager|pagination|paywall|popup|print-only|promo\w*|recommend\w*|related\w*|ilgili|remark|replies|rss|share\w*|shar(?:e|ing)-?\w*|paylas\w*|shoutbox|sidebar|skip-?\w*|skyscraper|social\w*|sponsor\w*|subscribe\w*|taboola|toolbar|tooltip|widget\w*|mw-editsection|noprint|navbox\w*|mw-jump-link|reflist-?columns)(?=$|[\s_-])/i;
const LIKELY = /(?:^|[\s_-])(?:article\w*|body|content|entry\w*|main|page|post\w*|story\w*|text|yazi|icerik|haber|h-entry|markdown-body)(?=$|[\s_-])/i;
const HIDDEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;

const names = (el) => `${el.attrs.class ?? ''} ${el.attrs.id ?? ''}`.slice(0, 500);
const parentsOf = function* (el) {
  for (let p = el.parent; p && p.tag !== '#root'; p = p.parent) yield p;
};

function metaMap(root) {
  const out = new Map();
  for (const m of findAll(root, 'meta')) {
    const value = cleanText(m.attrs.content);
    if (!value) continue;
    for (const key of [m.attrs.property, m.attrs.name, m.attrs.itemprop]) {
      for (const k of (key ?? '').toLowerCase().split(/\s+/)) if (k && !out.has(k)) out.set(k, value);
    }
  }
  return out;
}

/** JSON-LD içindeki ilk makale benzeri nesne. */
function jsonLd(root) {
  const seen = [];
  const visit = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 6 || seen.length > 200) return;
    if (Array.isArray(o)) return o.slice(0, 50).forEach((x) => visit(x, depth + 1));
    seen.push(o);
    if (o['@graph']) visit(o['@graph'], depth + 1);
  };
  for (const s of findAll(root, (n) => n.tag === 'script' && /ld\+json/i.test(n.attrs.type ?? '')).slice(0, 20)) {
    const raw = s.children[0]?.text ?? '';
    if (raw.length > 500_000) continue;
    try {
      visit(JSON.parse(raw), 0);
    } catch {}
  }
  return seen.find((o) => /Article|Posting|Report|Recipe|WebPage/.test(String(o['@type'])) && (o.headline || o.datePublished || o.author)) ?? null;
}
const asName = (v) => {
  const list = (Array.isArray(v) ? v : [v]).slice(0, 5).map((a) => (typeof a === 'string' ? a : typeof a?.name === 'string' ? a.name : '')).map(cleanText);
  return list.filter((n) => n && !/^https?:/i.test(n)).join(', ');
};

/** Tarih metninden ISO biçimi (gün; saat varsa atılır); okunamazsa ''. */
export function pageDate(text) {
  const s = cleanText(text);
  const iso = /^(\d{4})-(\d\d)-(\d\d)/.exec(s);
  if (iso) return Number(iso[2]) >= 1 && Number(iso[2]) <= 12 && Number(iso[3]) >= 1 && Number(iso[3]) <= 31 ? iso[0] : '';
  if (!/\d{4}/.test(s) || s.length > 60) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 1900 || d.getFullYear() > 2200) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Başlığın sonundaki site adını atar: "Yazı | Site". */
function cleanTitle(title, site) {
  const t = cleanText(title);
  const parts = t.split(/\s+[|–—·»-]\s+/);
  if (parts.length < 2) return t;
  const last = parts.at(-1);
  if (site && last.toLowerCase() === site.toLowerCase()) return t.slice(0, t.lastIndexOf(last)).replace(/\s+[|–—·»-]\s*$/, '');
  return / [|»] /.test(t) && parts[0].split(' ').length >= 3 ? parts[0] : t;
}

export function metadata(root, url) {
  const meta = metaMap(root);
  const ld = jsonLd(root);
  const get = (...keys) => keys.map((k) => meta.get(k)).find(Boolean) ?? '';
  const host = new URL(url).hostname.replace(/^www\./, '');
  const site = get('og:site_name', 'application-name') || asName(ld?.publisher) || host;
  const h1 = findAll(root, 'h1').map((h) => cleanText(textOf(h))).filter(Boolean);
  const titleEl = findFirst(root, 'title');
  const title = cleanText(get('og:title', 'twitter:title') || (typeof ld?.headline === 'string' ? ld.headline : '')) || cleanTitle(titleEl ? textOf(titleEl) : '', site) || h1[0] || host;
  const byline = findFirst(root, (n) => /(?:^|\s)author(?:\s|$)/.test(n.attrs.rel ?? '') || n.attrs.itemprop === 'author' || /(?:^|\s)(?:byline|p-author|author-name|yazar)(?:\s|$)/i.test(n.attrs.class ?? ''));
  const metaAuthor = [get('author'), get('article:author'), get('dc.creator'), get('parsely-author')].find((a) => a && !/^https?:|^@/i.test(a)) ?? '';
  const author = cleanText(asName(ld?.author) || metaAuthor || (byline ? textOf(byline) : '')).replace(/^(?:by|yazan|yazar)\s*:?\s+/i, '');
  const time = findFirst(root, (n) => n.tag === 'time' && !!n.attrs.datetime);
  const date =
    [get('article:published_time'), ld?.datePublished, get('datepublished', 'date', 'dc.date', 'dc.date.issued', 'pubdate', 'parsely-pub-date', 'sailthru.date'), time?.attrs.datetime]
      .filter((d) => typeof d === 'string')
      .map(pageDate)
      .find(Boolean) ?? '';
  return { title: title.slice(0, 300), author: author.length > 120 ? '' : author, date, site: site.slice(0, 120), description: cleanText(get('og:description', 'description')).slice(0, 500) };
}

function linkDensity(el, text = cleanText(textOf(el))) {
  if (!text) return 0;
  let n = 0;
  for (const a of findAll(el, 'a')) n += cleanText(textOf(a)).length * (/^#/.test(a.attrs.href ?? '') ? 0.3 : 1);
  return Math.min(1, n / text.length);
}

/** Asıl yazıyla ilgisi olmayan öğeleri ağaçtan çıkarır. */
function prune(root) {
  const walk = (node) => {
    node.children = node.children.filter((c) => {
      if (!isElement(c)) return true;
      if (DROP.has(c.tag) || 'hidden' in c.attrs || HIDDEN.test(c.attrs.style ?? '') || (c.attrs['aria-hidden'] === 'true' && c.tag !== 'math' && !/mwe-math|katex/.test(c.attrs.class ?? ''))) return false;
      if (/^(?:navigation|banner|contentinfo|complementary|search|menu|menubar|dialog|alert)$/.test(c.attrs.role ?? '')) return false;
      if (c.tag === 'header' && ![...parentsOf(c)].some((p) => p.tag === 'article' || p.tag === 'main')) return false;
      const n = names(c);
      if (c.tag !== 'body' && c.tag !== 'article' && c.tag !== 'main' && c.tag !== 'html' && UNLIKELY.test(n) && !LIKELY.test(n) && !findFirst(c, (x) => x.tag === 'article' || x.tag === 'main')) return false;
      walk(c);
      return true;
    });
  };
  walk(root);
}

/** En çok yazı içeren kapsayıcı. */
function mainContent(root) {
  const body = findFirst(root, 'body') ?? root;
  const scores = new Map();
  const base = (el) => ({ div: 5, article: 15, main: 12, section: 4, pre: 3, td: 3, blockquote: 3, ol: -3, ul: -3, dl: -3, form: -3, header: -5, li: -3 })[el.tag] ?? 0;
  const add = (el, n) => {
    if (!scores.has(el)) scores.set(el, base(el) + (LIKELY.test(names(el)) ? 25 : 0) - (UNLIKELY.test(names(el)) ? 25 : 0));
    scores.set(el, scores.get(el) + n);
  };
  for (const el of descendants(body)) {
    const leafDiv = el.tag === 'div' && !el.children.some((c) => isElement(c) && /^(?:div|p|ul|ol|table|section|article|h[1-6]|pre|blockquote|figure)$/.test(c.tag));
    if (!/^(?:p|pre|td|blockquote|li)$/.test(el.tag) && !leafDiv) continue;
    const text = cleanText(textOf(el));
    if (text.length < 25) continue;
    const score = 1 + (text.match(/[,،、]/g)?.length ?? 0) + Math.min(Math.floor(text.length / 100), 3);
    let level = 0;
    for (const p of parentsOf(el)) {
      if (level > 4) break;
      add(p, score / (level === 0 ? 1 : level === 1 ? 2 : level * 3));
      level++;
    }
  }
  let best = null;
  let top = 0;
  for (const [el, raw] of scores) {
    if (el.tag === 'body' || el.tag === 'html') continue;
    const score = raw * (1 - linkDensity(el));
    scores.set(el, score);
    if (score > top) (best = el), (top = score);
  }
  // Yazı açıkça işaretlenmişse (tek <article>, itemprop=articleBody) ve kazanan onun içindeyse ya da ona yakınsa o alınır.
  const marked = findAll(body, (n) => /articlebody/i.test(n.attrs.itemprop ?? ''));
  const articles = findAll(body, 'article');
  const hint = marked.length === 1 ? marked[0] : articles.length === 1 ? articles[0] : null;
  if (hint && cleanText(textOf(hint)).length > 250 && (!best || best === hint || [...parentsOf(best)].includes(hint))) return hint;
  if (!best) return findFirst(body, 'main') ?? body;
  // Puanı kazanana yakın kardeşler (bölünmüş yazılar) varsa ortak üst öğe alınır.
  const siblings = best.parent?.children.filter((c) => isElement(c) && c !== best) ?? [];
  const keep = siblings.filter((c) => {
    if ((scores.get(c) ?? 0) >= Math.max(10, top * 0.2)) return true;
    const text = cleanText(textOf(c));
    return c.tag === 'p' && text.length > 80 && linkDensity(c, text) < 0.25;
  });
  if (!keep.length) return best;
  const order = best.parent.children.filter((c) => c === best || keep.includes(c));
  return { tag: 'div', attrs: {}, parent: best.parent.parent, children: order };
}

/** Yazının içinde kalan bağlantı yığınları ve boş kutular. */
function tidy(el) {
  const walk = (node) => {
    node.children = node.children.filter((c) => {
      if (!isElement(c)) return true;
      walk(c);
      if (/^(?:div|section|ul|ol|table)$/.test(c.tag)) {
        const text = cleanText(textOf(c));
        const media = !!findFirst(c, (n) => /^(?:img|video|audio|picture|iframe|math|pre|input)$/.test(n.tag));
        if (!text && !media) return false;
        const links = findAll(c, 'a').length;
        if (!media && links >= 3 && text.length < 400 && linkDensity(c, text) > 0.7) return false;
      }
      return true;
    });
  };
  walk(el);
}

/**
 * @param {string} html
 * @param {string} url sayfanın (yönlendirmelerden sonraki) adresi
 * @returns {{ title: string, author: string, date: string, site: string, description: string, markdown: string, images: string[], partial: boolean }}
 *   images: Markdown'da geçen mutlak görsel adresleri; partial: asıl yazı ayırt edilemedi, sayfanın tamamı alındı
 */
export function extractPage(html, url) {
  const root = parseHtml(html);
  const info = metadata(root, url);
  let base = url;
  const baseEl = findFirst(root, (n) => n.tag === 'base' && !!n.attrs.href);
  if (baseEl) {
    try {
      const b = new URL(baseEl.attrs.href, url);
      if (/^https?:$/.test(b.protocol)) base = b.href;
    } catch {}
  }
  const images = [];
  const convert = (node) =>
    htmlToMarkdown(node, {
      base,
      image(src, alt, el) {
        if (el.tag !== 'img') return undefined; // video ve ses bağlantı olarak kalır
        if (/^data:/i.test(src) || el.attrs.width === '1' || el.attrs.height === '1') return null;
        let abs;
        try {
          abs = new URL(src, base);
        } catch {
          return null;
        }
        if (!/^https?:$/.test(abs.protocol) || abs.href.length > 2000) return null;
        const clean = abs.href.replace(/[\s()<>[\]\\|"`]/g, (c) => (c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c)));
        if (!images.includes(clean)) images.push(clean);
        return `![${alt}](${clean})`;
      },
    });
  prune(root);
  const node = mainContent(root);
  tidy(node);
  let markdown = convert(node);
  let partial = false;
  if (markdown.length < 200) {
    // Ayıklama neredeyse boş kaldıysa gövdenin tamamı verilir (liste sayfaları, çok kısa sayfalar).
    images.length = 0;
    const all = parseHtml(html);
    for (const el of [...descendants(all)]) if (/^(?:nav|footer|form)$/.test(el.tag)) el.children = [];
    const whole = convert(findFirst(all, 'body') ?? all);
    partial = whole.length > markdown.length * 1.5;
    if (partial) markdown = whole;
    else {
      images.length = 0;
      markdown = convert(node);
    }
  }
  // Notun başlığı zaten sayfa başlığıdır; aynı <h1> yinelenmesin.
  const key = (s) => cleanText(s).replace(/[\\*_`]/g, '').toLowerCase();
  const first = /^#{1,2} ([^\n]+)\n*/.exec(markdown);
  if (first && (key(first[1]) === key(info.title) || key(info.title).startsWith(key(first[1]) + ' '))) markdown = markdown.slice(first[0].length);
  return { ...info, markdown, images: images.filter((u) => markdown.includes(u)), partial };
}
