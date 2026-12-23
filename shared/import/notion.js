// Notion dışa aktarması (Markdown & CSV; HTML dışa aktarması da okunur). Sayfa adlarının sonundaki 32 haneli kimlikler
// atılır, bağlantılar yeni adlara yazılır, veritabanı CSV'leri frontmatter'lı notlara ve bir ```tablo bloğuna dönüşür.
import { L } from '../i18n.js';
import { splitFrontmatter } from '../links.js';
import { cleanKey } from '../props.js';
import { resolveColumn } from '../table-view.js';
import { parseCsv } from './csv.js';
import { dirOf, htmlNote, linker, NOTE_RE, PathMap, stemOf, stripTop } from './generic.js';
import { readText } from './sources.js';
import { cleanTag, decodePath, frontmatter, isoDate, isoDateTime, mapProse, rewriteMdLinks } from './util.js';

const ID = /[ _-]?([\da-f]{32})$/i;
const stripId = (name) => name.replace(ID, '').trim() || L('Adsız');
const idOf = (name) => ID.exec(name)?.[1].toLowerCase() ?? null;

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
/** "December 22, 2026 3:05 PM", "2026/12/22", "22/12/2026"… -> { type, value } ya da null. */
export function notionDate(text) {
  const s = text.trim();
  const m =
    /^([A-Za-z]{3,9}) (\d{1,2}), (\d{4})(?: (\d{1,2}):(\d\d)(?: ?([AP]M))?)?(?: \([A-Z+\-\d:]{2,9}\))?$/.exec(s) ?? /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?: (\d{1,2}):(\d\d)(?: ?([AP]M))?)?(?: \([A-Z+\-\d:]{2,9}\))?$/.exec(s);
  if (!m) return null;
  let [y, mo, d] = [m[1], m[2], m[3]].map(Number);
  if (/^[A-Za-z]/.test(m[1])) {
    mo = MONTHS.findIndex((x) => x.startsWith(m[1].toLowerCase().slice(0, 3)) && (m[1].length === 3 || x === m[1].toLowerCase())) + 1;
    [d, y] = [Number(m[2]), Number(m[3])];
  }
  let h = m[4] == null ? null : Number(m[4]);
  if (h != null && m[6]) h = (h % 12) + (m[6] === 'PM' ? 12 : 0);
  const date = new Date(y, mo - 1, d, h ?? 0, Number(m[5] ?? 0));
  if (!mo || date.getMonth() !== mo - 1 || date.getDate() !== d || (h ?? 0) > 23) return null;
  return h == null ? { type: 'date', value: isoDate(date) } : { type: 'datetime', value: isoDateTime(date.getTime()) };
}

const TAGS = /^(?:tags?|etiket(?:ler)?|labels?)$/i;

/** Sütunun değerlerinden ortak bir dönüştürücü çıkarır. */
export function columnReader(values) {
  const filled = values.map((v) => v.trim()).filter(Boolean);
  if (!filled.length) return () => null;
  if (filled.every((v) => /^(?:Yes|No)$/.test(v))) return (v) => v.trim() === 'Yes';
  if (filled.every((v) => /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(v))) return (v) => (v.trim() ? Number(v) : null);
  if (filled.every((v) => notionDate(v))) return (v) => (v.trim() ? notionDate(v) : null);
  if (filled.some((v) => v.includes(', ')) && filled.every((v) => v.length < 2000)) {
    // Çoklu seçim CSV'de "a, b" diye yazılır; aynı kısa seçenekler birden çok satırda yineleniyorsa liste sayılır.
    const seen = new Map();
    for (const v of filled) for (const t of new Set(v.split(', '))) seen.set(t, (seen.get(t) ?? 0) + 1);
    const tokens = [...seen.keys()];
    if (tokens.every((t) => t.length <= 40) && [...seen.values()].some((n) => n > 1) && tokens.length <= filled.length * 2) return (v) => (v.trim() ? v.trim().split(', ') : []);
  }
  return (v) => v.trim() || null;
}

/** "Ad (https://www.notion.so/…32hane), Öteki (../B.md)" ilişki değerleri. */
function relations(value) {
  if (!value.endsWith(')') || value.length > 20000) return null;
  const parts = value.split(/(?<=\)), /).map((p) => {
    const at = p.lastIndexOf(' (');
    const href = p.slice(at + 2, -1);
    return at > 0 && (/[\da-f]{32}/i.test(href) || /\.(?:md|csv)$/i.test(href)) ? { name: p.slice(0, at), href } : null;
  });
  return parts.every(Boolean) ? parts : null;
}

/** <aside> kutuları bilgi kutusuna çevrilir. */
export function asides(md) {
  if (!/^\s*<aside>/m.test(md)) return md;
  let open = false;
  let first = false;
  const out = mapProse(md, (line) => {
    if (!open && /^\s*<aside>\s*$/.test(line)) {
      open = first = true;
      return '> [!note]';
    }
    if (open && /^\s*<\/aside>\s*$/.test(line)) {
      open = false;
      return '';
    }
    if (!open) return line;
    if (first && !line.trim()) return '\u0000';
    first = false;
    return line.trim() ? '> ' + line : '>';
  });
  return out.replace(/\u0000\n/g, '').replace(/(?:^>[ \t]*\n)+(?=\n)/gm, '');
}

/** @param {import('./sources.js').Entry[]} source @param {import('./output.js').Output} out */
export async function importNotion(source, out) {
  const entries = stripTop(source, (top) => idOf(top)).sort((a, b) => (a.path < b.path ? -1 : 1));
  const map = new PathMap();
  const byId = new Map();
  // Klasör yolundaki kimlikler de atılır; aynı ada düşen iki farklı klasör ayrı kalır.
  const cleanDir = (dir) => {
    if (!dir) return '';
    if (!dirKey.has(dir)) dirKey.set(dir, (cleanDir(dirOf(dir)) ? cleanDir(dirOf(dir)) + '/' : '') + stripId(dir.slice(dir.lastIndexOf('/') + 1)));
    return dirKey.get(dir);
  };
  const dirKey = new Map();

  // ---- veritabanları: "Ad kimlik.csv" (görünüm) ve "Ad kimlik_all.csv" (bütün satırlar) ----
  const databases = new Map();
  for (const e of entries) {
    if (!/\.csv$/i.test(e.path)) continue;
    const all = /_all\.csv$/i.test(e.path);
    const key = e.path.replace(/(?:_all)?\.csv$/i, '');
    const db = databases.get(key) ?? { key, sources: [], entry: null };
    db.sources.push(e.path);
    if (!db.entry || all) db.entry = e;
    databases.set(key, db);
  }
  const csvPaths = new Set([...databases.values()].flatMap((d) => d.sources));

  const plan = [];
  for (const e of entries) {
    if (csvPaths.has(e.path)) continue;
    const dir = out.dir(cleanDir(dirOf(e.path)));
    const note = NOTE_RE.test(e.path);
    const stem = stemOf(e.path);
    const to = note ? out.placeNote(dir, stripId(stem)) : out.placeFile(dir, e.path.slice(e.path.lastIndexOf('/') + 1));
    map.set(e.path, to);
    if (note && idOf(stem)) byId.set(idOf(stem), to);
    plan.push({ e, to, note, dir });
  }

  const rowData = new Map(); // sayfa kaynağı -> { props, headers }
  const extra = []; // sayfası olmayan satırlar
  const tables = [];
  for (const db of databases.values()) {
    await out.guard(db.entry.path, async () => {
      const text = await readText(db.entry);
      if (text == null) return out.warn('too-big', db.entry.path);
      const rows = parseCsv(text);
      const stem = db.key.slice(db.key.lastIndexOf('/') + 1);
      const dir = out.dir(cleanDir(dirOf(db.key)));
      const to = out.placeNote(dir, stripId(stem));
      // Bağlantılar iki addan birini kullanabilir; dışa aktarmada yalnız biri bulunsa da çözülsün.
      for (const s of [...db.sources, db.key + '.csv', db.key + '_all.csv']) if (!map.get(s)) map.set(s, to);
      if (idOf(stem)) byId.set(idOf(stem), to);
      const headers = rows[0] ?? [];
      // Satır sayfalarının klasörü: "Ad kimlik/" ya da (yeni dışa aktarmalarda) "Ad/".
      const folders = [db.key, (dirOf(db.key) ? dirOf(db.key) + '/' : '') + stripId(stem)];
      const pages = plan.filter((p) => p.note && folders.includes(dirOf(p.e.path)));
      const rowDir = out.dir(cleanDir(folders[1]));
      const keys = propKeys(headers);
      const body = rows.slice(1);
      const readers = headers.map((h, i) => (TAGS.test(h.trim()) ? (v) => v.split(',').map(cleanTag).filter(Boolean) : columnReader(body.map((r) => r[i] ?? ''))));
      // Sayfalar CSV'yle başlıklarından eşlenir (dosya adları kısaltılmış olabilir).
      const byTitle = new Map();
      for (const p of pages) {
        const head = await readText(p.e).catch(() => null);
        const title = norm(/^#\s+(.*)$/m.exec((head ?? '').slice(0, 5000))?.[1] ?? stripId(stemOf(p.e.path)));
        byTitle.set(title, [...(byTitle.get(title) ?? []), p]);
      }
      let made = 0;
      for (const row of body) {
        if (!row.some((v) => v.trim())) continue;
        const props = keys.map((k, i) => (i === 0 ? null : [k, row[i] ?? '', readers[i]])).filter(Boolean);
        const page = byTitle.get(norm(row[0] ?? ''))?.shift();
        if (page) rowData.set(page.e.path, { props, headers, from: db.entry.path });
        else extra.push({ to: out.placeNote(rowDir, (row[0] ?? '').trim()), title: (row[0] ?? '').trim(), props, from: db.entry.path });
        made++;
      }
      tables.push({ to, title: stripId(stem), rowDir, columns: keys.slice(1), rows: made });
    });
  }

  const value = (from) => ([key, raw, read]) => {
    const rel = relations(raw.trim());
    if (rel) {
      const list = rel.map((r) => {
        const target = linkTo(from, r.href);
        return target ? out.link(target, { text: r.name }) : r.name;
      });
      return [key, list.length > 1 ? list : list[0]];
    }
    // Dosya sütunu: arşivdeki bir eke gidiyorsa bağlantı olur.
    const file = /\.[a-z\d]{2,5}$/i.test(raw) && raw.length < 1000 ? map.get(joinPath(dirOf(from), decodePath(raw.trim()))) : null;
    return [key, file ? out.link(file) : read(raw)];
  };
  const linkTo = (from, href) => {
    const id = /([\da-f]{32})(?:[?#].*)?$/i.exec(href)?.[1].toLowerCase();
    return (id && byId.get(id)) || map.get(joinPath(dirOf(from), decodePath(href)));
  };
  const link = (from) => {
    const local = linker(out, map, from);
    return (l) => {
      if (!/^https?:\/\/(?:www\.)?(?:notion\.so|[\w-]+\.notion\.site)\//i.test(l.href)) return local(l);
      const to = byId.get(/([\da-f]{32})(?:[?#].*)?$/i.exec(l.href)?.[1].toLowerCase() ?? '');
      return to ? out.link(to, { text: l.text }) : null;
    };
  };

  let done = 0;
  const total = plan.length + extra.length + tables.length;
  for (const { e, to, note, dir } of plan) {
    await out.tick(done++, total, e.path);
    await out.guard(e.path, async () => {
      if (!note) return out.file(to, e.read, { size: e.size, mtime: e.mtime });
      const text = await readText(e);
      if (text == null) return out.warn('too-big', e.path);
      if (/\.x?html?$/i.test(e.path)) {
        const page = htmlNote(text, { out, link: link(e.path), dir, name: stripId(stemOf(e.path)) });
        for (const f of page.files) await out.file(f.path, f.bytes);
        return out.note(to, page.text, { mtime: e.mtime });
      }
      const row = rowData.get(e.path);
      const props = row ? row.props.map(value(row.from)) : [];
      let body = asides(row ? dropProps(text, row.headers) : text);
      body = rewriteMdLinks(body, link(e.path));
      if (props.length && splitFrontmatter(body).lines) body = '\n' + body;
      const tags = props.find(([k]) => k === 'tags')?.[1];
      return out.note(to, frontmatter(props) + body, { mtime: e.mtime, tags: Array.isArray(tags) ? tags : [] });
    });
  }
  for (const r of extra) {
    await out.tick(done++, total, r.title);
    await out.guard(r.title || r.to, () => out.note(r.to, `${frontmatter(r.props.map(value(r.from)))}# ${r.title || L('Adsız')}\n`));
  }
  for (const t of tables) {
    await out.tick(done++, total, t.title);
    const folder = (out.target ? out.target + '/' : '') + t.rowDir;
    // i18n-ignore: blok sözdizimi
    const lines = ['```tablo', `kaynak: path:"${folder}/"`, `filtre: klasör = "${folder}"`, `sütunlar: ${['dosya', ...t.columns.slice(0, 20)].join(', ')}`, 'görünüm: tablo', '```'];
    await out.guard(t.title, () => out.note(t.to, `# ${t.title}\n\n${lines.join('\n')}\n`));
  }
  await out.tick(total, total);
}

const norm = (s) => s.normalize('NFC').replace(/\\([^\w\s])/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

function joinPath(dir, rel) {
  const base = dir ? dir.split('/') : [];
  for (const p of rel.split('/')) {
    if (p === '..') base.pop();
    else if (p && p !== '.') base.push(p);
  }
  return base.join('/').normalize('NFC');
}

/** CSV başlıklarından özellik adları: YAML'a uygun, benzersiz ve tablo görünümünün yerleşik sütunlarıyla çakışmayan. */
export function propKeys(headers) {
  const used = new Set();
  return headers.map((h, i) => {
    let key = TAGS.test(h.trim()) ? 'tags' : cleanKey(h.replace(/[,"`]/g, ' ')) || `Sütun ${i + 1}`; // i18n-ignore: özellik adı
    if (resolveColumn(key).id !== 'prop') key += ' (Notion)';
    const base = key;
    for (let n = 2; used.has(key.toLowerCase()); n++) key = `${base} ${n}`;
    used.add(key.toLowerCase());
    return key;
  });
}

/** Satır sayfasının başındaki "Sütun: değer" satırları frontmatter'a taşındığı için gövdeden çıkarılır. */
function dropProps(text, headers) {
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (/^#\s/.test(lines[i] ?? '')) i++;
  while (i < lines.length && !lines[i].trim()) i++;
  const names = headers.map((h) => h.trim() + ':').filter((h) => h.length > 1);
  const from = i;
  while (i < lines.length && names.some((n) => lines[i].startsWith(n))) i++;
  if (i > from && !(lines[i] ?? '').trim()) i++;
  if (i > from) lines.splice(from, i - from);
  return lines.join('\n');
}
