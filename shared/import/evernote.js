// Evernote .enex: her dosya bir defter (klasör), her <note> bir not olur. Dosya bayt düzeyinde notlara bölünür;
// base64 ekler hiçbir zaman büyük bir metne çevrilmez. XML bağışlayıcı okunur, DTD ve varlık tanımları yok sayılır.
import { cleanText, descendants, findAll, findFirst, isElement, parseHtml, styleOf, textOf } from '../html.js';
import { DONE, htmlToMarkdown, TODO } from '../html-md.js';
import { L } from '../i18n.js';
import { fold } from '../links.js';
import { stemOf } from './generic.js';
import { md5 } from './md5.js';
import { LIMITS } from './sources.js';
import { cleanTag, dateProp, extensionForMime, frontmatter, fromBase64, isoDateTime, parseTime } from './util.js';

const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const NOTE = ascii('<note>');
const NOTE_END = ascii('</note>');
const RES = ascii('<resource>');
const RES_END = ascii('</resource>');
const DATA_END = ascii('</data>');

/** Bayt dizisinde etiket arar ('<' ile başladığından base64 içinde hızlı ilerler). */
function find(bytes, what, from, to = bytes.length) {
  for (let at = bytes.indexOf(60, from); at >= 0 && at + what.length <= to; at = bytes.indexOf(60, at + 1)) {
    let i = 1;
    while (i < what.length && bytes[at + i] === what[i]) i++;
    if (i === what.length) return at;
  }
  return -1;
}
const decode = (bytes) => new TextDecoder().decode(bytes);

/** Notların bayt aralıkları. */
export function* noteRanges(bytes) {
  for (let at = find(bytes, NOTE, 0); at >= 0; ) {
    const end = find(bytes, NOTE_END, at);
    if (end < 0) return void (yield { from: at, to: bytes.length, broken: true });
    yield { from: at, to: end + NOTE_END.length, broken: false };
    at = find(bytes, NOTE, end);
  }
}

const child = (node, tag) => findFirst(node, tag);
const value = (node, tag) => {
  const el = node && child(node, tag);
  return el ? cleanText(textOf(el)) : '';
};

/** Notu üst bilgi (metin) ve eklere ayırır. */
function split(bytes, { from, to }) {
  const parts = [];
  const resources = [];
  let at = from;
  for (;;) {
    const start = find(bytes, RES, at, to);
    if (start < 0) break;
    parts.push(bytes.subarray(at, start));
    let end = find(bytes, RES_END, start, to);
    if (end < 0) end = to;
    // <data encoding="base64">…</data>
    const open = find(bytes, ascii('<data'), start, end);
    const gt = open < 0 ? -1 : bytes.indexOf(62, open);
    const close = gt < 0 || gt > end ? -1 : find(bytes, DATA_END, gt, end);
    const meta = close < 0 ? bytes.subarray(start, Math.min(end, start + 100_000)) : bytes.subarray(close + DATA_END.length, end);
    resources.push({ meta: decode(meta.subarray(0, 200_000)), data: close < 0 ? null : bytes.subarray(gt + 1, close) });
    at = Math.min(end + RES_END.length, to);
  }
  parts.push(bytes.subarray(at, to));
  return { size: parts.reduce((n, p) => n + p.length, 0), text: () => parts.map(decode).join(''), resources };
}

/** ENML ağacını dönüştürücünün anladığı öğelere uyarlar: kod blokları ve görev grupları. */
function prepare(root, tasks) {
  for (const el of [...descendants(root)]) {
    if (el.tag !== 'div' || !el.attrs.style) continue;
    const style = styleOf(el);
    if (style['-en-codeblock'] === 'true' || style['--en-codeblock'] === 'true') el.tag = 'pre';
    else if (style['--en-task-group'] === 'true') {
      const id = /--en-id\s*:\s*([^;]+)/i.exec(el.attrs.style)?.[1].trim();
      el.tag = 'ul';
      el.children = tasks
        .filter((t) => t.group === id)
        .map((t) => ({ tag: 'li', attrs: {}, parent: el, children: [{ tag: 'input', attrs: t.done ? { type: 'checkbox', checked: '' } : { type: 'checkbox' }, children: [], parent: el }, { text: t.title + (t.due ? ` 📅 ${t.due}` : ''), parent: el }] }));
    }
  }
}

/** @param {import('./sources.js').Entry[]} entries @param {import('./output.js').Output} out */
export async function importEvernote(entries, out) {
  const files = entries.filter((e) => /\.enex$/i.test(e.path));
  for (const e of entries) if (!files.includes(e)) out.warn('unsupported', e.path);
  const total = files.reduce((n, e) => n + e.size, 0);
  let before = 0;
  // Notlar arası bağlantılar ENEX'te kimlikle durur ama hedefin kimliği yazılmaz; bağlantı metni (başlık) ile eşlenir.
  const titles = new Map();
  const books = [];
  for (const e of files) {
    await out.guard(e.path, async () => {
      if (e.size > LIMITS.archive) return out.warn('too-big', e.path);
      const bytes = await e.read();
      const dir = out.dir(stemOf(e.path));
      const notes = [];
      for (const range of noteRanges(bytes)) {
        const head = parseHtml(decode(bytes.subarray(range.from, Math.min(range.to, range.from + 8000))), { xml: true });
        const title = value(head, 'title') || L('Adsız');
        const path = out.placeNote(dir, title);
        if (!titles.has(fold(title))) titles.set(fold(title), path);
        notes.push({ ...range, title, path });
      }
      if (!notes.length) out.warn('corrupt', e.path);
      books.push({ e, dir, notes });
    });
  }
  for (const { e, dir, notes } of books) {
    const bytes = await e.read();
    for (const n of notes) {
      await out.tick(before + n.from, total, n.title);
      await out.guard(n.title, () => convert(bytes, n, dir));
    }
    before += e.size;
  }
  await out.tick(total, total);

  async function convert(bytes, n, dir) {
    if (n.broken) out.warn('corrupt', L`${n.title} (dosya yarım kalmış)`);
    const part = split(bytes, n);
    if (part.size > LIMITS.text) return out.warn('too-big', n.title);
    const note = child(parseHtml(part.text(), { xml: true }), 'note');
    const content = note && child(note, 'content');
    const body = parseHtml(content ? textOf(content) : '', { xml: true });
    const attrs = note && child(note, 'note-attributes');
    const tasks = note
      ? findAll(note, 'task').map((t) => ({
          title: value(t, 'title'),
          done: value(t, 'taskstatus') === 'completed',
          group: value(t, 'taskgroupnotelevelid'),
          due: isoDateTime(parseTime(value(t, 'duedate')))?.slice(0, 10),
        }))
      : [];
    prepare(body, tasks);

    // Ekler: <en-media hash> eşlemesi verinin MD5 özetiyle yapılır.
    const media = new Map();
    for (const r of part.resources) {
      const meta = parseHtml(r.meta, { xml: true });
      const name = value(meta, 'file-name');
      if (r.data && r.data.length > LIMITS.file * 1.4) {
        out.warn('too-big', `${n.title}: ${name || L('ek')}`);
        continue;
      }
      const data = r.data && fromBase64(new TextDecoder('latin1').decode(r.data));
      if (!data?.length) {
        out.warn('corrupt', `${n.title}: ${name || L('adsız ek')}`);
        continue;
      }
      const hash = md5(data);
      if (media.has(hash)) continue;
      const path = out.placeFile(out.dir('Ekler'), name || `${n.title}.${extensionForMime(value(meta, 'mime'))}`);
      media.set(hash, { path, used: false });
      await out.file(path, data);
    }

    const md = htmlToMarkdown(body, {
      styles: true,
      lineDivs: true,
      element(el) {
        if (el.tag === 'en-media') {
          const m = media.get((el.attrs.hash ?? '').toLowerCase());
          if (!m) return out.warn('missing-file', `${n.title}: ${el.attrs.type ?? L('ek')}`), '';
          m.used = true;
          const width = /^\d{1,5}(?:\.\d+)?(?:px)?$/.test(el.attrs.width ?? '') ? String(Math.round(parseFloat(el.attrs.width))) : '';
          return out.link(m.path, { embed: true, size: width });
        }
        if (el.tag === 'en-todo') return el.attrs.checked === 'true' ? DONE : TODO;
        if (el.tag === 'en-crypt') return out.warn('encrypted', n.title), el.attrs.hint ? L`🔒 [Evernote'ta şifrelenmiş bölüm; ipucu: ${cleanText(el.attrs.hint)}]` : L("🔒 [Evernote'ta şifrelenmiş bölüm]");
        return undefined;
      },
      task(li, ul) {
        const checked = styleOf(li)['--en-checked'];
        return checked ? checked === 'true' : styleOf(ul)['--en-todo'] === 'true' ? false : null;
      },
      link(href, text) {
        if (!/^evernote:|^https:\/\/www\.evernote\.com\/shard\//i.test(href)) return undefined;
        const to = titles.get(fold(text));
        if (!to) return out.warn('broken-link', `${n.title} → ${text}`), /^https/i.test(href) ? undefined : null;
        return out.link(to, { text });
      },
    });
    const rest = [...media.values()].filter((m) => !m.used).map((m) => out.link(m.path, { embed: true }));
    const tags = note ? note.children.filter((c) => isElement(c) && c.tag === 'tag').map((t) => cleanTag(textOf(t))).filter(Boolean) : [];
    const created = parseTime(value(note, 'created'));
    const updated = parseTime(value(note, 'updated')) ?? created;
    const head = frontmatter([
      ['tags', tags],
      ['tarih', dateProp(created)],
      ['güncelleme', updated !== created ? dateProp(updated) : null], // i18n-ignore
      ['kaynak', value(attrs, 'source-url')],
      ['yazar', value(attrs, 'author')],
    ]);
    const loose = tasks.filter((t) => t.title && !t.group).map((t) => `- [${t.done ? 'x' : ' '}] ${t.title}`);
    await out.note(n.path, `${head}# ${n.title}\n\n${[md, loose.join('\n'), rest.join('\n\n')].filter(Boolean).join('\n\n')}\n`, { mtime: updated, tags });
  }
}
