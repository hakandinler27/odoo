// HTML ağacını (shared/html.js) Onedaisy Note'un Markdown'ına çevirir. Web sayfası kaydetme, biçimli yapıştırma,
// Evernote ve HTML içe aktarma ortak kullanır. Çıktıda ham HTML bulunmaz; Markdown'da anlamı olan karakterler
// kaçışlanır ki sayfadaki düz metin bağlantıya, etikete, formüle ya da yoruma dönüşmesin.
import { L } from './i18n.js';
import { cleanText, findFirst, hasClass, isElement, parseHtml, styleOf, textOf } from './html.js';

const set = (s) => new Set(s.split(' '));
const BLOCK = set(
  'address article aside blockquote body center dd details dialog dir div dl dt en-note fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr html legend li main menu nav ol p pre section summary table tbody td tfoot th thead tr ul caption',
);
const SKIP = set('script style noscript template head title meta link base button select svg canvas object embed applet map area datalist optgroup option textarea param source track col colgroup rp frame frameset noframes');
const SUPER = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '(': '⁽', ')': '⁾', n: 'ⁿ' };
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '−': '₋', '(': '₍', ')': '₎' };

// Onay kutusu yer tutucuları (özel kullanım alanı); girdideki aynı karakterler baştan atılır.
export const TODO = '\ue000';
export const DONE = '\ue001';
const MAX_COLUMNS = 60;

/**
 * @typedef {object} Options
 * @property {(href: string, text: string, el: any) => string | null | undefined} [link]
 *   undefined: olağan bağlantı; null: yalnız metin; metin: bağlantının yerine yazılacak hazır Markdown
 * @property {(src: string, alt: string, el: any) => string | null | undefined} [image] aynı kural; null: görsel atlanır
 * @property {(el: any) => string | undefined} [element] bilinmeyen öğeler (en-media…) için hazır satır içi Markdown
 * @property {string} [base] göreli adreslerin çözüleceği adres
 * @property {boolean} [styles] style="font-weight:bold" gibi satır içi biçimler de kalın/italik sayılsın
 * @property {boolean} [lineDivs] her <div> bir satırdır (Evernote, Keep); ardışık satırlar tek paragrafta kalır
 * @property {boolean} [escapeTags] metindeki "#sözcük" etiket olmasın
 */

/** @param {string | import('./html.js').HtmlNode} source @param {Options} [opts] @returns {string} */
export function htmlToMarkdown(source, opts = {}) {
  const root = typeof source === 'string' ? parseHtml(source) : source;
  markBlocks(root);
  const text = join(blocks(root, { opts, list: 0, flat: false, marks: '' }));
  return text.replace(/[ \t]+$/gm, (m, at) => (text[at - 1] === '\\' ? ' ' : '')).replace(/\n{3,}/g, '\n\n').trim();
}

/** Her öğeye "kendisi ya da bir torunu blok mu" bilgisini yazar. */
function markBlocks(node) {
  let inner = false;
  for (const c of node.children) if (isElement(c) && !SKIP.has(c.tag)) inner = markBlocks(c) || inner;
  node.innerBlock = inner;
  return (node.block = inner || BLOCK.has(node.tag));
}

const hidden = (el) => el.tag === 'input' ? el.attrs.type === 'hidden' : 'hidden' in el.attrs || /(?:^|;)\s*display\s*:\s*none/i.test(el.attrs.style ?? '') || hasClass(el, /(?:^|\s)katex-html(?:\s|$)/);

// ---------- Metin ----------

const isWord = (c) => !!c && /[\p{L}\p{N}]/u.test(c);

export function escapeMarkdown(text, { tags = true } = {}) {
  const lastDollar = text.lastIndexOf('$');
  return text.replace(/[\\`*_[<&$]|~~|==|%%|#(?=[\p{L}\p{N}_])/gu, (m, at) => {
    const prev = text[at - 1];
    const next = text[at + m.length];
    switch (m) {
      case '\\':
        return next && /[!-/:-@[-`{-~]/.test(next) ? '\\\\' : m;
      case '`':
        return '\\`';
      case '*':
        return (!prev || prev === ' ') && (!next || next === ' ') && at > 0 ? m : '\\*';
      case '_':
        return isWord(prev) && isWord(next) ? m : '\\_';
      case '[':
        return next === '[' || prev === '[' || next === '^' || /^\[[^\]\n]{0,300}\][([:]/.test(text.slice(at, at + 304)) ? '\\[' : m;
      case '<':
        return next && /[A-Za-z/!?]/.test(next) ? '\\<' : m;
      case '&':
        return /^&(?:#\d{1,8}|#[xX][\da-fA-F]{1,7}|[A-Za-z][A-Za-z\d]{1,31});/.test(text.slice(at, at + 40)) ? '\\&' : m;
      case '$':
        return next === '$' || prev === '$' || (at < lastDollar && next && !/\s/.test(next)) ? '\\$' : m;
      case '~~':
        return '\\~\\~';
      case '==':
        return '=\\=';
      case '%%':
        return '%\\%';
      default: // #etiket
        return tags && (at === 0 || /[\s(]/.test(prev)) ? '\\#' : m;
    }
  });
}

/** Satır başında liste, başlık, alıntı, çizgi gibi okunacak düz metni kaçışlar. */
const escapeLineStart = (line) =>
  line
    .replace(/^(\s*)([-+])(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)(#{1,6})(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)>/, '$1\\>')
    .replace(/^(\s*)(-{3,}|={2,}|~{3,}|(?:- ?){3,})(\s*)$/, '$1\\$2$3');

/** Satır içi parçaları bir paragrafa toplar: boşluklar sadeleşir, <br> satır sonu olur. */
function tidy(run) {
  return run
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function wrap(mark, inner) {
  if (!inner.trim()) return inner;
  // Boş satırı aşan vurgu Markdown'da geçersizdir: her parça ayrı sarılır.
  if (/\n\s*\n/.test(inner)) return inner.split(/(\n\s*\n)/).map((p) => (p.trim() ? wrap(mark, p) : p)).join('');
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  return m[1] + mark + m[2] + mark + m[3];
}

const mapChars = (text, table) => ([...text].every((c) => Object.hasOwn(table, c)) ? [...text].map((c) => table[c]).join('') : null);

/** Bağlantı hedefini Markdown'a yazılabilir hale getirir; izin verilmeyen şema (javascript:, data:…) null döner. */
export function safeHref(href, base) {
  let url = String(href ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!url) return null;
  if (base) {
    try {
      url = new URL(url, base).href;
    } catch {
      return null;
    }
  }
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(url)?.[1].toLowerCase();
  if (scheme && !['http', 'https', 'mailto', 'tel'].includes(scheme)) return null;
  return url.length > 4000 ? null : url.replace(/[\s<>()[\]\\|"`]/g, (c) => (c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c)));
}

function codeSpan(text) {
  const s = text.replace(/\s+/g, ' ');
  if (!s.trim()) return s;
  const runs = s.match(/`+/g) ?? [];
  let n = 1;
  while (runs.some((r) => r.length === n)) n++;
  const tick = '`'.repeat(n);
  const pad = /^`|`$/.test(s) ? ' ' : '';
  return tick + pad + s.trim() + pad + tick;
}

// ---------- Satır içi ----------

function append(out, piece) {
  // "!" ile biten metnin ardından gelen bağlantı görsele dönüşmesin.
  if (piece.startsWith('[') && out.endsWith('!') && !out.endsWith('\\!')) return out.slice(0, -1) + '\\!' + piece;
  return out + piece;
}

function inlineChildren(node, ctx) {
  let out = '';
  for (const c of node.children) out = append(out, inline(c, ctx));
  return out;
}

function plainText(raw, ctx) {
  const text = raw.replace(/[\ue000\ue001\u200b\ufeff\u00ad]/g, '').replace(/[\s\u00a0]+/g, ' ');
  return escapeMarkdown(text, { tags: ctx.opts.escapeTags !== false });
}

function marked(node, ctx, key, mark, inner = null) {
  if (ctx.marks.includes(key)) return inner ?? inlineChildren(node, ctx);
  return wrap(mark, inner ?? inlineChildren(node, { ...ctx, marks: ctx.marks + key }));
}

function imageSource(el) {
  const a = el.attrs;
  const lazy = a['data-src'] || a['data-original'] || a['data-lazy-src'] || a['data-actualsrc'];
  const src = a.src && !/^data:image\/(?:gif|svg|png);/i.test(a.src.slice(0, 20)) ? a.src : '';
  const largest = (list) => {
    let best = null;
    for (const m of String(list ?? '').slice(0, 20000).matchAll(/(\S+?)(?:\s+([\d.]+)([wx]))?\s*(?:,\s+|,?$)/g)) {
      const size = m[2] ? Number(m[2]) * (m[3] === 'x' ? 1000 : 1) : 1;
      if (m[1] && !m[1].startsWith('data:') && (!best || size > best.size)) best = { url: m[1], size };
    }
    return best?.url;
  };
  const picture = el.parent?.tag === 'picture' ? el.parent.children.find((c) => isElement(c) && c.tag === 'source' && (c.attrs.srcset || c.attrs['data-srcset'])) : null;
  return lazy || src || largest(a['data-srcset']) || largest(a.srcset) || largest(picture?.attrs['data-srcset'] ?? picture?.attrs.srcset) || a.src || '';
}

function image(el, ctx) {
  const { opts } = ctx;
  // Vikipedi: formülün görsel yedeği (formülün kendisi zaten yazıldı).
  if (hasClass(el, /mwe-math-fallback/)) return '';
  const src = imageSource(el);
  const alt = cleanText(el.attrs.alt || el.attrs.title).replace(/[[\]|\\`*_]/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 300);
  if (!src) return '';
  const custom = opts.image?.(src, alt, el);
  if (custom === null) return '';
  if (custom !== undefined) return custom;
  // 1×1 izleme pikselleri
  if (el.attrs.width === '1' || el.attrs.height === '1') return '';
  const url = safeHref(src, opts.base);
  return url && !/^(?:mailto|tel):/i.test(url) ? `![${alt}](${url})` : '';
}

function link(el, ctx) {
  const { opts } = ctx;
  const href = (el.attrs.href ?? '').trim();
  const inner = tidy(inlineChildren(el, ctx)).replace(/\s*\n\s*/g, ' ');
  if (!href || ctx.inLink) return inlineChildren(el, ctx);
  const plain = cleanText(textOf(el));
  const custom = opts.link?.(href, plain, el);
  if (custom === null) return inner;
  if (custom !== undefined) return custom;
  if (/^#/.test(href)) return inner; // Sayfa içi çapa
  const url = safeHref(href, opts.base);
  if (!url) return inner;
  if (!inner) return '';
  // Büyütülmüş hâline bağlanan görsel: yalnız görsel kalsın.
  if (/^!\[[^\]]*\]\([^)]*\)$/.test(inner) && /\.(?:png|jpe?g|gif|webp|avif|svg)(?:[?#].*)?$/i.test(url)) return inner;
  if (plain === url || plain === href) return /^https?:/i.test(url) ? `<${url}>` : inner;
  const lead = /^\s/.test(textOf(el)) ? ' ' : '';
  const tail = /\s$/.test(textOf(el)) ? ' ' : '';
  return `${lead}[${inner.replace(/\](?=[([:])/g, '\\]')}](${url})${tail}`;
}

function math(el) {
  const note = findFirst(el, (n) => n.tag === 'annotation' && /tex/i.test(n.attrs.encoding ?? ''));
  const tex = (note ? textOf(note) : (el.attrs.alttext ?? '')).trim().replace(/^\{\\displaystyle ([\s\S]*)\}$/, '$1').replace(/\s+/g, ' ').trim();
  if (!tex) return cleanText(textOf(el));
  return el.attrs.display === 'block' ? `$$${tex}$$` : `$${tex}$`;
}

function inline(node, ctx) {
  if (!isElement(node)) return plainText(node.text, ctx);
  const el = node;
  const { opts } = ctx;
  const custom = opts.element?.(el);
  if (custom !== undefined) return custom;
  if (SKIP.has(el.tag) || hidden(el)) return '';
  switch (el.tag) {
    case 'br':
      return '\n';
    case 'strong':
    case 'b': {
      // Google Dokümanlar bütün içeriği <b style="font-weight:normal"> ile sarar.
      if (/^(?:normal|400)$/.test(styleOf(el)['font-weight'] ?? '')) return inlineChildren(el, ctx);
      return marked(el, ctx, 'b', '**');
    }
    case 'em':
    case 'i':
    case 'cite':
    case 'dfn':
      if (el.tag === 'i' && !textOf(el).trim()) return ''; // simge yazı tipleri
      return marked(el, ctx, 'i', '*');
    case 'del':
    case 's':
    case 'strike':
      return marked(el, ctx, 's', '~~');
    case 'mark':
      return marked(el, ctx, 'm', '==');
    case 'code':
    case 'kbd':
    case 'samp':
    case 'tt':
      // `$= …` Dataview'da satır içi JS sorgusudur; kod olarak yazılmaz.
      return /^\s*\$=/.test(textOf(el)) ? escapeMarkdown(textOf(el)) : codeSpan(textOf(el).replace(/[\ue000\ue001]/g, ''));
    case 'pre':
    case 'listing':
      return codeSpan(textOf(el));
    case 'sup':
    case 'sub': {
      const text = textOf(el).trim();
      const mapped = text.length <= 12 ? mapChars(text, el.tag === 'sup' ? SUPER : SUB) : null;
      return findFirst(el, 'a') || !mapped ? inlineChildren(el, ctx) : mapped;
    }
    case 'q':
      return `“${inlineChildren(el, ctx)}”`;
    case 'a':
      return link(el, ctx);
    case 'img':
      return image(el, ctx);
    case 'math':
      return math(el);
    case 'input':
      return el.attrs.type?.toLowerCase() === 'checkbox' ? ('checked' in el.attrs ? DONE : TODO) : '';
    case 'video':
    case 'audio': {
      const src = el.attrs.src || findFirst(el, (n) => n.tag === 'source' && n.attrs.src)?.attrs.src;
      const local = src && opts.image?.(src, '', el);
      if (typeof local === 'string') return local;
      const url = src && safeHref(src, opts.base);
      return url ? `[${el.tag === 'video' ? 'Video' : L('Ses@@bağlantı')}](${url})` : '';
    }
    case 'iframe': {
      const url = safeHref(el.attrs.src || el.attrs['data-src'], opts.base);
      return url && /^https?:/.test(url) && /youtu|vimeo|dailymotion|maps|spotify|soundcloud|codepen/i.test(url) ? `[${escapeMarkdown(cleanText(el.attrs.title) || L('Gömülü içerik')).replace(/[[\]]/g, ' ')}](${url})` : '';
    }
    default: {
      if (opts.styles && el.attrs.style) {
        const st = styleOf(el);
        let out = null;
        const bold = /^(?:bold|bolder|[6-9]00)$/.test(st['font-weight'] ?? '');
        const italic = /^(?:italic|oblique)/.test(st['font-style'] ?? '');
        const strike = /line-through/.test((st['text-decoration'] ?? '') + (st['text-decoration-line'] ?? ''));
        let marks = ctx.marks;
        for (const [on, key] of [[bold, 'b'], [italic, 'i'], [strike, 's']]) if (on) marks += key;
        if (bold || italic || strike) {
          out = inlineChildren(el, { ...ctx, marks });
          if (strike && !ctx.marks.includes('s')) out = wrap('~~', out);
          if (italic && !ctx.marks.includes('i')) out = wrap('*', out);
          if (bold && !ctx.marks.includes('b')) out = wrap('**', out);
          return out;
        }
      }
      const out = inlineChildren(el, ctx);
      // Tek satıra sıkıştırılan bloklar (tablo hücresi, başlık) arasında boşluk kalsın.
      return BLOCK.has(el.tag) ? ` ${el.tag === 'li' ? '• ' : ''}${out} ` : out;
    }
  }
}

// ---------- Bloklar ----------
// Blok: { k: tür, t: metin }. Ardışık 'line' ve 'task' blokları tek satır sonuyla, ötekiler boş satırla ayrılır.

function join(list) {
  let out = '';
  let prev = null;
  for (const b of list) {
    if (b.k === 'gap') {
      if (prev) prev = 'gap';
      continue;
    }
    if (!b.t.trim()) continue;
    if (out) out += b.k === prev && (prev === 'line' || prev === 'task') ? '\n' : '\n\n';
    out += b.t;
    prev = b.k;
  }
  return out;
}

const indent = (text, pad) => text.replace(/\n(?=[^\n])/g, '\n' + pad);

/** Satır içi parça dizisini paragraf (ve satır başındaki onay kutuları için görev) bloklarına çevirir. */
function paragraph(run, kind = 'p') {
  const out = [];
  for (const part of tidy(run).split(/\n\n/)) {
    let lines = [];
    const flush = () => {
      const text = lines.map(escapeLineStart).join('\n').trim();
      if (text) out.push({ k: kind, t: text });
      lines = [];
    };
    for (const raw of part.split('\n')) {
      const line = raw.trim();
      if (line[0] === TODO || line[0] === DONE) {
        flush();
        out.push({ k: 'task', t: `- [${line[0] === DONE ? 'x' : ' '}] ${line.slice(1).trim()}` });
      } else lines.push(line);
    }
    flush();
  }
  for (const b of out) b.t = b.t.replaceAll(TODO, '☐').replaceAll(DONE, '☑');
  return out;
}

const oneLine = (text) => tidy(text).replace(/\s*\n\s*/g, ' ').replaceAll(TODO, '☐ ').replaceAll(DONE, '☑ ');

function blocks(node, ctx) {
  const out = [];
  let run = '';
  const flush = () => {
    if (run.trim()) pushAll(out, paragraph(run));
    run = '';
  };
  for (const c of node.children) {
    if (!isElement(c)) {
      run = append(run, plainText(c.text, ctx));
      continue;
    }
    if (SKIP.has(c.tag) || hidden(c)) continue;
    const custom = ctx.opts.element?.(c);
    if (custom !== undefined) {
      run = append(run, custom);
      continue;
    }
    const asInline = !c.block || (c.tag === 'a' && c.attrs.href && textOf(c).length < 400 && !findFirst(c, (n) => /^(?:ul|ol|table|pre|h[1-6]|figure)$/.test(n.tag)));
    if (asInline) {
      run = append(run, inline(c, ctx));
      continue;
    }
    flush();
    pushAll(out, block(c, ctx));
  }
  flush();
  return out;
}

const GUTTER = /(?:^|\s)(?:gutter|line-?numbers?(?:-rows)?|lineno|linenos|blob-num)(?:\s|$)/i;
function preText(node) {
  let out = '';
  for (const c of node.children) {
    if (!isElement(c)) out += c.text;
    else if (c.tag === 'br') out += '\n';
    else if (!hasClass(c, GUTTER) && c.tag !== 'button' && c.tag !== 'style' && c.tag !== 'script') {
      const text = preText(c);
      out += /^(?:div|li|p|tr)$/.test(c.tag) && text && !text.endsWith('\n') ? text + '\n' : text;
    }
  }
  return out;
}

/**
 * Kod bloğunda bırakılan diller. Eklentiler (dataviewjs, templater, js-engine…) ve Onedaisy Note'un tablo bloğu kod
 * bloklarını dil adına göre çalıştırır; web'den gelen bir sayfa bunları tetikleyemesin diye yalnız bilinen
 * programlama dilleri geçer, gerisi dilsiz yazılır.
 */
const LANGUAGES = new Set(
  ('ada apache apacheconf applescript arduino asm assembly awk bash basic bat batch bibtex c c# c++ clojure cmake cobol coffeescript console cpp cs csharp css csv d dart delphi diff docker dockerfile dos ' +
    'elixir elm erl erlang f# fish fortran fsharp gherkin git glsl go golang gradle graphql groovy h haml handlebars haskell hcl hpp hs html http ini java javascript jinja js json json5 jsonc jsx julia kotlin kt ' +
    'latex less lisp log lua make makefile markdown math matlab md mermaid mjs mysql nginx nim nix objc objective-c objectivec ocaml pascal perl pgsql php pl plsql postgresql powershell prolog properties proto protobuf ps1 pug py python python3 ' +
    'r rb reg regex rs rst ruby rust sas sass scala scheme scss sh shell shell-session solidity sql svelte svg swift tcl terraform tex toml ts tsx typescript v vb vba vbnet verilog vhdl vim vue wasm xhtml xml yaml yml zig zsh').split(' '),
);
export const safeLanguage = (lang) => (LANGUAGES.has(String(lang).toLowerCase()) ? String(lang).toLowerCase() : '');
/** Hazır Markdown'daki kod bloklarının dilini aynı kuraldan geçirir. */
export const safeFences = (md) =>
  md.replace(/^([ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*)(`{3,}|~{3,})[ \t]*([^\n]*)$/gm, (all, pre, fence, info) => (info.includes('`') ? all : pre + fence + safeLanguage(info.trim().split(/[\s{:]/)[0])));

const LANGUAGE = /(?:^|\s)(?:language|lang|highlight-source|brush:?)[-\s]?([\w+#-]{1,20})/i;
function language(el) {
  for (const n of [el, ...el.children.filter(isElement), el.parent]) {
    if (!n) continue;
    const m = LANGUAGE.exec(n.attrs.class ?? '');
    const lang = n.attrs['data-lang'] || n.attrs['data-language'] || m?.[1];
    if (lang && safeLanguage(lang)) return safeLanguage(lang);
  }
  return '';
}

export function fenced(code, lang = '') {
  const longest = Math.max(2, maxOf(code.match(/`{3,}/g) ?? []));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${lang}\n${code}\n${fence}`;
}

function block(el, ctx) {
  switch (el.tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const text = oneLine(inlineChildren(el, { ...ctx, marks: ctx.marks + 'b' }));
      return text ? [{ k: 'h', t: `${'#'.repeat(Number(el.tag[1]))} ${text}` }] : [];
    }
    case 'hr':
      return [{ k: 'hr', t: '---' }];
    case 'pre':
    case 'listing': {
      const code = preText(el).replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
      return code ? [{ k: 'code', t: fenced(code, language(el)) }] : [];
    }
    case 'blockquote': {
      const text = join(blocks(el, ctx));
      return text ? [{ k: 'quote', t: quote(text) }] : [];
    }
    case 'details': {
      const summary = el.children.find((c) => isElement(c) && c.tag === 'summary');
      const title = summary ? oneLine(inlineChildren(summary, ctx)) : '';
      const body = join(blocks({ ...el, children: el.children.filter((c) => c !== summary) }, ctx));
      return title || body ? [{ k: 'quote', t: quote(`[!note]- ${title || L('Ayrıntılar')}${body ? '\n' + body : ''}`) }] : [];
    }
    case 'ul':
    case 'ol':
    case 'menu':
    case 'dir':
      return list(el, ctx);
    case 'li':
      return list({ tag: 'ul', attrs: {}, children: [el], parent: el.parent }, ctx);
    case 'table':
      return table(el, ctx);
    case 'dt': {
      const text = oneLine(inlineChildren(el, { ...ctx, marks: ctx.marks + 'b' }));
      return text ? [{ k: 'line', t: `**${text}**` }] : [];
    }
    case 'figcaption': {
      const text = oneLine(inlineChildren(el, { ...ctx, marks: ctx.marks + 'i' }));
      return text ? [{ k: 'p', t: wrap('*', text) }] : [];
    }
    default:
      if (!el.innerBlock) {
        const run = inlineChildren(el, ctx);
        if (ctx.opts.lineDivs && (el.tag === 'div' || el.tag === 'p')) return run.trim() ? paragraph(run, 'line') : [{ k: 'gap', t: '' }];
        return run.trim() ? paragraph(run) : [];
      }
      return blocks(el, ctx);
  }
}

/** `push(...liste)` çok uzun dizilerde yığını taşırır. */
const pushAll = (out, items) => {
  for (const x of items) out.push(x);
};
const maxOf = (rows) => rows.reduce((n, r) => Math.max(n, r.length), 0);

const quote = (text) => text.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n');

function list(el, ctx) {
  const ordered = el.tag === 'ol';
  let n = /^\d{1,8}$/.test(el.attrs.start ?? '') ? Number(el.attrs.start) : 1;
  /** @type {{ body: any[], mark: string }[]} */
  const items = [];
  for (const c of el.children) {
    if (!isElement(c)) {
      if (c.text.trim()) items.push({ mark: ordered ? `${n++}. ` : '- ', body: paragraph(plainText(c.text, ctx)) });
      continue;
    }
    if (SKIP.has(c.tag) || hidden(c)) continue;
    // <ul> doğrudan <ul> içinde (Evernote, eski düzenleyiciler): önceki öğenin alt listesidir.
    if (/^(?:ul|ol)$/.test(c.tag) && items.length) {
      pushAll(items.at(-1).body, list(c, ctx));
      continue;
    }
    const inner = c.tag === 'li' || c.innerBlock ? c : { tag: 'li', attrs: {}, children: [c], parent: el, innerBlock: c.block };
    const body = blocks(inner, ctx);
    const mark = ordered ? `${n++}. ` : '- ';
    const state = ctx.opts.task?.(c, el);
    if (state !== undefined && state !== null) {
      const text = body[0]?.k === 'p' || body[0]?.k === 'line' ? body.shift().t : '';
      body.unshift({ k: 'p', t: `[${state ? 'x' : ' '}] ${text}` });
    } else if (body[0]?.k === 'task') body[0] = { k: 'p', t: body[0].t.slice(2) };
    if (body.length) items.push({ mark, body });
  }
  if (!items.length) return [];
  const isPara = (b) => b.k === 'p' || b.k === 'line' || b.k === 'task';
  const loose = items.some((it) => it.body.filter(isPara).length > 1 || it.body.some((b) => !isPara(b) && b.k !== 'list'));
  const lines = items.map(({ mark, body }) => {
    const text = loose ? join(body) : body.filter((b) => b.t).map((b) => b.t).join('\n');
    const pad = ' '.repeat(mark.length);
    // Öğe doğrudan alt listeyle ya da kodla başlıyorsa işaret kendi satırında kalır.
    return mark + indent(text, pad);
  });
  return [{ k: 'list', t: lines.join(loose ? '\n\n' : '\n') }];
}

/** Tabloya ait satırlar (iç içe tablolarınki değil). */
function rowsOf(tableEl) {
  const rows = [];
  const walk = (node) => {
    for (const c of node.children) {
      if (!isElement(c) || hidden(c)) continue;
      if (c.tag === 'tr') rows.push(c);
      else if (/^(?:thead|tbody|tfoot)$/.test(c.tag)) walk(c);
    }
  };
  walk(tableEl);
  return rows;
}
const cellsOf = (tr) => tr.children.filter((c) => isElement(c) && (c.tag === 'td' || c.tag === 'th'));

function table(el, ctx) {
  const rows = rowsOf(el);
  const cells = rows.map(cellsOf);
  const width = Math.min(maxOf(cells), MAX_COLUMNS);
  const caption = el.children.find((c) => isElement(c) && c.tag === 'caption');
  const complex = (c) => !!findFirst(c, (n) => /^(?:table|pre|h[1-6]|blockquote)$/.test(n.tag));
  if (!width) return blocks(el, ctx);
  // Yerleşim için kullanılan tablo: hücreler sırayla olağan içerik gibi yazılır.
  if (el.attrs.role === 'presentation' || width === 1 || cells.some((r) => r.some(complex))) {
    // Satır numaralı kod tabloları: numara hücresi atılır.
    return cells.flatMap((r) => r.filter((c) => !hasClass(c, GUTTER)).flatMap((c) => blocks(c, ctx)));
  }
  const grid = [];
  const spans = []; // sütun -> kalan satır sayısı (rowspan)
  for (const row of cells) {
    const line = [];
    for (const c of row) {
      while (spans[line.length] > 0) (spans[line.length]--, line.push(''));
      if (line.length >= MAX_COLUMNS) break;
      const text = oneLine(inlineChildren(c, c.tag === 'th' ? { ...ctx, marks: ctx.marks + 'b' } : ctx)).replace(/\\?\|/g, '\\|');
      const across = Math.min(Math.max(Number(c.attrs.colspan) || 1, 1), MAX_COLUMNS - line.length);
      const down = Math.min(Math.max(Number(c.attrs.rowspan) || 1, 1), 1000);
      for (let i = 0; i < across; i++) {
        if (down > 1) spans[line.length] = down - 1;
        line.push(i ? '' : text);
      }
    }
    while (spans[line.length] > 0 && line.length < MAX_COLUMNS) (spans[line.length]--, line.push(''));
    if (line.some(Boolean)) grid.push(line);
  }
  if (!grid.length) return [];
  const cols = maxOf(grid);
  const line = (r) => '| ' + Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ') + ' |';
  const out = [];
  if (caption) out.push(...paragraph(oneLine(inlineChildren(caption, ctx))));
  out.push({ k: 'table', t: [line(grid[0]), '|' + ' --- |'.repeat(cols), ...grid.slice(1).map(line)].join('\n') });
  return out;
}

const STRUCTURE = set('a b strong em i h1 h2 h3 h4 h5 h6 ul ol table blockquote pre code img s del strike mark hr details');
/** Yapıştırılan HTML'de Markdown'da karşılığı olan bir biçim var mı? Yoksa düz metin yapıştırmak daha iyidir. */
export function hasFormatting(root) {
  return !!findFirst(root, (n) => {
    if (n.tag === 'a') return !!n.attrs.href;
    if (n.tag === 'b' || n.tag === 'strong') return !/^(?:normal|400)$/.test(styleOf(n)['font-weight'] ?? '') && !!textOf(n).trim();
    if (STRUCTURE.has(n.tag)) return true;
    if (n.tag !== 'span' || !n.attrs.style) return false;
    const st = styleOf(n);
    return /^(?:bold|[6-9]00)$/.test(st['font-weight'] ?? '') || /^italic/.test(st['font-style'] ?? '');
  });
}
