import hljs from 'highlight.js/lib/common';
import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import { HIGHLIGHT_RE, stripComments } from '../shared/extras.js';
import { BLOCK_ID_RE, isNotePath, splitFrontmatter, splitLink } from '../shared/links.js';
import { isStreamedPath } from '../shared/media.js';
import { isTableLang } from '../shared/table-view.js';
import { isTaskLang, taskChip, taskFields } from '../shared/tasks.js';
import { CALLOUT_RE, calloutKind } from './callouts';
import { propsHtml } from './props';
import { mathHtml } from './rich';
import { vaultUrl } from './vault-url';
import './styles/markdown-extras.css';
import './styles/tasks.css';

export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const TAG = /^#(?!\d+(?:\s|$))([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/u;

// Kasa dosyası adresleri tek yerden üretilir (src/vault-url.ts); eski içe aktarmalar için buradan da verilir.
export { vaultUrl };

type Resolve = (target: string, from: string) => string | null;

// Aynı anda birden çok işlenmiş kök (önizleme, yan bölme, gömülü notlar) bulunabildiği için
// dipnot kimlikleri her işlemede ayrı bir önekle üretilir.
let renderSeq = 0;
const MARK_RE = new RegExp('^' + HIGHLIGHT_RE.source);

/** Kod bloğunu diline göre renklendirir; dil bilinmiyorsa boş döner (düz, kaçışlı metin kullanılır). */
function highlightCode(code: string, lang: string): string {
  const name = lang.toLowerCase();
  if (!name || !hljs.getLanguage(name)) return '';
  try {
    return hljs.highlight(code, { language: name, ignoreIllegals: true }).value;
  } catch {
    return '';
  }
}

// Dipnot göndermesi ve geri dönüş bağlantıları sayfa içi (#) adreslerdir; genel tıklama işleyicisi
// bunları yok saydığından burada, yakalama aşamasında ele alınır.
if (typeof document !== 'undefined') {
  document.addEventListener(
    'click',
    (e) => {
      const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>('.footnote-ref > a, a.footnote-backref');
      const id = link?.getAttribute('href')?.slice(1);
      if (!link || !id) return;
      e.preventDefault();
      e.stopPropagation();
      const target = document.getElementById(id);
      if (!target) return;
      // Gönderme küçük bir <a>; vurgu görünür olsun diye üst öğesi (<sup>) işaretlenir.
      const shown = target.closest<HTMLElement>('.footnote-ref') ?? target;
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      shown.classList.remove('footnote-flash');
      void shown.offsetWidth;
      shown.classList.add('footnote-flash');
    },
    true,
  );
}

/**
 * Markdown'ı HTML'e çevirir. Ham HTML kapalıdır; notlardaki içerik betik çalıştıramaz.
 * fixed: durağan çıktı (web sitesi); görev rozetlerinde bugüne göre değişen vurgular olmaz.
 */
export function createRenderer(resolve: Resolve, hasCodeBlock: (lang: string) => boolean = () => false, fixed = false) {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: true, highlight: highlightCode });
  const esc = md.utils.escapeHtml;

  // Dipnotlar: `[^kimlik]` göndermesi, `[^kimlik]: metin` tanımı ve satır içi `^[metin]`.
  md.use(footnote);
  md.renderer.rules.footnote_caption = (tokens, idx) => String((tokens[idx].meta as { id: number }).id + 1);

  // Vurgu: `==metin==` -> <mark>. İçindeki kalın/italik/bağlantı gibi işaretler de işlenir.
  md.inline.ruler.before('emphasis', 'mark', (state, silent) => {
    const start = state.pos;
    if (state.src.charCodeAt(start) !== 0x3d /* = */ || state.src.charCodeAt(start - 1) === 0x3d) return false;
    const m = MARK_RE.exec(state.src.slice(start, state.posMax));
    if (!m) return false;
    if (!silent) {
      const max = state.posMax;
      state.pos = start + 2;
      state.posMax = start + m[0].length - 2;
      state.push('mark_open', 'mark', 1);
      state.md.inline.tokenize(state);
      state.push('mark_close', 'mark', -1);
      state.posMax = max;
    }
    state.pos = start + m[0].length;
    return true;
  });

  md.inline.ruler.before('link', 'wikilink', (state, silent) => {
    const src = state.src;
    let pos = state.pos;
    const embed = src.charCodeAt(pos) === 0x21 /* ! */;
    if (embed) pos++;
    if (!src.startsWith('[[', pos)) return false;
    const end = src.indexOf(']]', pos + 2);
    if (end < 0) return false;
    const inner = src.slice(pos + 2, end);
    if (!inner || /[\[\]\n]/.test(inner)) return false;
    if (!silent) state.push('wikilink', '', 0).meta = { inner, embed };
    state.pos = end + 2;
    return true;
  });

  // Ses, video ve PDF gömmeleri: yer tutucu sonradan fillMedia() (fileview.ts) ile doldurulur.
  const mediaSlot = (path: string, fragment: string, size: string) =>
    `<span class="media-slot" data-media="${esc(path)}" data-fragment="${esc(fragment)}" data-size="${esc(size)}"></span>`;

  md.renderer.rules.wikilink = (tokens, idx, _opts, env) => {
    const from = String(env?.path ?? '');
    const { inner, embed } = tokens[idx].meta as { inner: string; embed: boolean };
    const { target, heading, alias } = splitLink(inner);
    const resolved = target ? resolve(target, from) : from;
    const raw = heading ? `${target}#${heading}` : target;
    if (embed && resolved && IMAGE_EXT.test(resolved)) {
      return `<img src="${esc(vaultUrl(resolved))}" alt="${esc(alias || target)}">`;
    }
    if (embed && resolved && isStreamedPath(resolved)) return mediaSlot(resolved, heading, alias);
    // Not gömme: içerik sonradan (eşzamansız) doldurulur.
    if (embed && resolved && isNotePath(resolved)) return `<span class="embed" data-embed="${esc(raw)}"></span>`;
    const shown = heading.replace(/^\^/, '');
    const text = alias || (heading ? (target ? `${target} › ${shown}` : shown) : target);
    return `<a class="wikilink${resolved ? '' : ' missing'}" data-target="${esc(raw)}">${esc(text)}</a>`;
  };

  md.inline.ruler.push('tag', (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x23 /* # */) return false;
    if (state.pos > 0 && !/[\s(]/.test(state.src[state.pos - 1])) return false;
    const m = TAG.exec(state.src.slice(state.pos));
    if (!m) return false;
    if (!silent) state.push('tag', '', 0).content = m[1];
    state.pos += m[0].length;
    return true;
  });
  md.renderer.rules.tag = (tokens, idx) =>
    `<span class="tag" data-tag="${esc(tokens[idx].content)}">#${esc(tokens[idx].content)}</span>`;

  // Matematik: satır içinde `$...$` / `$$...$$`, ayrı blok olarak `$$` satırları arasında.
  md.inline.ruler.before('escape', 'math', (state, silent) => {
    const src = state.src;
    const start = state.pos;
    if (src[start] !== '$') return false;
    const display = src[start + 1] === '$';
    const open = display ? 2 : 1;
    let end = start + open;
    for (;;) {
      end = src.indexOf(display ? '$$' : '$', end);
      if (end < 0) return false;
      if (src[end - 1] !== '\\') break;
      end++;
    }
    const tex = src.slice(start + open, end);
    if (!tex.trim()) return false;
    if (!display && (/^\s|\s$|\n/.test(tex) || /\d/.test(src[end + 1] ?? ''))) return false;
    if (!silent) {
      const token = state.push('math', '', 0);
      token.content = tex;
      token.meta = { display };
    }
    state.pos = end + open;
    return true;
  });
  md.renderer.rules.math = (tokens, idx) => mathHtml(tokens[idx].content, !!tokens[idx].meta?.display);

  md.block.ruler.before(
    'fence',
    'math_block',
    (state, startLine, endLine, silent) => {
      const text = (line: number) => state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
      if (state.sCount[startLine] - state.blkIndent >= 4 || !text(startLine).startsWith('$$')) return false;
      const first = text(startLine).slice(2);
      const lines: string[] = [];
      let last = startLine;
      if (first.trim().endsWith('$$')) lines.push(first.trim().slice(0, -2));
      else {
        lines.push(first);
        for (last = startLine + 1; ; last++) {
          if (last >= endLine) return false;
          const line = text(last);
          if (line.trim().endsWith('$$')) {
            lines.push(line.trim().slice(0, -2));
            break;
          }
          lines.push(line);
        }
      }
      const tex = lines.join('\n');
      if (!tex.trim()) return false;
      if (silent) return true;
      const token = state.push('math_block', '', 0);
      token.block = true;
      token.content = tex;
      token.map = [startLine, last + 1];
      state.line = last + 1;
      return true;
    },
    { alt: ['paragraph', 'reference', 'blockquote', 'list'] },
  );
  md.renderer.rules.math_block = (tokens, idx, _opts, env) =>
    `<div class="math-block" data-line="${tokens[idx].map![0] + Number(env?.offset ?? 0)}">${mathHtml(tokens[idx].content, true)}</div>\n`;

  // ```mermaid kod blokları diyagram olarak çizilir (içerik sonradan, eşzamansız doldurulur).
  const defaultFence = md.renderer.rules.fence!;
  // Eklentilerin kaydettiği diller de aynı yolla, eklentinin çizdiği içerikle değiştirilir.
  md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
    const lang = (tokens[idx].info ?? '').trim().split(/\s+/)[0].toLowerCase();
    const source = esc(tokens[idx].content.replace(/\n$/, ''));
    if (lang === 'mermaid') return `<div class="diagram" data-diagram="${source}"></div>\n`;
    // ```tablo: notların tablo görünümü (src/tableview.ts doldurur).
    if (isTableLang(lang)) return `<div class="tableview" data-tablo="${source}"></div>\n`;
    // ```görevler: süzülmüş görev listesi (src/tasks.ts doldurur).
    if (isTaskLang(lang)) return `<div class="tasklist" data-gorevler="${source}"></div>\n`;
    if (lang && hasCodeBlock(lang)) return `<div class="plugin-block" data-lang="${esc(lang)}" data-source="${source}"></div>\n`;
    return defaultFence(tokens, idx, opts, env, self);
  };

  // Göreli görsel yollarını kasa içinden sun.
  const defaultImage = md.renderer.rules.image!;
  md.renderer.rules.image = (tokens, idx, opts, env, self) => {
    const src = String(tokens[idx].attrGet('src') ?? '');
    if (src && !/^[a-z][a-z0-9+.-]*:/i.test(src)) {
      let decoded = src;
      try {
        decoded = decodeURI(src);
      } catch {}
      // `![](klip.mp4)` / `![](belge.pdf#page=2)`: görsel yerine ses/video/PDF gömmesi.
      const hash = decoded.indexOf('#');
      const media = resolve(hash < 0 ? decoded : decoded.slice(0, hash), String(env?.path ?? ''));
      if (media && isStreamedPath(media)) return mediaSlot(media, hash < 0 ? '' : decoded.slice(hash + 1), tokens[idx].content);
      const resolved = resolve(decoded, String(env?.path ?? ''));
      if (resolved) tokens[idx].attrSet('src', vaultUrl(resolved));
    }
    return defaultImage(tokens, idx, opts, env, self);
  };

  // Bilgi kutuları: `> [!tür] Başlık` ile başlayan alıntılar. Satır içi ayrıştırmadan önce çalışır.
  md.core.ruler.after('block', 'callouts', (state) => {
    const tokens = state.tokens;
    for (let i = 0; i + 2 < tokens.length; i++) {
      const open = tokens[i];
      const inline = tokens[i + 2];
      if (open.type !== 'blockquote_open' || tokens[i + 1].type !== 'paragraph_open' || inline.type !== 'inline') continue;
      const nl = inline.content.indexOf('\n');
      const m = CALLOUT_RE.exec(nl < 0 ? inline.content : inline.content.slice(0, nl));
      if (!m) continue;
      let close = i + 1;
      while (close < tokens.length && !(tokens[close].type === 'blockquote_close' && tokens[close].level === open.level)) close++;
      if (close >= tokens.length) continue;
      const kind = calloutKind(m[1]);
      const foldable = m[2] !== '';
      open.tag = tokens[close].tag = foldable ? 'details' : 'div';
      open.attrSet('class', `callout callout-${kind.color}`);
      if (foldable && m[2] === '+') open.attrSet('open', '');
      const html = (content: string) => Object.assign(new state.Token('html_block', '', 0), { content });
      const title = new state.Token('inline', '', 0);
      title.content = m[3].trim() || kind.title;
      title.children = [];
      const tag = foldable ? 'summary' : 'div';
      const head = [html(`<${tag} class="callout-title">`), title, html(`</${tag}>\n`)];
      if (nl < 0) tokens.splice(i + 1, 3, ...head);
      else {
        inline.content = inline.content.slice(nl + 1);
        if (inline.map) inline.map = tokens[i + 1].map = [inline.map[0] + 1, inline.map[1]];
        tokens.splice(i + 1, 0, ...head);
      }
    }
  });

  // "- [ ] iş" görev listeleri
  md.core.ruler.after('inline', 'tasks', (state) => {
    const tokens = state.tokens;
    const offset = Number(state.env?.offset ?? 0);
    // Ana hat ve bağlantılar başlığa/bloğa kaydırabilsin diye kaynak satırını işaretle.
    for (const t of tokens) {
      if (/^(heading|paragraph|list_item)_open$/.test(t.type) && t.map) t.attrSet('data-line', String(t.map[0] + offset));
    }
    // Blok kimlikleri (`metin ^kimlik`) okuma görünümünde gösterilmez.
    for (const t of tokens) {
      const last = t.type === 'inline' ? t.children?.at(-1) : null;
      if (last?.type === 'text') last.content = last.content.replace(BLOCK_ID_RE, '');
    }
    for (let i = 2; i < tokens.length; i++) {
      if (tokens[i].type !== 'inline' || tokens[i - 2].type !== 'list_item_open') continue;
      const first = tokens[i].children?.[0];
      const m = first?.type === 'text' ? /^\[([ xX])\] /.exec(first.content) : null;
      if (!first || !m) continue;
      first.content = first.content.slice(m[0].length);
      const box = new state.Token('html_inline', '', 0);
      const done = m[1] !== ' ';
      box.content = `<input type="checkbox" data-line="${tokens[i].map ? tokens[i].map![0] + offset : -1}"${done ? ' checked' : ''}>`;
      tokens[i].children!.unshift(box);
      tokens[i - 2].attrJoin('class', done ? 'task done' : 'task');
      // Görev alanları (📅, ⏫, 🔁…) ilk satırda rozet olarak gösterilir.
      const kids = tokens[i].children!;
      for (let k = 1; k < kids.length && kids[k].type !== 'softbreak' && kids[k].type !== 'hardbreak'; k++) {
        const fields = kids[k].type === 'text' ? taskFields(kids[k].content) : [];
        if (!fields.length) continue;
        const text = kids[k].content;
        const parts: string[] = [];
        let last = 0;
        for (const f of fields) {
          const chip = taskChip(f, { done, fixed });
          parts.push(esc(text.slice(last, f.from)), `<span class="${chip.cls}" title="${esc(chip.title)}"><span class="tc-sign">${chip.sign}</span>${esc(chip.text)}</span>`);
          last = f.to;
        }
        parts.push(esc(text.slice(last)));
        kids[k] = Object.assign(new state.Token('html_inline', '', 0), { content: parts.join('') });
      }
    }
  });

  // `%%yorum%%` okuma görünümünde gösterilmez; satır sayısı korunarak işlemeden önce çıkarılır.
  const render = (source: string, path: string) => {
    const fm = splitFrontmatter(source);
    // Frontmatter salt okunur bir özellik tablosu olarak gösterilir (src/props.ts).
    return propsHtml(source) + md.render(stripComments(fm.body), { path, offset: fm.lines, docId: String(++renderSeq) });
  };
  /** Tek satırlık içerik (tablo hücresi gibi) için satır içi işleme. */
  const inline = (source: string, path: string) =>
    md.renderInline(stripComments(source), { path, docId: String(++renderSeq) });
  return Object.assign(render, { inline });
}
