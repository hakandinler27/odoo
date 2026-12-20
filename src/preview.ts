import MarkdownIt from 'markdown-it';
import { splitLink } from '../shared/links.js';

export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const TAG = /^#(?!\d+(?:\s|$))([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/u;

export const vaultUrl = (path: string) => 'vault-file://v/' + path.split('/').map(encodeURIComponent).join('/');

type Resolve = (target: string, from: string) => string | null;

/** Markdown'ı HTML'e çevirir. Ham HTML kapalıdır; notlardaki içerik betik çalıştıramaz. */
export function createRenderer(resolve: Resolve) {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
  const esc = md.utils.escapeHtml;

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

  md.renderer.rules.wikilink = (tokens, idx, _opts, env) => {
    const from = String(env?.path ?? '');
    const { inner, embed } = tokens[idx].meta as { inner: string; embed: boolean };
    const { target, heading, alias } = splitLink(inner);
    const resolved = target ? resolve(target, from) : from;
    if (embed && resolved && IMAGE_EXT.test(resolved)) {
      return `<img src="${esc(vaultUrl(resolved))}" alt="${esc(alias || target)}">`;
    }
    const text = alias || (heading ? (target ? `${target} › ${heading}` : heading) : target);
    return `<a class="wikilink${resolved ? '' : ' missing'}" data-target="${esc(target)}">${esc(text)}</a>`;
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

  // Göreli görsel yollarını kasa içinden sun.
  const defaultImage = md.renderer.rules.image!;
  md.renderer.rules.image = (tokens, idx, opts, env, self) => {
    const src = String(tokens[idx].attrGet('src') ?? '');
    if (src && !/^[a-z][a-z0-9+.-]*:/i.test(src)) {
      let decoded = src;
      try {
        decoded = decodeURI(src);
      } catch {}
      const resolved = resolve(decoded, String(env?.path ?? ''));
      if (resolved) tokens[idx].attrSet('src', vaultUrl(resolved));
    }
    return defaultImage(tokens, idx, opts, env, self);
  };

  // "- [ ] iş" görev listeleri
  md.core.ruler.after('inline', 'tasks', (state) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      if (tokens[i].type !== 'inline' || tokens[i - 2].type !== 'list_item_open') continue;
      const first = tokens[i].children?.[0];
      const m = first?.type === 'text' ? /^\[([ xX])\] /.exec(first.content) : null;
      if (!first || !m) continue;
      first.content = first.content.slice(m[0].length);
      const box = new state.Token('html_inline', '', 0);
      const done = m[1] !== ' ';
      box.content = `<input type="checkbox" data-line="${tokens[i].map?.[0] ?? -1}"${done ? ' checked' : ''}>`;
      tokens[i].children!.unshift(box);
      tokens[i - 2].attrJoin('class', done ? 'task done' : 'task');
    }
  });

  return (source: string, path: string) => md.render(source, { path });
}
