// Logseq (dosya tabanlı Markdown grafı): pages/ notlara, journals/ günlük notlara, assets/ eklere dönüşür.
// `anahtar:: değer` sayfa özellikleri frontmatter'a, TODO/DONE görev kutularına, ((blok)) başvuruları ^kimlik bağlantılarına çevrilir.
import { L } from '../i18n.js';
import { fold } from '../links.js';
import { dirOf, linker, PathMap, stemOf } from './generic.js';
import { readText } from './sources.js';
import { cleanTag, decodePath, frontmatter, isoDate, mapOutsideCode, mapProse, rewriteMdLinks, rewriteWikiLinks } from './util.js';

const UUID = '[\\da-f]{8}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{12}';
const PROP = /^([^\s:][^\s:]{0,60}):: ?(.*)$/;
const MARKER = /^(TODO|DOING|NOW|LATER|WAITING|WAIT|IN-PROGRESS|STARTED|DONE|CANCELED|CANCELLED)(?:\s+|$)/;
/** Logseq'in kendi iç özellikleri: Onedaisy Note'ta anlamı yok. */
const INTERNAL = /^(?:id|collapsed|heading|background-color|created-at|updated-at|ls-type|logseq\..*|hl-.*|card-.*|icon|filters|exclude-from-graph-view|public)$/i;

const MONTH = 'January February March April May June July August September October November December'.split(' ');
const DAY = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'));
/** Logseq'in :journal/page-title-format biçimi (ör. "MMM do, yyyy"). */
export function journalTitle(d, format) {
  const pad = (n) => String(n).padStart(2, '0');
  const values = {
    yyyy: d.getFullYear(), yy: String(d.getFullYear()).slice(-2), MMMM: MONTH[d.getMonth()], MMM: MONTH[d.getMonth()].slice(0, 3), MM: pad(d.getMonth() + 1), M: d.getMonth() + 1,
    do: ordinal(d.getDate()), dd: pad(d.getDate()), d: d.getDate(), EEEE: DAY[d.getDay()], EEE: DAY[d.getDay()].slice(0, 3), EE: DAY[d.getDay()].slice(0, 3), E: DAY[d.getDay()].slice(0, 3),
  };
  return format.replace(/'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|do|dd|d|EEEE|EEE|EE|E/g, (m, quoted) => (quoted != null ? quoted : String(values[m])));
}

/** Sayfa özellikleri (ilk bloktan önceki ya da yalnız özelliklerden oluşan ilk bloktaki `anahtar:: değer`). */
export function pageProps(text) {
  const lines = text.split('\n');
  const props = [];
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const start = i;
  const bullet = /^- ?/.test(lines[i] ?? '');
  for (; i < lines.length; i++) {
    const line = bullet ? lines[i].replace(i === start ? /^- ?/ : /^ {2}|^\t/, '') : lines[i];
    if (bullet && i > start && /^\s*- /.test(lines[i])) break;
    const m = PROP.exec(line.trim());
    if (m) props.push([m[1], m[2].trim()]);
    else if (!line.trim()) {
      if (!bullet) {
        i++;
        break;
      }
    } else return bullet ? { props: [], body: text } : { props, body: props.length ? lines.slice(i).join('\n') : text };
  }
  // İlk blok kimlik taşıyorsa ve başka özelliği yoksa sayfa özelliği değildir.
  return props.length ? { props, body: lines.slice(i).join('\n') } : { props: [], body: text };
}

const refList = (v) => {
  const refs = [...v.matchAll(/#?\[\[([^\]]+)\]\]|([^,]+)/g)].map((m) => (m[1] ?? m[2]).trim().replace(/^#/, '')).filter(Boolean);
  return refs;
};

/** @param {import('./sources.js').Entry[]} source @param {import('./output.js').Output} out */
export async function importLogseq(source, out) {
  // Graf klasörünün kökü: journals/ ya da pages/ klasörünün üstü.
  const anchor = source.find((e) => /(?:^|\/)(?:journals|pages|logseq)\//.test(e.path));
  const rootDir = anchor ? anchor.path.slice(0, /(?:^|\/)(?:journals|pages|logseq)\//.exec(anchor.path).index) : '';
  const entries = source.filter((e) => !rootDir || e.path.startsWith(rootDir + '/')).map((e) => (rootDir ? { ...e, path: e.path.slice(rootDir.length + 1) } : e));

  const config = entries.find((e) => e.path === 'logseq/config.edn');
  const edn = (config && (await readText(config, 2e6).catch(() => ''))) || '';
  const format = /^[^;\n]*:journal\/page-title-format\s+"([^"\n]{1,60})"/m.exec(edn)?.[1] ?? 'MMM do, yyyy';

  const map = new PathMap();
  const byName = new Map();
  const blockPage = new Map(); // blok kimliği -> çıktı yolu
  const wanted = new Set(); // başvurulan bloklar
  const plan = [];
  let done = 0;
  const total = entries.length * 2;
  const name = (key, to) => key && !byName.has(fold(key)) && byName.set(fold(key), to);

  for (const e of entries) {
    await out.tick(done++, total, e.path);
    if (/^logseq\//.test(e.path)) continue; // ayarlar, yedekler
    if (!/\.(?:md|markdown|org)$/i.test(e.path)) {
      if (/^(?:whiteboards|draws)\//.test(e.path) || /\.edn$/i.test(e.path)) {
        out.warn('unsupported', e.path);
        continue;
      }
      const to = out.placeFile(out.dir('Ekler'), e.path.slice(e.path.lastIndexOf('/') + 1));
      map.set(e.path, to);
      plan.push({ e, to, kind: 'file' });
      continue;
    }
    await out.guard(e.path, async () => {
      const text = await readText(e);
      if (text == null) return out.warn('too-big', e.path);
      const stem = stemOf(e.path);
      const org = /\.org$/i.test(e.path);
      const { props } = org ? { props: [] } : pageProps(text);
      const day = /^journals\//.test(e.path) ? /^(\d{4})[_-](\d\d)[_-](\d\d)$/.exec(stem) : null;
      let to;
      if (day) {
        const d = new Date(+day[1], +day[2] - 1, +day[3]);
        to = out.placeNote(out.dir('Günlük'), isoDate(d)); // i18n-ignore: varsayılan günlük klasörü
        for (const f of new Set([format, 'MMM do, yyyy', 'yyyy-MM-dd', 'yyyy_MM_dd'])) name(journalTitle(d, f), to);
      } else {
        const title = props.find(([k]) => k.toLowerCase() === 'title')?.[1] || decodePath(stem.replace(/___/g, '/'));
        const parts = title.split('/').map((p) => p.trim()).filter(Boolean);
        to = out.placeNote(out.dir(parts.slice(0, -1).join('/')), parts.at(-1) ?? stem);
        name(title, to);
        name(decodePath(stem), to);
      }
      map.set(e.path, to);
      for (const [k, v] of props) if (/^alias(?:es)?$/i.test(k)) for (const a of refList(v)) name(a, to);
      for (const m of text.matchAll(new RegExp(`^\\s*(?:- )?id:: (${UUID})\\s*$`, 'gim'))) blockPage.set(m[1].toLowerCase(), to);
      for (const m of text.matchAll(new RegExp(`\\(\\((${UUID})\\)\\)`, 'gi'))) wanted.add(m[1].toLowerCase());
      plan.push({ e, to, kind: org ? 'org' : 'page', day: !!day, stem });
    });
  }

  for (const { e, to, kind, stem } of plan) {
    await out.tick(done++, total, e.path);
    await out.guard(e.path, async () => {
      if (kind === 'file') return out.file(to, e.read, { size: e.size, mtime: e.mtime });
      const text = await readText(e);
      if (kind === 'org') {
        // Org sözdizimi çevrilmez; metin kaybolmasın diye olduğu gibi kod bloğunda saklanır.
        out.warn('unsupported', L`${e.path} (Org biçimi çevrilmeden kod bloğu olarak eklendi)`);
        return out.note(to, `# ${stem}\n\n\`\`\`\`org\n${text}\n\`\`\`\`\n`, { mtime: e.mtime });
      }
      const { props, body } = pageProps(text);
      const tags = [];
      const head = [];
      for (const [k, v] of props) {
        if (/^tags?$/i.test(k)) tags.push(...refList(v).map(cleanTag).filter(Boolean));
        else if (/^alias(?:es)?$/i.test(k)) head.push(['aliases', refList(v)]);
        else if (!INTERNAL.test(k) && !/^title$/i.test(k)) head.push([k, propValue(v)]);
      }
      const page = convertBlocks(body, { wanted, out, page: e.path, inline: (md) => inline(md, e.path) });
      return out.note(to, frontmatter([['tags', [...new Set(tags)]], ...head]) + page, { mtime: e.mtime, tags });
    });
  }
  await out.tick(total, total);

  function propValue(v) {
    const linkRef = (s) => rewriteWikiLinks(s, wiki);
    if (/^(?:true|false)$/i.test(v)) return v.toLowerCase() === 'true';
    if (/^-?\d{1,15}(?:\.\d+)?$/.test(v)) return Number(v);
    const refs = [...v.matchAll(/\[\[[^\]]+\]\]/g)];
    if (refs.length > 1 && !v.replace(/\[\[[^\]]+\]\]/g, '').replace(/[\s,]/g, '')) return refs.map((m) => linkRef(m[0]));
    return linkRef(v);
  }
  function wiki({ embed, target, anchor, alias }) {
    const to = byName.get(fold(target));
    return to ? out.link(to, { text: alias || (anchor ? '' : target), anchor, embed }) : null;
  }
  function blockRef(id, page, { text = '', embed = false } = {}) {
    const to = blockPage.get(id.toLowerCase());
    if (!to) return out.warn('broken-link', `${page} → ((${id}))`), null;
    return out.link(to, { text, anchor: '^' + id.toLowerCase(), embed });
  }
  /** Bağlantılar, makrolar ve vurgu; kod dışındaki metin için. */
  function inline(md, page) {
    let s = mapProse(md, (line) =>
      mapOutsideCode(line, (part) =>
        part
          .replace(new RegExp(`\\[([^\\]\\n]{0,300})\\]\\(\\(\\((${UUID})\\)\\)\\)`, 'gi'), (all, text, id) => blockRef(id, page, { text }) ?? text)
          .replace(/\[([^\]\n]{0,300})\]\(\[\[([^\]\n]{1,300})\]\]\)/g, '[[$2|$1]]')
          .replace(/#\[\[([^\]\n]{1,300})\]\]/g, (_all, t) => (byName.has(fold(t)) || !cleanTag(t) ? `[[${t}]]` : '#' + cleanTag(t)))
          .replace(/\^\^(?=\S)([^^\n]{1,500})\^\^/g, '==$1=='),
      ),
    );
    s = rewriteWikiLinks(s, wiki);
    s = mapProse(s, (line) =>
      mapOutsideCode(line, (part) =>
        part
          .replace(new RegExp(`\\{\\{embed\\s+\\(\\((${UUID})\\)\\)\\s*\\}\\}`, 'gi'), (all, id) => blockRef(id, page, { embed: true }) ?? all)
          .replace(/\{\{embed\s+(\[\[[^\]\n]+\]\])\s*\}\}/gi, (_all, link) => '!' + link.replace(/\|[^\]]*(?=\]\])/, ''))
          .replace(/\{\{(?:video|youtube|vimeo|bilibili|tweet|twitter)\s+(https?:\/\/[^\s}]+)\s*\}\}/gi, '<$1>')
          .replace(/\{\{cloze\s+([^{}\n]*)\}\}/gi, '$1')
          .replace(new RegExp(`\\(\\((${UUID})\\)\\)`, 'gi'), (all, id) => blockRef(id, page) ?? all)
          .replace(/\{\{(?:query|renderer|function|namespace|zotero)[^\n]*\}\}/gi, (all) => (out.warn('unsupported', `${page}: ${all.slice(0, 80)}`), '`' + all.replace(/`/g, "'") + '`')),
      ),
    );
    const local = linker(out, map, dirOf(page) ? page : 'pages/' + page);
    s = rewriteMdLinks(s, (l) => {
      const width = l.embed ? /:width (\d{1,5})/.exec(s.slice(s.indexOf(l.href), s.indexOf(l.href) + l.href.length + 80))?.[1] : '';
      return local(width ? { ...l, text: width } : l);
    });
    return s.replace(/(!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\([^)\n]*\))\{:[^}\n]*\}/g, '$1');
  }
}

/** Anahatı blok blok gezer: görevler, özellikler, tarihler ve blok kimlikleri. */
export function convertBlocks(text, { wanted, out, page, inline }) {
  const lines = text.split('\n');
  const result = [];
  let block = null;
  let fence = '';
  const flush = () => {
    if (block) result.push(...finish(block));
    block = null;
  };
  for (const line of lines) {
    const f = /^\s*(?:- )?(`{3,}|~{3,})/.exec(line);
    const m = fence ? null : /^(\s*)-(?: (.*))?$/.exec(line);
    if (m && !/^\s*---+\s*$/.test(line)) {
      flush();
      block = { indent: m[1], pad: m[1] + '  ', bullet: true, lines: [m[2] ?? ''] };
    } else if (block) block.lines.push(line);
    else {
      block = { indent: '', pad: '', bullet: false, lines: [line] };
    }
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = '';
    }
  }
  flush();
  return inline(result.join('\n')).replace(/^\n+/, '');

  function finish(b) {
    const kept = [];
    let id = null;
    const dates = [];
    let code = '';
    let log = false;
    for (const raw of b.lines) {
      const t = raw.trim();
      const fm = /^(`{3,}|~{3,})/.exec(t);
      if (fm) code = !code ? fm[1] : fm[1][0] === code[0] && fm[1].length >= code.length ? '' : code;
      if (code || fm) {
        kept.push(raw);
        continue;
      }
      if (log || t === ':LOGBOOK:') {
        log = t !== ':END:';
        continue;
      }
      const prop = PROP.exec(t);
      if (prop) {
        if (prop[1].toLowerCase() === 'id') id = prop[2].trim().toLowerCase();
        if (INTERNAL.test(prop[1])) continue;
      }
      const when = /^(SCHEDULED|DEADLINE): <(\d{4}-\d\d-\d\d)[^>]*>$/.exec(t);
      if (when) {
        dates.push((when[1] === 'DEADLINE' ? '📅 ' : '⏳ ') + when[2]);
        continue;
      }
      kept.push(raw);
    }
    if (!b.bullet) return kept;
    let first = kept.shift() ?? '';
    const mark = MARKER.exec(first);
    let box = '';
    if (mark) {
      const state = mark[1];
      first = first.slice(mark[0].length);
      const closed = /^(?:DONE|CANCELL?ED)$/.test(state);
      box = `[${closed ? 'x' : ' '}] `;
      if (/^CANCEL/.test(state) && first.trim()) first = `~~${first.trim()}~~`;
      out.stats.tasks++;
    }
    first = first.replace(/^((?:~~)?)\[#([ABC])\]\s*/, (_m, s, p) => s + { A: '⏫ ', B: '🔼 ', C: '🔽 ' }[p]);
    if (dates.length) first = `${first} ${dates.join(' ')}`.trim();
    if (id && wanted.has(id)) {
      // Kimlik, öğenin ilk paragrafının son satırına yazılır; blok kodla başlıyorsa yazılamaz.
      if (/^\s*(?:`{3,}|~{3,})/.test(first)) out.warn('lossy', L`${page}: kod bloğuna giden blok başvurusu`);
      else {
        let at = -1;
        while (at + 1 < kept.length && kept[at + 1].trim() && !/^\s*(?:`{3,}|~{3,}|>|\||#)/.test(kept[at + 1])) at++;
        if (at < 0) first = `${first} ^${id}`.trim();
        else kept[at] = `${kept[at]} ^${id}`;
      }
    }
    return [`${b.indent}- ${box}${first}`.trimEnd(), ...kept];
  }
}
