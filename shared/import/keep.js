// Google Keep (Takeout): her not bir .json (yanında aynı içerikli .html). Ekler aynı klasördedir.
import { safeHref } from '../html-md.js';
import { L } from '../i18n.js';
import { dirOf, PathMap, stemOf } from './generic.js';
import { readText } from './sources.js';
import { cleanTag, dateProp, frontmatter, isoDate, titleFrom } from './util.js';

export const isKeepNote = (o) =>
  !!o && typeof o === 'object' && !Array.isArray(o) && ('userEditedTimestampUsec' in o || 'createdTimestampUsec' in o) && ('textContent' in o || 'listContent' in o || 'title' in o || 'attachments' in o);
const str = (v) => (typeof v === 'string' ? v : '');
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, 10000) : []);
const usec = (v) => (Number(v) > 0 ? Math.round(Number(v) / 1000) : null);

/** @param {import('./sources.js').Entry[]} entries @param {import('./output.js').Output} out @param {{ trashed?: boolean }} [opts] */
export async function importKeep(entries, out, { trashed = false } = {}) {
  const others = new Map(entries.filter((e) => !/\.json$/i.test(e.path)).map((e) => [e.path, e]));
  const jsons = entries.filter((e) => /\.json$/i.test(e.path)).sort((a, b) => (a.path < b.path ? -1 : 1));
  const placed = new PathMap();
  const used = new Set();
  let done = 0;
  for (const e of jsons) {
    await out.tick(done++, jsons.length, e.path);
    await out.guard(e.path, async () => {
      const text = await readText(e);
      if (text == null) return out.warn('too-big', e.path);
      let note;
      try {
        note = JSON.parse(text);
      } catch {
        return out.warn('corrupt', e.path);
      }
      if (!isKeepNote(note)) return out.warn('unsupported', e.path);
      others.delete(e.path.replace(/\.json$/i, '.html'));
      const files = list(note.attachments).map((a) => ({ a, entry: attachment(dirOf(e.path), str(a.filePath)) }));
      for (const f of files) if (f.entry) used.add(f.entry.path);
      if (note.isTrashed === true && !trashed) return out.warn('trashed', str(note.title) || stemOf(e.path));

      const created = usec(note.createdTimestampUsec);
      const updated = usec(note.userEditedTimestampUsec) ?? created;
      const title = str(note.title).replace(/\s+/g, ' ').trim();
      const items = list(note.listContent);
      const name = title || titleFrom(str(note.textContent) || str(items[0]?.text)) || (updated ? L`Keep notu ${isoDate(new Date(updated))}` : L('Keep notu'));
      const dir = out.dir(note.isTrashed === true ? L('Çöp kutusu') : note.isArchived === true ? L('Arşiv') : '');
      const to = out.placeNote(dir, name);
      const parts = [];
      if (title) parts.push(`# ${title}`);
      if (str(note.textContent).trim()) parts.push(str(note.textContent).replace(/\r\n?/g, '\n').trim());
      if (items.length) {
        parts.push(items.map((it) => `- [${it.isChecked === true ? 'x' : ' '}] ${str(it.text).replace(/\s*\n\s*/g, ' ')}`).join('\n'));
        out.stats.tasks += items.length;
      }
      for (const { a, entry } of files) {
        if (!entry) {
          out.warn('missing-file', `${name}: ${str(a.filePath)}`);
          continue;
        }
        let path = placed.get(entry.path);
        if (!path) {
          path = out.placeFile(out.dir('Ekler'), entry.path.slice(entry.path.lastIndexOf('/') + 1));
          placed.set(entry.path, path);
          await out.file(path, entry.read, { size: entry.size, mtime: updated });
        }
        parts.push(out.link(path, { embed: true }));
      }
      const links = list(note.annotations).filter((x) => /^https?:\/\//i.test(str(x.url)) && safeHref(str(x.url)));
      if (links.length) parts.push(links.map((x) => `- [${(str(x.title) || str(x.url)).replace(/[[\]\n]/g, ' ').trim()}](${safeHref(str(x.url))})`).join('\n'));
      const tags = list(note.labels).map((l) => cleanTag(l.name)).filter(Boolean);
      const head = frontmatter([
        ['tags', tags],
        ['tarih', dateProp(created)],
        ['güncelleme', updated !== created ? dateProp(updated) : null], // i18n-ignore
        ['sabit', note.isPinned === true ? true : null],
      ]);
      return out.note(to, head + parts.join('\n\n') + '\n', { mtime: updated, tags });
    });
  }
  for (const path of others.keys()) if (!used.has(path) && !/(?:^|\/)(?:Labels|Etiketler)\.txt$|archive_browser\.html$/i.test(path)) out.warn('unsupported', path);
  await out.tick(jsons.length, jsons.length);

  /** Takeout JSON'da ".jpeg" yazıp dosyayı ".jpg" adıyla koyabiliyor. */
  function attachment(dir, file) {
    if (!file || /[\\/]/.test(file)) return null;
    const path = (dir ? dir + '/' : '') + file.normalize('NFC');
    const stem = path.replace(/\.[^./]+$/, '');
    for (const p of [path, ...['jpg', 'jpeg', 'png', 'gif', 'webp', '3gp', 'm4a', 'mp3', 'amr'].map((x) => `${stem}.${x}`)]) if (others.has(p)) return others.get(p);
    return null;
  }
}
