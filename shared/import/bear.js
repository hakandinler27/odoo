// Bear: .bear2bk (zip içinde textbundle'lar), .textbundle klasörleri, .textpack ve Bear'ın Markdown dışa aktarması.
import { L } from '../i18n.js';
import { createResolver } from '../links.js';
import { dirOf, htmlNote, linker, markdownLinks, PathMap, stemOf, stripTop } from './generic.js';
import { readText } from './sources.js';
import { cleanTag, dateProp, frontmatter, mapOutsideCode, mapProse, parseTime, rewriteMdLinks } from './util.js';

const BUNDLE = /^(.*?([^/]+)\.textbundle)\/(.+)$/i;

/** `#çok kelimeli etiket#` -> `#çok-kelimeli-etiket`, eski `::vurgu::` -> `==vurgu==`. */
export function bearSyntax(md) {
  return mapProse(md, (line) =>
    mapOutsideCode(line, (s) =>
      s
        .replace(/(^|[\s(])#([^\s#][^#\n]{0,100}?[^\s#])#(?=$|[\s.,;:!?)])/g, (all, pre, tag) => (/\s/.test(tag) && cleanTag(tag) ? `${pre}#${cleanTag(tag)}` : all))
        .replace(/(^|\s)::(?=\S)([^:\n]{1,500})::(?=$|[\s.,;:!?])/g, '$1==$2=='),
    ),
  );
}

/** @param {import('./sources.js').Entry[]} source @param {import('./output.js').Output} out @param {{ trashed?: boolean }} [opts] */
export async function importBear(source, out, { trashed = false } = {}) {
  const entries = stripTop(source, (top) => /\.textbundle$/i.test(top));
  const bundles = new Map();
  const loose = [];
  for (const e of entries) {
    const m = BUNDLE.exec(e.path);
    if (!m) {
      loose.push(e);
      continue;
    }
    const b = bundles.get(m[1]) ?? { key: m[1], name: m[2], text: null, info: null, assets: [] };
    if (/^text\.(?:md|markdown|txt|html?)$/i.test(m[3])) b.text = e;
    else if (m[3] === 'info.json') b.info = e;
    else if (/^assets\//i.test(m[3])) b.assets.push(e);
    bundles.set(m[1], b);
  }
  const map = new PathMap();
  const byId = new Map();
  const docs = [];
  const files = [];
  for (const b of bundles.values()) {
    if (!b.text) {
      out.warn('corrupt', b.key);
      continue;
    }
    let bear = {};
    let info = {};
    try {
      info = JSON.parse((b.info && (await readText(b.info, 5e6))) || '{}') ?? {};
      bear = (typeof info['net.shinyfrog.bear'] === 'object' && info['net.shinyfrog.bear']) || {};
    } catch {
      out.warn('lossy', L`${b.name}: info.json okunamadı`);
    }
    if (Number(bear.trashed) === 1 && !trashed) {
      out.warn('trashed', b.name);
      continue;
    }
    const dir = out.dir(Number(bear.trashed) === 1 ? L('Çöp kutusu') : Number(bear.archived) === 1 ? L('Arşiv') : dirOf(b.key));
    const to = out.placeNote(dir, b.name);
    map.set(b.text.path, to);
    map.set((dirOf(b.key) ? dirOf(b.key) + '/' : '') + b.name + '.md', to);
    if (typeof bear.uniqueIdentifier === 'string') byId.set(bear.uniqueIdentifier.toLowerCase(), to);
    docs.push({ e: b.text, to, name: b.name, dir, created: parseTime(bear.creationDate), updated: parseTime(bear.modificationDate), source: typeof info.sourceURL === 'string' && /^https?:/i.test(info.sourceURL) ? info.sourceURL : '' });
    files.push(...b.assets);
  }
  for (const e of loose) {
    if (/\.(?:md|markdown|txt|html?)$/i.test(e.path)) {
      const to = out.placeNote(out.dir(dirOf(e.path)), stemOf(e.path));
      map.set(e.path, to);
      docs.push({ e, to, name: stemOf(e.path), dir: out.dir(dirOf(e.path)), created: null, updated: null, source: '' });
    } else files.push(e);
  }
  const total = docs.length + files.length;
  let done = 0;
  const fileDir = () => out.dir('Ekler');
  for (const e of files) map.set(e.path, out.placeFile(fileDir(), e.path.slice(e.path.lastIndexOf('/') + 1)));
  const resolve = createResolver([...map.entries()].map(([src]) => src));

  for (const d of docs) {
    await out.tick(done++, total, d.name);
    await out.guard(d.name, async () => {
      const text = await readText(d.e);
      if (text == null) return out.warn('too-big', d.e.path);
      const link = linker(out, map, d.e.path);
      const mtime = d.updated ?? d.e.mtime;
      if (/\.html?$/i.test(d.e.path)) {
        const page = htmlNote(text, { out, link, dir: d.dir, name: d.name });
        for (const f of page.files) await out.file(f.path, f.bytes);
        return out.note(d.to, page.text, { mtime });
      }
      let body = markdownLinks(bearSyntax(text), { out, map, resolve, link, from: d.e.path });
      body = rewriteMdLinks(body, ({ text: label, href }) => {
        const id = /^bear:\/\/x-callback-url\/open-note\?(?:.*&)?id=([\w-]+)/i.exec(href)?.[1].toLowerCase();
        if (!id) return null;
        const to = byId.get(id);
        return to ? out.link(to, { text: label }) : (out.warn('broken-link', `${d.name} → ${label}`), null);
      });
      // i18n-ignore: özellik adları
      const head = /^---\n/.test(body) ? '' : frontmatter([['tarih', dateProp(d.created)], ['güncelleme', d.updated !== d.created ? dateProp(d.updated) : null], ['kaynak', d.source]]);
      return out.note(d.to, head + body, { mtime });
    });
  }
  for (const e of files) {
    await out.tick(done++, total, e.path);
    await out.guard(e.path, () => out.file(map.get(e.path), e.read, { size: e.size, mtime: e.mtime }));
  }
  await out.tick(total, total);
}
