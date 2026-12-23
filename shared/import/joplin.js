// Joplin: .jex (tar) ve RAW klasörü. Her öğe "başlık, gövde, anahtar: değer" düzeninde <kimlik>.md dosyasıdır;
// ekler resources/<kimlik>.<uzantı>. "MD" dışa aktarması düz Markdown klasörüdür (generic.js).
import { htmlToMarkdown } from '../html-md.js';
import { L } from '../i18n.js';
import { readText } from './sources.js';
import { cleanTag, dateProp, extensionForMime, frontmatter, parseTime, rewriteMdLinks } from './util.js';

export const ITEM = /(?:^|\/)([\da-f]{32})\.md$/;
const RESOURCE = /(?:^|\/)resources\/([\da-f]{32})(?:\.[^/]*)?$/;

/** @returns {{ title: string, body: string, meta: Record<string, string> } | null} */
export function parseItem(text) {
  const lines = text.replace(/\s+$/, '').split('\n');
  const meta = Object.create(null);
  let i = lines.length - 1;
  for (; i >= 0 && lines[i].trim(); i--) {
    const m = /^([a-z][a-z\d_]*):(?: (.*))?$/.exec(lines[i]);
    if (!m) return null;
    meta[m[1]] = m[2] ?? '';
  }
  if (!meta.type_ || !/^[\da-f]{32}$/.test(meta.id ?? '')) return null;
  const rest = lines.slice(0, Math.max(i, 0));
  return { title: (rest[0] ?? '').trim(), body: rest.slice(1).join('\n').replace(/^\n+/, ''), meta };
}

/** @param {import('./sources.js').Entry[]} entries @param {import('./output.js').Output} out */
export async function importJoplin(entries, out) {
  const notes = [];
  const folders = new Map();
  const tags = new Map();
  const noteTags = new Map();
  const info = new Map(); // ek kimliği -> bilgi
  const binaries = new Map();
  let done = 0;
  const total = entries.length * 2;
  for (const e of entries) {
    await out.tick(done++, total, e.path);
    const res = RESOURCE.exec(e.path);
    if (res) {
      binaries.set(res[1], e);
      continue;
    }
    if (!ITEM.test(e.path)) {
      out.warn('unsupported', e.path);
      continue;
    }
    await out.guard(e.path, async () => {
      const text = await readText(e);
      if (text == null) return out.warn('too-big', e.path);
      const item = parseItem(text);
      if (!item) return out.warn('corrupt', e.path);
      const { meta } = item;
      if (meta.encryption_applied === '1') return out.warn('encrypted', item.title || meta.id);
      if (meta.type_ === '1') notes.push(item);
      else if (meta.type_ === '2') folders.set(meta.id, { title: item.title, parent: meta.parent_id });
      else if (meta.type_ === '4') info.set(meta.id, { title: item.title, ...meta });
      else if (meta.type_ === '5') tags.set(meta.id, item.title);
      else if (meta.type_ === '6') noteTags.set(meta.note_id, [...(noteTags.get(meta.note_id) ?? []), meta.tag_id]);
    });
  }
  const dirFor = (id) => {
    const parts = [];
    const seen = new Set();
    for (let f = folders.get(id); f && !seen.has(id) && parts.length < 20; f = folders.get((id = f.parent))) {
      seen.add(id);
      parts.unshift(f.title.replace(/\//g, '-') || L('Defter@@klasör'));
    }
    return out.dir(parts.join('/'));
  };
  const paths = new Map();
  notes.sort((a, b) => (a.title < b.title ? -1 : 1));
  for (const n of notes) paths.set(n.meta.id, out.placeNote(n.meta.is_conflict === '1' ? out.dir(L('Çakışmalar')) : dirFor(n.meta.parent_id), n.title));
  for (const [id, e] of binaries) {
    const r = info.get(id);
    const ext = r?.file_extension || /\.([^./]+)$/.exec(e.path)?.[1] || extensionForMime(r?.mime);
    const raw = r?.filename || r?.title || id;
    const name = new RegExp(`\\.${ext.replace(/[^\w]/g, '')}$`, 'i').test(raw) ? raw : `${raw}.${ext}`;
    const to = out.placeFile(out.dir('Ekler'), name);
    paths.set(id, to);
    await out.tick(done, total, name);
    await out.guard(name, () => out.file(to, e.read, { size: e.size, mtime: parseTime(r?.updated_time) }));
  }
  for (const [id, r] of info) if (!binaries.has(id)) out.warn('missing-file', r.title || id);

  for (const n of notes) {
    await out.tick(Math.min(done++, total), total, n.title);
    await out.guard(n.title || n.meta.id, async () => {
      const { meta } = n;
      const link = ({ embed, text, href }) => {
        const m = /^:\/([\da-f]{32})(?:#(.*))?$/i.exec(href.trim());
        if (!m) return null;
        const to = paths.get(m[1].toLowerCase());
        if (!to) return out.warn(embed ? 'missing-file' : 'broken-link', `${n.title} → ${text || m[1]}`), embed ? null : text;
        return out.link(to, { text: embed ? '' : text, anchor: '', embed });
      };
      const body =
        meta.markup_language === '2'
          ? htmlToMarkdown(n.body, { link: (href, text) => (href.startsWith(':/') ? link({ embed: false, text, href }) : undefined), image: (src, alt) => (src.startsWith(':/') ? link({ embed: true, text: alt, href: src }) : undefined) })
          : rewriteMdLinks(n.body, link);
      const list = (noteTags.get(meta.id) ?? []).map((id) => cleanTag(tags.get(id))).filter(Boolean).sort();
      const created = parseTime(meta.user_created_time || meta.created_time);
      const updated = parseTime(meta.user_updated_time || meta.updated_time) ?? created;
      const todo = meta.is_todo === '1';
      const head = frontmatter([
        ['tags', list],
        ['tarih', dateProp(created)],
        ['güncelleme', updated !== created ? dateProp(updated) : null], // i18n-ignore
        ['tamamlandı', todo ? Number(meta.todo_completed) > 0 : null], // i18n-ignore
        ['bitiş', todo && Number(meta.todo_due) > 0 ? dateProp(Number(meta.todo_due)) : null], // i18n-ignore
        ['kaynak', meta.source_url],
        ['yazar', meta.author],
      ]);
      const h1 = !n.title || /^#\s/.test(body) ? '' : `# ${n.title}\n\n`;
      await out.note(paths.get(meta.id), head + h1 + body, { mtime: updated, tags: list });
    });
  }
  await out.tick(total, total);
}
