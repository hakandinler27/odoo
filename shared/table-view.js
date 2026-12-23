// Tablo görünümü (```tablo kod bloğu): tanım ayrıştırma, filtre ifadeleri, sıralama, gruplama,
// frontmatter değerlerini okuyan küçük YAML alt kümesi ve tek anahtarlık frontmatter güncelleyici.
// Yan etkisizdir; ana süreç (indeks, yazma) ve arayüz (çizim) ortak kullanır.
import { perLang, shortMonths } from './daily.js';
import { L, lang } from './i18n.js';
import { dirname, fold } from './links.js';

const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
const ASCII = { ö: 'o', ü: 'u', ş: 's', ç: 'c', ğ: 'g', â: 'a', î: 'i', û: 'u' };
/** Anahtar sözcük karşılaştırması: büyük/küçük harf ve Türkçe işaretler önemsenmez ("Sütunlar" = "sutunlar"). */
const ascii = (s) =>
  fold(String(s).trim())
    .replace(/[öüşçğâîû]/g, (c) => ASCII[c])
    .replace(/\s+/g, ' ');

// ---------- Tarihler ----------

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * `2026-01-31` ya da `2026-01-31T14:30(:00)` biçimindeki metni yerel zamana çevirir.
 * @returns {{time: number, hasTime: boolean} | null}
 */
export function parseDate(text) {
  const m = typeof text === 'string' ? DATE_RE.exec(text.trim()) : null;
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const date = new Date(y, mo - 1, d, h, mi, s);
  if (date.getMonth() !== mo - 1) return null; // 31 Şubat gibi
  return { time: date.getTime(), hasTime: m[4] != null };
}

const two = (n) => String(n).padStart(2, '0');

/** `31.01.2026` (İngilizcede `31 Jan 2026`), saat varsa `31.01.2026 14:30`. value: tarih metni ya da epoch ms. */
export function formatDate(value, withTime, to = lang()) {
  const parsed = typeof value === 'number' ? { time: value, hasTime: true } : parseDate(value);
  if (!parsed || !Number.isFinite(parsed.time)) return value == null ? '' : String(value);
  const d = new Date(parsed.time);
  const day = to === 'en' ? `${d.getDate()} ${shortMonths()[d.getMonth()]} ${d.getFullYear()}` : `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`;
  return (withTime ?? parsed.hasTime) ? `${day} ${two(d.getHours())}:${two(d.getMinutes())}` : day;
}

function dayStart(time) {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// ---------- YAML alt kümesi ----------

const NUMBER_RE = /^[-+]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/;
const ESCAPES = { n: '\n', t: '\t', r: '\r', 0: '\0', '"': '"', '\\': '\\', '/': '/' };

/** Tırnaksız bir YAML değerini türüne çevirir. */
function plainValue(text) {
  if (text === '' || text === '~' || /^null$/i.test(text)) return null;
  if (/^true$/i.test(text)) return true;
  if (/^false$/i.test(text)) return false;
  if (NUMBER_RE.test(text)) return Number(text);
  return text;
}

/**
 * Tek satırlık skaler: tırnaklı metin, sayı, mantıksal, tarih (metin olarak kalır), boş.
 * @returns {{value: any, quote: string, comment: string} | null} null: bu alt kümeyle okunamıyor
 */
function parseScalar(raw, allowComment = true) {
  const text = raw.trim();
  if (text[0] === '"' || text[0] === "'") {
    const q = text[0];
    let out = '';
    let i = 1;
    for (; i < text.length; i++) {
      const c = text[i];
      if (q === '"' && c === '\\') {
        const n = text[++i];
        if (n === 'u' || n === 'x') {
          const len = n === 'u' ? 4 : 2;
          const hex = text.slice(i + 1, i + 1 + len);
          if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(hex)) return null;
          out += String.fromCharCode(parseInt(hex, 16));
          i += len;
        } else if (n == null) return null;
        else out += ESCAPES[n] ?? n;
      } else if (c === q) {
        if (q === "'" && text[i + 1] === "'") {
          out += "'";
          i++;
        } else break;
      } else out += c;
    }
    if (i >= text.length) return null; // Kapanmamış tırnak
    const rest = text.slice(i + 1);
    if (rest.trim() && !(allowComment && /^\s+#/.test(rest))) return null;
    return { value: out, quote: q, comment: rest.trim() ? rest : '' };
  }
  let body = text;
  let comment = '';
  const hash = allowComment ? /(^|\s+)#/.exec(text) : null;
  if (hash) {
    body = text.slice(0, hash.index).trim();
    comment = text.slice(hash.index);
    if (!/^\s/.test(comment)) comment = ' ' + comment;
  }
  return { value: plainValue(body), quote: '', comment };
}

/** `[a, "b, c", 3]` → öğeler; iç içe yapı varsa null. */
function parseInlineList(text) {
  const inner = text.slice(1, -1);
  const parts = [];
  let cur = '';
  let quote = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote) {
      cur += c;
      if (quote === '"' && c === '\\') cur += inner[++i] ?? '';
      else if (c === quote) quote = '';
    } else if ((c === '"' || c === "'") && !cur.trim()) {
      quote = c;
      cur += c;
    } else if (c === ',') {
      parts.push(cur);
      cur = '';
    } else if ('[]{}'.includes(c)) return null;
    else cur += c;
  }
  if (quote) return null;
  parts.push(cur);
  const out = [];
  for (const p of parts) {
    if (!p.trim()) continue;
    const item = parseScalar(p, false);
    if (!item) return null;
    if (item.value != null) out.push(item.value);
  }
  return out;
}

const KEY_RE = /^((?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#'"][^:]*?))[ \t]*:)(?:[ \t]+(.*))?$/;
const ITEM_RE = /^([ \t]*)-(?:[ \t]+(.*))?$/;
/** `|`, `>-`, `|2+` … çok satırlı metin başlatıcıları */
const BLOCK_SCALAR_RE = /^[|>][+\-\d]*\s*(#.*)?$/;
const WIKI_VALUE_RE = /^\[\[[^\[\]]*\]\]$/;

/**
 * Frontmatter bloğunu satır konumlarıyla tarar. Güncelleyici yalnız ilgili anahtarın satırlarını
 * değiştirebilsin diye her girdinin dosyadaki bayt aralığı tutulur.
 * kind: scalar | inline-list | block-list | complex (dokunulmaz)
 */
function scanFrontmatter(content) {
  const open = /^\uFEFF?---[ \t]*(\r?\n)/.exec(content);
  if (!open) return null;
  const lines = [];
  let pos = open[0].length;
  let close = -1;
  while (pos <= content.length) {
    const nl = content.indexOf('\n', pos);
    const end = nl < 0 ? content.length : nl + 1;
    let textEnd = nl < 0 ? content.length : nl;
    if (content[textEnd - 1] === '\r' && nl >= 0) textEnd--;
    const text = content.slice(pos, textEnd);
    if (/^---[ \t]*$/.test(text)) {
      close = pos;
      break;
    }
    lines.push({ text, start: pos, textEnd, end });
    if (nl < 0) break;
    pos = end;
  }
  if (close < 0) return null;

  const entries = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i].text;
    const m = /^\s*(#.*)?$/.test(line) || /^-(\s|$)/.test(line) ? null : KEY_RE.exec(line);
    if (!m) {
      i++;
      continue;
    }
    const key = m[2] != null ? m[2].replace(/\\(.)/g, '$1') : m[3] != null ? m[3].replace(/''/g, "'") : m[4].trim();
    const rest = (m[5] ?? '').trim();
    // Devam satırları: girintili satırlar ve (değer boşsa) satır başındaki `- öğe`ler.
    let to = i + 1;
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].text;
      if (!t.trim()) continue; // Boş satır ancak ardından devam satırı gelirse girdiye katılır.
      if (/^[ \t]/.test(t) || (!rest && /^-(\s|$)/.test(t))) to = j + 1;
      else break;
    }
    const cont = lines.slice(i + 1, to).filter((l) => l.text.trim() && !/^\s*#/.test(l.text));
    const entry = { key, prefix: m[1], from: i, to, kind: 'complex', value: null, quote: '', comment: '', indent: '  ' };
    if (rest && !cont.length) {
      if (WIKI_VALUE_RE.test(rest)) Object.assign(entry, { kind: 'scalar', value: rest });
      else if (rest[0] === '[') {
        const bare = rest.replace(/\s+#.*$/, '');
        const list = bare.endsWith(']') ? parseInlineList(bare) : null;
        if (list) Object.assign(entry, { kind: 'inline-list', value: list, comment: rest.slice(bare.length) });
      } else if (!'{&*!%@`'.includes(rest[0]) && !BLOCK_SCALAR_RE.test(rest)) {
        const s = parseScalar(rest);
        if (s) Object.assign(entry, { kind: 'scalar', value: s.value, quote: s.quote, comment: s.comment });
      }
    } else if (!rest && !cont.length) {
      entry.kind = 'scalar';
    } else if (!rest) {
      const items = [];
      let indent = null;
      let ok = true;
      for (const l of cont) {
        const it = ITEM_RE.exec(l.text);
        const body = (it?.[2] ?? '').trim();
        indent ??= it?.[1];
        const plain = it && it[1] === indent && !/^(?:[{&*!%@`]|-(\s|$))/.test(body) && !BLOCK_SCALAR_RE.test(body);
        const s = plain && (WIKI_VALUE_RE.test(body) || body[0] !== '[') ? parseScalar(body) : null;
        // `- anahtar: değer` bir eşlemdir; bu alt kümenin dışında.
        if (!s || (!s.quote && typeof s.value === 'string' && !WIKI_VALUE_RE.test(body) && /:(\s|$)/.test(s.value))) {
          ok = false;
          break;
        }
        if (s.value != null) items.push(s.value);
      }
      if (ok) Object.assign(entry, { kind: 'block-list', value: items, indent: indent ?? '  ' });
    }
    if (entry.kind === 'complex') {
      entry.value = [rest, ...lines.slice(i + 1, to).map((l) => l.text)].filter((t) => t.trim()).join('\n');
    }
    entries.push(entry);
    i = to;
  }
  return { lines, entries, close, eol: open[1], bodyStart: open[0].length };
}

/**
 * Notun frontmatter özelliklerini türleriyle okur.
 * Metin, sayı, mantıksal, boş (null), tarih (`YYYY-MM-DD` metni olarak) ve skaler listeler desteklenir;
 * iç içe eşlemler, çok satırlı metinler gibi yapılar ham metin olarak verilir ve `readonly`de listelenir.
 * @param {string} content
 * @returns {{props: Record<string, any>, readonly: string[]}}
 */
export function readProps(content) {
  const fm = scanFrontmatter(String(content ?? ''));
  const props = new Map();
  const readonly = new Set();
  for (const e of fm?.entries ?? []) {
    props.set(e.key, e.value);
    if (e.kind === 'complex') readonly.add(e.key);
    else readonly.delete(e.key);
  }
  return { props: Object.fromEntries(props), readonly: [...readonly] };
}

// ---------- Frontmatter güncelleyici ----------

const doubleQuoted = (s) =>
  '"' + s.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"';

/** Metin tırnaksız yazılırsa aynı değer olarak geri okunur mu? */
function plainSafe(s, inList) {
  if (s === '' || s !== s.trim() || /[\n\r\t]/.test(s)) return false;
  if ('-?:,[]{}#&*!|>\'"%@`~'.includes(s[0])) return false;
  if (/:(\s|$)|\s#/.test(s)) return false;
  if (inList && /[,\[\]{}]/.test(s)) return false;
  return plainValue(s) === s;
}

function formatScalar(value, quote = '', inList = false) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : doubleQuoted(String(value));
  const s = String(value);
  if (quote === "'" && !/[\n\r\t]/.test(s)) return "'" + s.replace(/'/g, "''") + "'";
  return quote || !plainSafe(s, inList) ? doubleQuoted(s) : s;
}

const formatKey = (key) => (/^[\p{L}\p{N}_][\p{L}\p{N}_ .\/-]*$/u.test(key) && key === key.trim() ? key : doubleQuoted(key));

function cleanValue(value) {
  if (value == null) return null;
  if (Array.isArray(value)) {
    return value
      .filter((v) => v != null && (typeof v !== 'string' || v.trim() !== ''))
      .map((v) => (typeof v === 'number' || typeof v === 'boolean' ? v : String(v).trim()));
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return String(value);
}

/**
 * Notun frontmatter'ında tek bir özelliği yazar/değiştirir/siler; dosyanın geri kalanına dokunmaz
 * (öteki satırlar, yorumlar, satır sonu biçimi ve gövde bayt bayt aynı kalır).
 *  - value null/undefined: anahtar silinir (yoksa içerik aynen döner).
 *  - Frontmatter yoksa ve değer verilmişse en başa yeni bir blok eklenir.
 *  - Var olan liste biçimi (satır içi `[a, b]` / blok `- a`), tırnak türü ve satır sonu yorumu korunur.
 *  - Anahtarın değeri desteklenmeyen (iç içe/çok satırlı) YAML ise hata fırlatır; hiçbir şey değişmez.
 * @param {string} content
 * @param {string} key
 * @param {string | number | boolean | null | undefined | (string | number | boolean)[]} value
 * @returns {string}
 */
export function setProperty(content, key, value) {
  const name = String(key ?? '').trim();
  if (!name || /[\r\n]/.test(name)) throw new Error(L('Geçersiz özellik adı'));
  const next = cleanValue(value);
  const fm = scanFrontmatter(content);
  const render = (prefix, entry, eol) => {
    if (!Array.isArray(next)) return `${prefix} ${formatScalar(next, entry?.kind === 'scalar' ? entry.quote : '')}${entry?.kind === 'scalar' ? entry.comment : ''}`;
    if (!next.length) return `${prefix} []`;
    if (entry?.kind === 'inline-list') return `${prefix} [${next.map((v) => formatScalar(v, '', true)).join(', ')}]${entry.comment}`;
    const indent = entry?.kind === 'block-list' ? entry.indent : '  ';
    return [prefix, ...next.map((v) => `${indent}- ${formatScalar(v)}`)].join(eol);
  };
  if (!fm) {
    if (next == null) return content;
    const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
    const eol = /\r\n/.test(content) && content.indexOf('\r\n') === content.indexOf('\n') - 1 ? '\r\n' : '\n';
    return `${bom}---${eol}${render(formatKey(name) + ':', null, eol)}${eol}---${eol}${content.slice(bom.length)}`;
  }
  const same = fm.entries.filter((e) => e.key === name);
  const entry = (same.length ? same : fm.entries.filter((e) => fold(e.key) === fold(name))).at(-1);
  if (!entry) {
    if (next == null) return content;
    return content.slice(0, fm.close) + render(formatKey(name) + ':', null, fm.eol) + fm.eol + content.slice(fm.close);
  }
  if (entry.kind === 'complex') throw new Error(L`“${entry.key}” özelliği bu görünümün düzenleyemediği bir YAML yapısı içeriyor; notu açıp elle düzenleyin.`);
  if (next != null && JSON.stringify(next) === JSON.stringify(entry.value)) return content; // Değer aynı: biçime dokunma.
  const first = fm.lines[entry.from];
  const last = fm.lines[entry.to - 1];
  if (next == null) return content.slice(0, first.start) + content.slice(last.end);
  const text = render(entry.prefix, entry, fm.eol);
  return content.slice(0, first.start) + text + content.slice(last.textEnd);
}

// ---------- Tanım (```tablo bloğu) ----------

/** Kod bloğunun dili (küçük harfe çevrilmiş) tablo görünümü mü? */
export const isTableLang = (name) => name === 'tablo' || name === 'table-view';

/** Tanım anahtarlarının ve sabit değerlerin blokta yazılan Türkçe ve İngilizce adları; ikisi de her zaman okunur. */
const KEY_NAMES = {
  // i18n-ignore
  source: ['kaynak', 'source'], columns: ['sütunlar', 'columns'], sort: ['sırala', 'sort'], group: ['grupla', 'group'],
  filter: ['filtre', 'filter'],
  // i18n-ignore
  view: ['görünüm', 'view'], groups: ['gruplar', 'groups'], date: ['tarih', 'date'], end: ['bitiş', 'end'], zoom: ['ölçek', 'zoom'],
  // i18n-ignore
  cover: ['kapak', 'cover'], summary: ['özet', 'summary'], limit: ['limit', 'limit'],
};
const VIEW_NAMES = { tablo: 'table', liste: 'list', kart: 'cards', pano: 'board', takvim: 'calendar', zaman: 'timeline' };
const ZOOM_NAMES = { gün: 'day', hafta: 'week', ay: 'month' };

/** Anahtarın `to` dilindeki adı. @param {keyof typeof KEY_NAMES} id */
export const keyName = (id, to = lang()) => KEY_NAMES[id][to === 'en' ? 1 : 0];

const help = (id, hint) => ({
  get key() {
    return keyName(id);
  },
  get hint() {
    return hint();
  },
});
/** Hata kutusunda gösterilen geçerli anahtarlar. */
export const SPEC_KEYS = [
  help('source', () => L('arama sorgusu (tag:proje path:Klasör "ifade"); boşsa tüm notlar')),
  help('columns', () => L('dosya, klasör, etiketler, oluşturma, değişiklik, bağlantılar, geri bağlantılar ya da özellik adları')),
  help('sort', () => L('bitiş artan, öncelik azalan')),
  help('group', () => L('tek bir sütun')),
  help('filter', () => L('durum != "bitti" ve öncelik >= 2')),
  help('view', () => L('tablo, liste, kart, pano, takvim ya da zaman')),
  help('groups', () => L('grupların sırası; pano boş olanları da gösterir (yapılacak, sürüyor, bitti)')),
  help('date', () => L('takvim ve zaman görünümünde başlangıç tarihi olan özellik')),
  help('end', () => L('bitiş tarihi olan özellik (isteğe bağlı)')),
  help('zoom', () => L('zaman görünümünde gün, hafta ya da ay')),
  help('cover', () => L('kartlarda kapak görseli olarak gösterilecek özellik')),
  help('summary', () => L('tablonun alt satırı: süre toplam, öncelik ortalama, dosya sayı (en az, en çok)')),
  help('limit', () => L('en çok satır sayısı')),
];

const KEY_ALIASES = {
  kaynak: 'source', source: 'source', from: 'source', sorgu: 'source', query: 'source',
  sutunlar: 'columns', sutun: 'columns', columns: 'columns', kolonlar: 'columns', column: 'columns',
  sirala: 'sort', siralama: 'sort', sort: 'sort', 'sort by': 'sort',
  grupla: 'group', grup: 'group', group: 'group', 'group by': 'group',
  filtre: 'filter', filter: 'filter', where: 'filter', kosul: 'filter',
  gorunum: 'view', view: 'view',
  limit: 'limit', sinir: 'limit',
  gruplar: 'groups', groups: 'groups', 'grup sirasi': 'groups', 'group order': 'groups',
  tarih: 'date', baslangic: 'date', date: 'date', start: 'date',
  bitis: 'end', end: 'end',
  olcek: 'zoom', zoom: 'zoom', scale: 'zoom',
  kapak: 'cover', cover: 'cover',
  ozet: 'summary', summary: 'summary',
};
/** Tanım anahtarının (takma adları ve yazım farklarını toplayan) iç adı; bilinmiyorsa undefined. */
export const specKey = (name) => KEY_ALIASES[ascii(name)];
const SPEC_LINE_RE = /^([\p{L}_][\p{L}\p{N}_ ]*?)\s*:(.*)$/u;
const ENGLISH_KEYS = new Set([...Object.values(KEY_NAMES).map((names) => names[1]), 'from', 'query', 'column', 'sort by', 'group by', 'where', 'start', 'scale', 'group order']);

/**
 * Bloğun yazıldığı dil: anahtarların çoğu hangi dildeyse. Anlaşılmıyorsa `fallback`.
 * @template {string} T @param {string} source @param {T} fallback
 */
export function specLang(source, fallback) {
  let score = 0;
  for (const line of String(source ?? '').split(/\r?\n/)) {
    const name = SPEC_LINE_RE.exec(line.trim())?.[1];
    if (name && specKey(name) && specKey(name) !== 'limit') score += ENGLISH_KEYS.has(ascii(name)) ? 1 : -1;
  }
  return score > 0 ? 'en' : score < 0 ? 'tr' : fallback;
}
/**
 * Bloğa yazılacak anahtar ve değerleri bloğun dilindeki adlarına çevirir (değiştirilmeyen satırlar olduğu gibi kalır).
 * @param {string} source @param {Partial<Record<keyof typeof KEY_NAMES, string>>} values view ve zoom iç adıyla (`pano`, `hafta`) verilir
 * @returns {Record<string, string>}
 */
export function specWords(source, values) {
  const to = specLang(source, lang());
  const word = (id, value) => (to === 'en' ? ((id === 'view' ? VIEW_NAMES : id === 'zoom' ? ZOOM_NAMES : {})[value] ?? value) : value);
  return Object.fromEntries(Object.entries(values).map(([id, value]) => [keyName(id, to), word(id, value)]));
}
const VIEWS = {
  pano: 'pano', kanban: 'pano', board: 'pano',
  takvim: 'takvim', calendar: 'takvim',
  zaman: 'zaman', 'zaman cizelgesi': 'zaman', timeline: 'zaman', gantt: 'zaman',
  tablo: 'tablo', table: 'tablo', liste: 'liste', list: 'liste', kart: 'kart', kartlar: 'kart', card: 'kart', cards: 'kart',
};
// i18n-ignore
const ZOOMS = { gun: 'gün', day: 'gün', hafta: 'hafta', week: 'hafta', ay: 'ay', month: 'ay' };
const SUMMARIES = {
  sayi: 'count', adet: 'count', count: 'count',
  toplam: 'sum', sum: 'sum', total: 'sum',
  ortalama: 'avg', ort: 'avg', avg: 'avg', average: 'avg',
  'en az': 'min', enaz: 'min', min: 'min', minimum: 'min',
  'en cok': 'max', encok: 'max', max: 'max', maximum: 'max',
};
/** Özet işlevlerinin tabloda görünen adları. */
export const summaryLabels = perLang(() => ({ count: L('Sayı@@özet'), sum: L('Toplam@@özet'), avg: L('Ortalama'), min: L('En az'), max: L('En çok') }));
const BUILTINS = {
  dosya: 'file', file: 'file',
  klasor: 'folder', folder: 'folder',
  yol: 'path', path: 'path',
  etiketler: 'tags', etiket: 'tags',
  olusturma: 'ctime', olusturulma: 'ctime', created: 'ctime', ctime: 'ctime',
  degisiklik: 'mtime', degistirme: 'mtime', modified: 'mtime', mtime: 'mtime',
  baglantilar: 'links', links: 'links',
  'geri baglantilar': 'backlinks', geribaglantilar: 'backlinks', backlinks: 'backlinks',
};
const DESC = new Set(['azalan', 'desc', 'descending', 'z-a', 'ters']);
const ASC = new Set(['artan', 'asc', 'ascending', 'a-z']);
/** `sütunlar:` yazılmamış blokta görünen sütunlar; adları arayüz dilindedir. */
const defaultColumns = () => (lang() === 'en' ? ['file', 'tags', 'modified'] : ['dosya', 'etiketler', 'değişiklik']).map((name) => resolveColumn(name, true)); // i18n-ignore

/**
 * Sütun adını çözer: yerleşik sütunlar (dosya, klasör, …) ya da frontmatter özelliği.
 * `tags` olağan olarak notun (düzenlenebilir) `tags` özelliğidir; İngilizce yazılmış blokta `etiketler` sütununun adıdır.
 * @param {string} name @param {boolean} [english] blok İngilizce mi (specLang)
 * @returns {{id: 'file' | 'folder' | 'path' | 'tags' | 'ctime' | 'mtime' | 'links' | 'backlinks' | 'prop', key: string, label: string}}
 */
export function resolveColumn(name, english = false) {
  const label = String(name).trim().replace(/\s+/g, ' ');
  return { id: BUILTINS[ascii(label)] ?? (english && ascii(label) === 'tags' ? 'tags' : 'prop'), key: label, label };
}

/** `# yorum`u atar. `#etiket` (ardında boşluk yok) ve tırnak içindeki `#` yorum sayılmaz. */
function stripComment(line) {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if ((c === '"' || c === "'") && !/[\p{L}\p{N}]/u.test(line[i - 1] ?? '')) quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1])) && (i + 1 >= line.length || /\s/.test(line[i + 1]))) return line.slice(0, i);
  }
  return line;
}

/** Virgülle ayrılmış liste; virgül içeren öğeler tırnak içinde yazılır. */
export function splitList(text) {
  const out = [];
  for (const m of String(text).matchAll(/\s*(?:"((?:[^"\\]|\\.)*)"|([^,]*))\s*(?:,|$)/g)) {
    const item = m[1] != null ? m[1].replace(/\\(.)/g, '$1') : m[2].trim();
    if (item) out.push(item);
  }
  return out;
}
export const joinList = (items) => items.map((s) => (/[",#]|^\s|\s$/.test(s) ? '"' + s.replace(/[\\"]/g, '\\$&') + '"' : s)).join(', ');

/**
 * ```tablo bloğunun içeriğini ayrıştırır. Hata fırlatmaz; sorunlar `errors`da arayüz dilinde iletiler olarak döner.
 * @param {string} source
 */
export function parseSpec(source) {
  const english = specLang(source, 'tr') === 'en';
  const column = (name) => resolveColumn(name, english);
  const spec = { source: '', columns: defaultColumns(), sort: [], group: null, filter: null, filterText: '', view: 'tablo', limit: 0, groups: [], date: null, end: null, zoom: 'hafta', cover: null, summary: [] };
  const errors = [];
  let summaryLine = '';
  String(source ?? '')
    .split(/\r?\n/)
    .forEach((rawLine, i) => {
      const line = stripComment(rawLine).trim();
      if (!line) return;
      const m = SPEC_LINE_RE.exec(line);
      const where = L`${i + 1}. satır`;
      if (!m) return void errors.push(L`${where}: “${line}” anlaşılamadı; “anahtar: değer” biçiminde yazın.`);
      const key = KEY_ALIASES[ascii(m[1])];
      const value = m[2].trim();
      if (!key) return void errors.push(L`${where}: bilinmeyen anahtar “${m[1].trim()}”.`);
      if (key === 'source') spec.source = value;
      else if (key === 'columns') {
        const cols = value.split(',').map((c) => c.trim()).filter(Boolean);
        if (cols.length) spec.columns = cols.map(column);
      } else if (key === 'sort') {
        spec.sort = [];
        for (const part of value.split(',').map((p) => p.trim()).filter(Boolean)) {
          const words = part.split(/\s+/);
          const dir = ascii(words.at(-1));
          const hasDir = words.length > 1 && (DESC.has(dir) || ASC.has(dir));
          spec.sort.push({ col: column((hasDir ? words.slice(0, -1) : words).join(' ')), desc: hasDir && DESC.has(dir) });
        }
      } else if (key === 'group') spec.group = value ? column(value) : null;
      else if (key === 'filter') {
        spec.filterText = value;
        try {
          spec.filter = value ? parseFilter(value, english) : null;
        } catch (err) {
          spec.filter = null;
          errors.push(L`${where} (filtre): ${err.message}`);
        }
      } else if (key === 'view') {
        const view = VIEWS[ascii(value)];
        if (view) spec.view = view;
        else errors.push(L`${where}: görünüm “${value}” olamaz; tablo, liste, kart, pano, takvim ya da zaman yazın.`);
      } else if (key === 'limit') {
        if (/^\d+$/.test(value) && Number(value) > 0) spec.limit = Number(value);
        else errors.push(L`${where}: limit pozitif bir tam sayı olmalı (“${value}” değil).`);
      } else if (key === 'groups') spec.groups = splitList(value);
      else if (key === 'date' || key === 'end' || key === 'cover') spec[key] = value ? column(value) : null;
      else if (key === 'zoom') {
        const zoom = ZOOMS[ascii(value)];
        if (zoom) spec.zoom = zoom;
        else errors.push(L`${where}: ölçek “${value}” olamaz; gün, hafta ya da ay yazın.`);
      } else if (key === 'summary') {
        summaryLine = where;
        spec.summary = [];
        for (const part of value.split(',').map((p) => p.trim()).filter(Boolean)) {
          const words = part.split(/\s+/);
          // İşlev son sözcük ya da ("en az", "en çok") son iki sözcüktür.
          const n = words.length > 2 && SUMMARIES[ascii(words.slice(-2).join(' '))] ? 2 : 1;
          const fn = words.length > n ? SUMMARIES[ascii(words.slice(-n).join(' '))] : undefined;
          if (fn) spec.summary.push({ col: column(words.slice(0, -n).join(' ')), fn });
          else errors.push(L`${where} (özet): “${part}” anlaşılamadı; “sütun işlev” yazın (sayı, toplam, ortalama, en az, en çok).`);
        }
      }
    });
  for (const s of spec.summary) {
    const col = spec.columns.find((c) => c.id === s.col.id && fold(c.key) === fold(s.col.key)) ?? spec.columns.find((c) => c.id !== 'prop' && c.id === s.col.id);
    if (col) s.col = col;
    else errors.push(L`${summaryLine} (özet): “${s.col.label}” sütunlarda yok.`);
  }
  return { spec, errors };
}

// ---------- Filtre ifadeleri ----------

const WORD_OPS = {
  ve: 'and', and: 'and',
  veya: 'or', or: 'or',
  degil: 'not', not: 'not',
  icerir: 'contains', contains: 'contains',
  icermez: 'lacks',
  baslar: 'starts', startswith: 'starts',
  biter: 'ends', endswith: 'ends',
  var: 'exists', exists: 'exists',
  yok: 'missing', bos: 'missing', empty: 'missing',
};
/**
 * Yalnız işleç beklenen yerde (bir sütun adından sonra) işleç sayılan sözcükler; başka yerde sütun adı ya da metin olabilir.
 */
const LATE_OPS = { lacks: 'lacks', starts: 'starts', ends: 'ends', missing: 'missing' };
const WORD_VALUES = { dogru: true, true: true, evet: true, yanlis: false, false: false, hayir: false };
const DAYS = { bugun: 0, today: 0, dun: -1, yesterday: -1, yarin: 1, tomorrow: 1 };
const SYMBOLS = ['>=', '<=', '!=', '==', '&&', '||', '≥', '≤', '≠', '=', '<', '>', '!', '(', ')'];
const SYMBOL_OPS = { '==': '=', '≥': '>=', '≤': '<=', '≠': '!=', '&&': 'and', '||': 'or', '!': 'not' };
const COMPARE = new Set(['=', '!=', '<', '<=', '>', '>=', 'contains', 'lacks', 'starts', 'ends']);

function tokenize(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const space = /^\s+/.exec(rest);
    if (space) {
      i += space[0].length;
      continue;
    }
    const c = rest[0];
    if (c === '"' || c === "'" || c === '“') {
      const close = c === '“' ? '”' : c;
      let value = '';
      let j = 1;
      for (; j < rest.length && rest[j] !== close; j++) {
        if (rest[j] === '\\' && j + 1 < rest.length) j++;
        value += rest[j];
      }
      if (j >= rest.length) throw new Error(L`kapanmamış tırnak: ${rest.slice(0, 20)}`);
      out.push({ t: 'lit', value, text: rest.slice(0, j + 1) });
      i += j + 1;
      continue;
    }
    if (c === '[') {
      const end = rest.indexOf(']');
      if (end < 0) throw new Error(L('kapanmamış “[”'));
      out.push({ t: 'col', name: rest.slice(1, end).trim(), text: rest.slice(0, end + 1) });
      i += end + 1;
      continue;
    }
    const date = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?(?![\p{L}\p{N}_])/u.exec(rest);
    if (date) {
      if (!parseDate(date[0])) throw new Error(L`geçersiz tarih: ${date[0]}`);
      out.push({ t: 'lit', value: date[0], text: date[0] });
      i += date[0].length;
      continue;
    }
    const num = /^-?\d+(?:[.,]\d+)?(?![\p{L}\p{N}_])/u.exec(rest);
    if (num) {
      out.push({ t: 'lit', value: Number(num[0].replace(',', '.')), text: num[0] });
      i += num[0].length;
      continue;
    }
    const sym = SYMBOLS.find((s) => rest.startsWith(s));
    if (sym) {
      out.push({ t: 'op', op: SYMBOL_OPS[sym] ?? sym, text: sym });
      i += sym.length;
      continue;
    }
    const word = /^[\p{L}\p{N}_][\p{L}\p{N}_.\/-]*/u.exec(rest);
    if (!word) throw new Error(L`beklenmeyen karakter: “${c}”`);
    const key = ascii(word[0]);
    if (key in WORD_OPS) out.push({ t: 'op', op: WORD_OPS[key], text: word[0] });
    else if (key in WORD_VALUES) out.push({ t: 'lit', value: WORD_VALUES[key], text: word[0] });
    else if (key in DAYS) out.push({ t: 'day', offset: DAYS[key], text: word[0] });
    else out.push({ t: 'word', name: word[0], text: word[0] });
    i += word[0].length;
  }
  return out;
}

/**
 * Filtre ifadesini ayrıştırır. Hatalı ifadede arayüz dilinde iletili Error fırlatır.
 *   durum != "bitti" ve (öncelik >= 2 veya acil) · etiketler içerir proje · bitiş < bugün · bitiş yok · değil arşiv
 * Soldaki sözcük sütun/özellik adıdır; sağdaki tırnaksız sözcük metin sayılır (özellik için `[ad]`).
 * İngilizcesi: status != "done" and (priority >= 2 or urgent) · tags contains project · end < today · end missing · not archived
 * @param {string} text @param {boolean} [english] bkz. resolveColumn
 */
export function parseFilter(text, english = false) {
  const tokens = tokenize(String(text));
  let at = 0;
  const peek = () => tokens[at];
  const isOp = (op) => peek()?.t === 'op' && peek().op === op;
  const operand = (side) => {
    const tok = tokens[at++];
    if (!tok) throw new Error(L('ifade yarım kalmış'));
    if (tok.t === 'lit') return { lit: tok.value };
    if (tok.t === 'day') return { day: tok.offset };
    if (tok.t === 'col') return { col: resolveColumn(tok.name, english) };
    if (tok.t === 'word') return side === 'left' ? { col: resolveColumn(tok.name, english) } : { lit: tok.name };
    throw new Error(L`“${tok.text}” burada beklenmiyordu`);
  };
  const primary = () => {
    if (isOp('(')) {
      at++;
      const inner = or();
      if (!isOp(')')) throw new Error(L('“)” eksik'));
      at++;
      return inner;
    }
    const left = operand('left');
    let tok = peek();
    if (tok?.t === 'word' && Object.hasOwn(LATE_OPS, ascii(tok.name))) {
      tok = tokens[at] = { t: 'op', op: LATE_OPS[ascii(tok.name)], text: tok.text };
      // "starts with x", "ends with x"
      if (/^(starts|ends)$/.test(tok.op) && tokens[at + 1]?.name === 'with' && tokens[at + 2] && tokens[at + 2].t !== 'op') tokens.splice(at + 1, 1);
    }
    if (tok?.t === 'op' && COMPARE.has(tok.op)) {
      at++;
      return { type: 'cmp', op: tok.op, left, right: operand('right') };
    }
    if (tok?.t === 'op' && (tok.op === 'exists' || tok.op === 'missing')) {
      at++;
      return { type: 'exists', operand: left, neg: tok.op === 'missing' };
    }
    return { type: 'truthy', operand: left };
  };
  const not = () => {
    if (isOp('not')) {
      at++;
      return { type: 'not', arg: not() };
    }
    return primary();
  };
  const and = () => {
    let node = not();
    while (isOp('and')) {
      at++;
      node = { type: 'and', left: node, right: not() };
    }
    return node;
  };
  function or() {
    let node = and();
    while (isOp('or')) {
      at++;
      node = { type: 'or', left: node, right: and() };
    }
    return node;
  }
  if (!tokens.length) throw new Error(L('ifade boş'));
  const tree = or();
  if (at < tokens.length) {
    throw new Error(L`“${tokens[at].text}” burada beklenmiyordu (birden çok sözcüklü metinleri tırnak içine alın, koşulları “ve” / “veya” ile bağlayın)`);
  }
  return tree;
}

// ---------- Değerler ----------

const TIME_COLUMNS = new Set(['ctime', 'mtime']);

/** Özelliğin nottaki gerçek anahtarı (büyük/küçük harf duyarsız); yoksa null. */
export function propKey(row, name) {
  const props = row.props ?? {};
  if (Object.hasOwn(props, name)) return name;
  const want = fold(name);
  return Object.keys(props).find((k) => fold(k) === want) ?? null;
}

/**
 * Satırın bir sütundaki değeri.
 * @param {{path: string, name: string, props?: Record<string, any>, tags?: string[], mtime?: number | null, ctime?: number | null, links?: number, backlinks?: number}} row
 */
export function cellValue(row, col) {
  switch (col.id) {
    case 'file':
      return row.name;
    case 'folder':
      return dirname(row.path);
    case 'path':
      return row.path;
    case 'tags':
      return row.tags ?? [];
    case 'ctime':
    case 'mtime':
    case 'links':
    case 'backlinks':
      return row[col.id] ?? null;
    default: {
      const key = propKey(row, col.key);
      return key == null ? null : row.props[key];
    }
  }
}

const isEmpty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);

/** @returns {'empty' | 'checkbox' | 'number' | 'date' | 'list' | 'text'} */
export function valueType(v) {
  if (isEmpty(v)) return Array.isArray(v) ? 'list' : 'empty';
  if (Array.isArray(v)) return 'list';
  if (typeof v === 'boolean') return 'checkbox';
  if (typeof v === 'number') return 'number';
  return parseDate(v) ? 'date' : 'text';
}

/**
 * Sütunun türü: yerleşikler sabittir; özelliklerde satırlardaki dolu değerlerden çıkarılır.
 * @returns {'file' | 'text' | 'list' | 'datetime' | 'number' | 'checkbox' | 'date'}
 */
export function columnType(rows, col) {
  if (col.id === 'file') return 'file';
  if (col.id === 'tags') return 'list';
  if (TIME_COLUMNS.has(col.id)) return 'datetime';
  if (col.id === 'links' || col.id === 'backlinks') return 'number';
  if (col.id !== 'prop') return 'text';
  const seen = new Set();
  for (const row of rows) seen.add(valueType(cellValue(row, col)));
  seen.delete('empty');
  if (seen.has('list')) return 'list';
  if (seen.size === 1) return [...seen][0];
  return 'text';
}

// i18n-ignore
const YES_NO = { tr: ['hayır', 'evet'], en: ['no', 'yes'] };
/** Onay kutusu değerinin sözcüğü; panoda sütun sırası yazılırken bloğun dili verilir. */
export const boolText = (value, to = lang()) => YES_NO[to][value ? 1 : 0];
/** Yazılan sözcüğün iki dildeki karşılığı; onay kutusu değeri değilse null. */
export const parseBool = (text) => (/^(evet|true|do[gğ]ru|yes)$/i.test(text) ? true : /^(hay[ıi]r|false|yanl[ıi][sş]|no)$/i.test(text) ? false : null);

/** Değerin gösterilen/aranan düz metni. */
export function displayText(value, type) {
  if (isEmpty(value)) return '';
  if (Array.isArray(value)) return value.map((v) => displayText(v)).join(', ');
  if (typeof value === 'boolean') return boolText(value);
  if (type === 'datetime' && typeof value === 'number') return formatDate(value, true);
  if (typeof value === 'number') return String(value);
  return parseDate(value) ? formatDate(value) : String(value);
}

function comparable(v, isTime, now) {
  if (v && typeof v === 'object' && 'day' in v) return { k: 'date', t: dayStart(now) + v.day * 86400000 + 43200000, day: true };
  if (isEmpty(v)) return null;
  if (typeof v === 'number') return isTime ? { k: 'date', t: v, day: false } : { k: 'num', n: v, s: String(v) };
  if (typeof v === 'boolean') return { k: 'bool', n: v ? 1 : 0, s: v ? 'true' : 'false' };
  if (Array.isArray(v)) return { k: 'str', s: v.join(', ') };
  const s = String(v).trim();
  const d = parseDate(s);
  if (d) return { k: 'date', t: d.time, day: !d.hasTime, s };
  return { k: 'str', s };
}

const asNumber = (c) => (c.k === 'num' ? c.n : c.k === 'str' && NUMBER_RE.test(c.s.replace(',', '.')) ? Number(c.s.replace(',', '.')) : null);

function compareComparable(a, b) {
  if (a.k === 'date' && b.k === 'date') return a.day || b.day ? dayStart(a.t) - dayStart(b.t) : a.t - b.t;
  if (a.k === 'bool' && b.k === 'bool') return a.n - b.n;
  const x = asNumber(a);
  const y = asNumber(b);
  if (x != null && y != null) return x - y;
  const text = (c) => (c.k === 'date' ? (c.s ?? new Date(c.t).toISOString()) : c.s);
  return collator.compare(text(a), text(b));
}

/** Sıralama karşılaştırması; boş değerler her zaman sona gider (bkz. sortRows). */
export function compareValues(a, b, isTime = false) {
  const x = comparable(a, isTime, 0);
  const y = comparable(b, isTime, 0);
  if (!x || !y) return x ? -1 : y ? 1 : 0;
  return compareComparable(x, y);
}

/**
 * Filtre ağacını bir satır için değerlendirir.
 * @param {ReturnType<typeof parseFilter> | null} tree
 * @param {{now?: number}} [ctx] now: `bugün` için (testlerde sabitlenir)
 */
export function evalFilter(tree, row, ctx = {}) {
  if (!tree) return true;
  const now = ctx.now ?? Date.now();
  const read = (o) => ('col' in o ? { v: cellValue(row, o.col), time: TIME_COLUMNS.has(o.col.id) } : 'day' in o ? { v: o, time: false } : { v: o.lit, time: false });
  const walk = (n) => {
    switch (n.type) {
      case 'and':
        return walk(n.left) && walk(n.right);
      case 'or':
        return walk(n.left) || walk(n.right);
      case 'not':
        return !walk(n.arg);
      case 'truthy': {
        const { v } = read(n.operand);
        return !isEmpty(v) && v !== false && v !== 0;
      }
      case 'exists':
        return isEmpty(read(n.operand).v) === n.neg;
      default: {
        const l = read(n.left);
        const r = read(n.right);
        const right = comparable(r.v, r.time, now);
        const items = Array.isArray(l.v) ? l.v : [l.v];
        const test = (item) => {
          const left = comparable(item, l.time, now);
          if (n.op === '=' || n.op === '!=') {
            if (!left || !right) return !left && !right;
            if (left.k === 'str' && right.k === 'str') return fold(left.s.replace(/^#/, '')) === fold(right.s.replace(/^#/, ''));
            if (left.k === 'bool' || right.k === 'bool') return left.k === right.k && left.n === right.n;
            return compareComparable(left, right) === 0;
          }
          if (!left || !right) return false;
          const c = () => compareComparable(left, right);
          const ls = fold(displayRaw(left));
          const rs = fold(displayRaw(right));
          switch (n.op) {
            case '<':
              return c() < 0;
            case '<=':
              return c() <= 0;
            case '>':
              return c() > 0;
            case '>=':
              return c() >= 0;
            case 'starts':
              return ls.startsWith(rs);
            case 'ends':
              return ls.endsWith(rs);
            default: // contains / lacks: listede öğe eşitliği, metinde alt dizi
              return Array.isArray(l.v) ? ls.replace(/^#/, '') === rs.replace(/^#/, '') : ls.includes(rs);
          }
        };
        if (n.op === '!=' || n.op === 'lacks') {
          const positive = n.op === '!=' ? '=' : 'contains';
          return !evalFilter({ ...n, op: positive }, row, ctx);
        }
        // Boş liste tek bir boş değer gibi ele alınır (`etiketler = ""`).
        return (items.length ? items : [null]).some(test);
      }
    }
  };
  return !!walk(tree);
}

const displayRaw = (c) => c.s ?? String(c.t);

// ---------- Sıralama, gruplama, boru hattı ----------

/**
 * @template {{path: string, name: string}} R
 * @param {R[]} rows
 * @param {{col: ReturnType<typeof resolveColumn>, desc?: boolean}[]} sorts
 * @returns {R[]} yeni dizi; eşitlikte ada, sonra yola göre (kararlı)
 */
export function sortRows(rows, sorts) {
  const keyed = rows.map((row) => ({ row, keys: sorts.map((s) => cellValue(row, s.col)) }));
  keyed.sort((a, b) => {
    for (let i = 0; i < sorts.length; i++) {
      const x = isEmpty(a.keys[i]);
      const y = isEmpty(b.keys[i]);
      if (x || y) {
        if (x !== y) return x ? 1 : -1; // Boşlar yön ne olursa olsun sonda.
        continue;
      }
      const c = compareValues(a.keys[i], b.keys[i], TIME_COLUMNS.has(sorts[i].col.id));
      if (c) return sorts[i].desc ? -c : c;
    }
    return collator.compare(a.row.name, b.row.name) || collator.compare(a.row.path, b.row.path);
  });
  return keyed.map((k) => k.row);
}

/**
 * Satırları sütun değerine göre gruplar. Liste değerli sütunlarda satır her öğenin grubunda yer alır;
 * değeri boş olanlar sondaki `key: null` grubunda toplanır. Grup içi sıra korunur.
 * @returns {{key: any, label: string, rows: any[]}[]}
 */
export function groupRows(rows, col) {
  const isTime = TIME_COLUMNS.has(col.id);
  const groups = new Map();
  for (const row of rows) {
    const value = cellValue(row, col);
    const keys = Array.isArray(value) ? value : [value];
    for (let key of keys.length ? keys : [null]) {
      if (isEmpty(key)) key = null;
      // Zaman sütunları güne göre gruplanır.
      const label = key == null ? '' : isTime ? formatDate(key, false) : displayText(key);
      const id = key == null ? '\0' : typeof key + ':' + fold(label);
      let group = groups.get(id);
      if (!group) groups.set(id, (group = { key: isTime && key != null ? dayStart(key) : key, label, rows: [] }));
      if (!group.rows.includes(row)) group.rows.push(row);
    }
  }
  return [...groups.values()].sort((a, b) => (a.key == null || b.key == null ? (a.key == null ? 1 : 0) - (b.key == null ? 1 : 0) : compareValues(a.key, b.key, isTime)));
}

/** `gruplar:` satırında yazılı ad bu grubun mu? Hangi arayüz dilinde yazıldığı fark etmez (evet / yes, 31.01.2026). */
export function namesGroup(name, g) {
  const n = fold(name);
  if (n === fold(g.label) || n === fold(String(g.key))) return true;
  if (typeof g.key === 'boolean') return parseBool(name) === g.key;
  return lang() !== 'tr' && (typeof g.key === 'number' ? g.key > 1e10 : !!parseDate(g.key)) && n === formatDate(g.key, typeof g.key === 'number' ? false : undefined, 'tr');
}

/** `gruplar:` satırındaki sırayı uygular: yazılanlar önce ve yazıldığı sırada, kalanlar kendi sırasında, değeri olmayanlar sonda. */
export function orderGroups(groups, names) {
  if (!names.length) return groups;
  const at = (g) => {
    if (g.key == null) return names.length + 1;
    const i = names.findIndex((n) => namesGroup(n, g));
    return i < 0 ? names.length : i;
  };
  return groups.map((g) => ({ g, i: at(g) })).sort((a, b) => a.i - b.i).map((x) => x.g);
}

/**
 * Sütunun özeti (tablonun alt satırı). Boş değerler sayılmaz; en az / en çok tarihlerde de çalışır.
 * @param {'count' | 'sum' | 'avg' | 'min' | 'max'} fn
 * @returns {number | string | null} null: hesaplanacak değer yok
 */
export function summarize(rows, col, fn) {
  const isTime = TIME_COLUMNS.has(col.id);
  const values = rows.map((r) => cellValue(r, col)).filter((v) => !isEmpty(v));
  if (fn === 'count') return values.length;
  const items = values.flat().map((v) => ({ v, c: comparable(v, isTime, 0) })).filter((x) => x.c);
  if (fn === 'min' || fn === 'max') {
    // Karışık sütunda (ör. sayı ve “belirsiz”) yalnız sayı ve tarihler karşılaştırılır.
    const usable = items.filter((x) => x.c.k === 'date' || asNumber(x.c) != null);
    const best = usable.reduce((a, b) => (!a || compareComparable(b.c, a.c) * (fn === 'min' ? 1 : -1) < 0 ? b : a), null);
    return best ? (best.c.k === 'date' ? best.v : asNumber(best.c)) : null;
  }
  const nums = items.map((x) => asNumber(x.c)).filter((n) => n != null);
  if (!nums.length) return null;
  const sum = nums.reduce((a, b) => a + b, 0);
  return fn === 'avg' ? sum / nums.length : sum;
}

/** Hızlı filtre kutusu: boşlukla ayrılmış her sözcük, satırın görünen sütunlarından birinde geçmelidir. */
export function quickFilter(rows, text, columns) {
  const terms = fold(String(text ?? '')).split(/\s+/).filter(Boolean);
  if (!terms.length) return rows;
  return rows.filter((row) => {
    const hay = fold([row.name, ...columns.map((c) => displayText(cellValue(row, c), TIME_COLUMNS.has(c.id) ? 'datetime' : undefined))].join('\n'));
    return terms.every((t) => hay.includes(t));
  });
}

/**
 * Tanımı satırlara uygular: filtre → hızlı filtre → sıralama → limit → gruplama.
 * @param {ReturnType<typeof parseSpec>['spec']} spec
 * @param {any[]} rows
 * @param {{sort?: {col: ReturnType<typeof resolveColumn>, desc?: boolean}[] | null, quick?: string, now?: number}} [opts]
 *   sort: başlığa tıklanarak seçilen geçici sıralama (tanımdakinin önüne geçer)
 * @returns {{groups: {key: any, label: string, rows: any[]}[], total: number, matched: number, shown: number}}
 *   total: filtreden geçen, matched: hızlı filtreden de geçen, shown: limitten sonra kalan satır sayısı
 */
export function runTable(spec, rows, opts = {}) {
  const filtered = spec.filter ? rows.filter((r) => evalFilter(spec.filter, r, { now: opts.now })) : rows;
  const matched = quickFilter(filtered, opts.quick, spec.columns);
  const sorts = [...(opts.sort ?? []), ...spec.sort];
  const sorted = sortRows(matched, sorts);
  const shown = spec.limit ? sorted.slice(0, spec.limit) : sorted;
  const groups = spec.group ? orderGroups(groupRows(shown, spec.group), spec.groups) : [{ key: null, label: '', rows: shown }];
  return { groups, total: filtered.length, matched: matched.length, shown: shown.length };
}

/** Komut paletinin eklediği başlangıç bloğu; arayüz dilinde: tableStarter(). */
// i18n-ignore
export const STARTER = ['```tablo', 'kaynak: ', 'sütunlar: dosya, etiketler, değişiklik', 'sırala: değişiklik azalan', 'görünüm: tablo', 'limit: 50', '```'].join('\n');
const STARTER_EN = ['```table-view', 'source: ', 'columns: file, tags, modified', 'sort: modified descending', 'view: table', 'limit: 50', '```'].join('\n');
export const tableStarter = () => (lang() === 'en' ? STARTER_EN : STARTER);
