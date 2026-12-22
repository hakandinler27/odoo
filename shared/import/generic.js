// Düz Markdown / HTML klasörü (Joplin "MD", Bear Markdown, Obsidian kasası, dışa aktarılmış HTML sayfaları).
// Klasör yapısı korunur; göreli bağlantılar [[bağlantı]]ya, görseller ![[gömme]]ye çevrilir.
import { remapCanvasFiles } from '../canvas.js';
import { cleanText, findFirst, parseHtml, textOf } from '../html.js';
import { htmlToMarkdown } from '../html-md.js';
import { createResolver, fold } from '../links.js';
import { readText } from './sources.js';
import { decodePath, extensionForMime, fromBase64, isExternal, resolveHref, rewriteMdLinks, rewriteWikiLinks } from './util.js';

export const NOTE_RE = /\.(?:md|markdown|mdown|mkd|txt|html?|xhtml)$/i;
export const stemOf = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
export const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** Bütün girdiler tek bir üst klasördeyse o klasör atılır. */
export function stripTop(entries, keep = () => false) {
  let list = entries;
  for (let i = 0; i < 5; i++) {
    const top = list[0]?.path.split('/')[0];
    if (!top || keep(top) || !list.every((e) => e.path.startsWith(top + '/'))) break;
    list = list.map((e) => ({ ...e, path: e.path.slice(top.length + 1) }));
  }
  return list;
}

/** Kaynak yolu -> çıktı yolu tablosu; harf büyüklüğü tutmayan bağlantılar da bulunur. */
export class PathMap {
  #exact = new Map();
  #folded = new Map();
  set(src, out) {
    this.#exact.set(src, out);
    if (!this.#folded.has(fold(src))) this.#folded.set(fold(src), out);
  }
  get(src) {
    return this.#exact.get(src) ?? this.#folded.get(fold(src)) ?? null;
  }
  entries() {
    return this.#exact.entries();
  }
}

/** `![alt|300](x.png)` ya da alt metni sayı olan görselin genişliği. */
const sizeOf = (text) => /(?:^|\|)\s*(\d{1,5}(?:x\d{1,5})?)\s*$/.exec(text)?.[1] ?? '';

/**
 * Bir dosyadaki göreli bağlantıları çözen işlev (rewriteMdLinks için).
 * @param {import('./output.js').Output} out @param {PathMap} map @param {string} from kaynak yolu
 */
export function linker(out, map, from) {
  return ({ embed, text, href }) => {
    if (isExternal(href)) return null;
    const { path, anchor } = resolveHref(from, href);
    const to = map.get(path) ?? map.get(path + '.md');
    if (!to) {
      if (/\.[a-z\d]{1,8}$/i.test(path)) out.warn(embed ? 'missing-file' : 'broken-link', `${from} → ${decodePath(href)}`);
      return null;
    }
    return out.link(to, { text: embed ? '' : text, anchor, embed, size: embed ? sizeOf(text) : '' });
  };
}

/**
 * HTML belgesini nota çevirir; `data:` görselleri ek dosya olarak çıkarır.
 * @returns {{ text: string, files: { path: string, bytes: Uint8Array }[], title: string }}
 */
export function htmlNote(html, { out, link, dir, name, options = {} }) {
  const root = parseHtml(html);
  const titleEl = findFirst(root, 'title');
  const title = titleEl ? cleanText(textOf(titleEl)) : '';
  const body = findFirst(root, 'body') ?? root;
  const files = [];
  const md = htmlToMarkdown(body, {
    link: (href, text) => (isExternal(href) ? undefined : (link({ embed: false, text, href }) ?? null)),
    image(src, alt) {
      const data = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/i.exec(src);
      if (data) {
        const bytes = fromBase64(data[2]);
        if (!bytes?.length) return null;
        const path = out.placeFile(dir, `${name}.${extensionForMime(data[1])}`);
        files.push({ path, bytes });
        return out.link(path, { embed: true });
      }
      if (/^(?:https?:)?\/\//i.test(src)) return undefined;
      return isExternal(src) ? null : (link({ embed: true, text: alt, href: src }) ?? null);
    },
    ...options,
  });
  return { text: findFirst(body, 'h1') || !title ? md : `# ${title}\n\n${md}`, files, title };
}

/** @param {import('./sources.js').Entry[]} source @param {import('./output.js').Output} out */
export async function importGeneric(source, out) {
  const entries = stripTop(source).sort((a, b) => (a.path < b.path ? -1 : 1));
  const map = new PathMap();
  const plan = entries.map((e) => {
    const dir = out.dir(dirOf(e.path));
    const note = NOTE_RE.test(e.path);
    const to = note ? out.placeNote(dir, stemOf(e.path)) : out.placeFile(dir, e.path.slice(e.path.lastIndexOf('/') + 1));
    map.set(e.path, to);
    return { e, to, note, dir };
  });
  const resolve = createResolver(entries.map((e) => e.path));
  const moved = new Map([...map.entries()].map(([a, b]) => [a, (out.target ? out.target + '/' : '') + b]));
  let done = 0;
  for (const { e, to, note, dir } of plan) {
    await out.tick(done++, plan.length, e.path);
    await out.guard(e.path, async () => {
      const canvas = /\.canvas$/i.test(e.path);
      if (!note && !canvas) return out.file(to, e.read, { size: e.size, mtime: e.mtime });
      const text = await readText(e);
      if (text == null) return out.warn('too-big', e.path);
      if (canvas) {
        let next = null;
        try {
          next = remapCanvasFiles(text, moved);
        } catch {}
        return out.file(to, new TextEncoder().encode(next ?? text), { mtime: e.mtime });
      }
      const link = linker(out, map, e.path);
      if (/\.x?html?$/i.test(e.path)) {
        const page = htmlNote(text, { out, link, dir, name: stemOf(e.path) });
        for (const f of page.files) await out.file(f.path, f.bytes);
        return out.note(to, page.text, { mtime: e.mtime });
      }
      if (/\.txt$/i.test(e.path)) return out.note(to, text, { mtime: e.mtime });
      return out.note(to, markdownLinks(text, { out, map, resolve, link, from: e.path }), { mtime: e.mtime });
    });
  }
  await out.tick(plan.length, plan.length);
}

/** Markdown'daki hem `[ad](yol.md)` hem `[[ad]]` bağlantılarını çıktıdaki adlara uyarlar. */
export function markdownLinks(text, { out, map, resolve, link, from }) {
  const wiki = rewriteWikiLinks(text, ({ embed, target, anchor, alias }) => {
    const src = target ? resolve(target, from) : null;
    const to = src && map.get(src);
    if (!to) return null;
    return out.link(to, { text: alias || (anchor ? '' : target), anchor, embed, size: embed ? alias : '' });
  });
  return rewriteMdLinks(wiki, link);
}

