// Özellikler (frontmatter) için yan etkisiz küçük bir YAML alt kümesi okuyucu/yazıcısı.
// Tanınmayan yapılar (iç içe eşlemler, çok satırlı metinler, yorumlar) olduğu gibi korunur.

/** @typedef {'text' | 'list' | 'number' | 'checkbox' | 'date' | 'datetime' | 'raw'} PropType */
/**
 * @typedef {object} PropEntry
 * @property {string | null} key   üst düzey anahtar; yorum/boş satır gibi anahtarsız satırlarda null
 * @property {PropType} type       'raw': düzenlenemeyen, olduğu gibi korunan YAML
 * @property {any} value           text/date/datetime: string, list: string[], number: number | null, checkbox: boolean
 * @property {string | null} raw   kaynak satırlar; null ise yazarken yeniden üretilir
 * @property {boolean} [flow]      liste `[a, b]` biçiminde yazılmıştı
 * @property {string} [indent]     blok listede `-` öncesi girinti
 */

export const PROP_TYPES = ['text', 'list', 'number', 'checkbox', 'date', 'datetime'];

/** Değeri ne olursa olsun liste sayılan anahtarlar. */
const LIST_KEYS = new Set(['tags', 'tag', 'aliases', 'alias', 'cssclasses']);
const TAG_KEYS = new Set(['tags', 'tag']);
export const isListKey = (key) => LIST_KEYS.has(String(key).toLowerCase());
export const isTagKey = (key) => TAG_KEYS.has(String(key).toLowerCase());

const KEY_RE = /^([^\s\-#'"\[\]{}&*!|>%@`?:][^:#]*?)[ \t]*:(?:[ \t]+(.*?))?[ \t]*$/;
const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)$/;
const BOOL_RE = /^(?:true|false)$/i;
const NULL_RE = /^(?:null|~)$/i;

/**
 * Metnin başındaki `---` bloğunun yerini bulur (shared/links.js splitFrontmatter ile aynı kural).
 * @param {string} text
 * @returns {{yaml: string, from: number, to: number, end: number} | null}
 *   from..to: YAML satırlarının (sondaki satır sonu dahil) aralığı, end: gövdenin başladığı konum
 */
export function frontmatterBlock(text) {
  if (!text.startsWith('---')) return null;
  const m = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return null;
  const from = text.indexOf('\n') + 1;
  const yaml = m[1] ?? '';
  const to = m[1] == null ? from : from + yaml.length + (text[from + yaml.length] === '\r' ? 2 : 1);
  return { yaml: yaml.replace(/\r\n/g, '\n'), from, to, end: m[0].length };
}

/** Tırnaklı YAML metnini çözer; çözülemiyorsa (bitmemiş tırnak, bilinmeyen kaçış) undefined. */
function unquote(s) {
  if (s.length < 2 || s[s.length - 1] !== s[0]) return undefined;
  const inner = s.slice(1, -1);
  if (s[0] === "'") return inner.replace(/''/g, '').includes("'") ? undefined : inner.replace(/''/g, "'");
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '"') return undefined;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = inner[++i];
    if (n === 'n') out += '\n';
    else if (n === 't') out += '\t';
    else if (n === '"' || n === '\\' || n === '/') out += n;
    else return undefined;
  }
  return out;
}

/** Tek bir değerin sonundaki tırnağın yerini bulur (kapanmıyorsa -1). */
function quoteEnd(s) {
  const q = s[0];
  for (let i = 1; i < s.length; i++) {
    if (q === '"' && s[i] === '\\') i++;
    else if (s[i] === q) {
      if (q === "'" && s[i + 1] === "'") i++;
      else return i;
    }
  }
  return -1;
}

/** `[a, "b, c", d]` içini öğelere ayırır; iç içe yapı varsa null. */
function splitFlow(inner) {
  const out = [];
  let rest = inner.trim();
  while (rest) {
    let item;
    if (rest[0] === '"' || rest[0] === "'") {
      const end = quoteEnd(rest);
      if (end < 0) return null;
      item = unquote(rest.slice(0, end + 1));
      if (item === undefined) return null;
      rest = rest.slice(end + 1).trim();
      if (rest && rest[0] !== ',') return null;
    } else {
      const comma = rest.indexOf(',');
      item = (comma < 0 ? rest : rest.slice(0, comma)).trim();
      if (/[\[\]{}]/.test(item) || /^[&*!|>]/.test(item) || /:\s/.test(item)) return null;
      rest = comma < 0 ? '' : rest.slice(comma);
    }
    out.push(item);
    if (rest[0] === ',') rest = rest.slice(1).trim();
  }
  return out;
}

/** Düz ya da tırnaklı tek satırlık değer: metin döner, karmaşıksa undefined. */
function scalar(src) {
  if (src[0] === '"' || src[0] === "'") return unquote(src);
  if (/^[\[\]{}&*!|>%@`]/.test(src) || /^[-?](?:\s|$)/.test(src)) return undefined;
  return src;
}

/** Tırnaksız değerin türünü çıkarır. */
function infer(src) {
  if (BOOL_RE.test(src)) return { type: 'checkbox', value: src.toLowerCase() === 'true' };
  if (NULL_RE.test(src)) return { type: 'text', value: '' };
  if (NUMBER_RE.test(src) && !/^[-+]?0\d/.test(src) && Number.isFinite(Number(src))) return { type: 'number', value: Number(src) };
  if (DATE_RE.test(src)) return { type: 'date', value: src };
  const dt = DATETIME_RE.exec(src);
  if (dt) return { type: 'datetime', value: dt[1] + 'T' + dt[2] };
  return { type: 'text', value: src };
}

/** Listeye çevirme: etiketler virgül/boşluktan bölünür ve baştaki `#` atılır; ötekiler istenirse virgülden. */
function toItems(key, text, split = true) {
  if (!text) return [];
  if (isTagKey(key)) return text.split(/[,\s]+/).map((t) => t.replace(/^#/, '')).filter(Boolean);
  return split ? text.split(',').map((t) => t.trim()).filter(Boolean) : [text];
}

/**
 * YAML metnini özellik satırlarına ayırır. Her girdinin `raw` alanı kaynak satırlarını tutar;
 * dokunulmayan girdiler yazarken bire bir geri verilir.
 * @param {string} yaml
 * @returns {PropEntry[]}
 */
export function parseProps(yaml) {
  /** @type {PropEntry[]} */
  const out = [];
  if (!yaml) return out;
  const lines = yaml.split(/\r?\n/);
  for (let i = 0; i < lines.length; ) {
    const m = KEY_RE.exec(lines[i]);
    if (!m) {
      // Anahtarsız satır (yorum, boş satır, tanınmayan yapı): girintili devamıyla birlikte saklanır.
      let j = i + 1;
      if (lines[i].trim() && !lines[i].startsWith('#')) while (j < lines.length && /^\s+\S/.test(lines[j])) j++;
      out.push({ key: null, type: 'raw', value: lines.slice(i, j).join('\n'), raw: lines.slice(i, j).join('\n') });
      i = j;
      continue;
    }
    const key = m[1];
    const src = m[2] ?? '';
    // Devam satırları: girintili satırlar; değer boşsa aynı hizadaki `- öğe` satırları da.
    let j = i + 1;
    for (let k = j; k < lines.length; k++) {
      if (/^\s+\S/.test(lines[k]) || (!src && /^-(?:\s|$)/.test(lines[k]))) j = k + 1;
      else if (lines[k].trim()) break;
    }
    const rest = lines.slice(i + 1, j);
    const raw = lines.slice(i, j).join('\n');
    /** @type {PropEntry} */
    let entry = { key, type: 'raw', value: (src + (rest.length ? '\n' + rest.join('\n') : '')).trim(), raw };
    if (!rest.length) {
      if (!src) entry = { key, type: 'text', value: '', raw };
      else if (src[0] === '[') {
        const items = src.endsWith(']') ? splitFlow(src.slice(1, -1)) : null;
        // Boş `[]` listeye öğe eklenince blok biçiminde yazılır.
        if (items) entry = { key, type: 'list', value: items, raw, flow: items.length > 0 };
      } else {
        const text = scalar(src);
        if (text !== undefined) entry = { key, raw, ...(/^["']/.test(src) ? { type: 'text', value: text } : infer(text)) };
      }
    } else if (!src) {
      const items = [];
      let indent = null;
      for (const line of rest) {
        if (!line.trim()) continue;
        const it = /^(\s*)-(?:\s+(.*?))?\s*$/.exec(line);
        const text = it && (it[2] == null ? '' : scalar(it[2]));
        // `- a: b` bir eşlemdir; `- "a: b"` ise metin.
        if (text == null || (it[2] && !/^["']/.test(it[2]) && /:(?:\s|$)/.test(text)) || (indent != null && it[1] !== indent)) {
          indent = null;
          items.length = 0;
          break;
        }
        indent = it[1];
        items.push(text);
      }
      if (indent != null) entry = { key, type: 'list', value: items, raw, indent };
    }
    // tags/aliases her zaman listedir.
    if (isListKey(key) && entry.type !== 'list' && entry.type !== 'raw') {
      const text = entry.type === 'text' ? entry.value : src;
      entry = { key, type: 'list', value: toItems(key, text, false), raw };
    } else if (isTagKey(key) && entry.type === 'list') {
      entry.value = entry.value.map((t) => t.replace(/^#/, ''));
    }
    out.push(entry);
    i = j;
  }
  return out;
}

/** Tırnaksız yazılınca başka anlama gelecek metinleri çift tırnağa alır. */
function quoteIfNeeded(text, inFlow = false) {
  const plain =
    text !== '' &&
    text === text.trim() &&
    !/[\n\r\t]/.test(text) &&
    !/^[\[\]{}&*!|>%@`'"#,]/.test(text) &&
    !/^[-?:](?:\s|$)/.test(text) &&
    !/:(?:\s|$)|\s#/.test(text) &&
    !(inFlow && /[,\[\]{}]/.test(text)) &&
    !BOOL_RE.test(text) &&
    !NULL_RE.test(text) &&
    !/^(?:yes|no|on|off|y|n)$/i.test(text) &&
    !NUMBER_RE.test(text) &&
    !/^[-+]?(?:0x[\da-f]+|0o[0-7]+|\.inf|\.nan)$/i.test(text) &&
    !/^\d{4}-\d{2}-\d{2}(?:$|[T ]\d)/.test(text);
  if (plain) return text;
  return '"' + text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '').replace(/\t/g, '\\t') + '"';
}

/** Tek bir girdiyi YAML satır(lar)ına çevirir. */
export function formatProp(entry) {
  if (entry.raw != null) return entry.raw;
  const key = entry.key ?? '';
  const v = entry.value;
  switch (entry.type) {
    case 'list': {
      const items = (Array.isArray(v) ? v : []).map(String);
      if (!items.length) return `${key}: []`;
      if (entry.flow) return `${key}: [${items.map((x) => quoteIfNeeded(x, true)).join(', ')}]`;
      const indent = entry.indent ?? '  ';
      return [`${key}:`, ...items.map((x) => `${indent}- ${quoteIfNeeded(x)}`)].join('\n');
    }
    case 'number':
      return v == null || v === '' || !Number.isFinite(Number(v)) ? `${key}:` : `${key}: ${Number(v)}`;
    case 'checkbox':
      return `${key}: ${v ? 'true' : 'false'}`;
    case 'date':
      return DATE_RE.test(v ?? '') ? `${key}: ${v}` : `${key}:`;
    case 'datetime': {
      const m = DATETIME_RE.exec(v ?? '');
      return m ? `${key}: ${m[1]}T${m[2].length === 5 ? m[2] + ':00' : m[2]}` : `${key}:`;
    }
    case 'raw':
      return `${key}: ${v ?? ''}`;
    default:
      return v == null || v === '' ? `${key}:` : `${key}: ${quoteIfNeeded(String(v))}`;
  }
}

/**
 * Girdileri yeniden YAML'a çevirir; `raw` alanı duran girdiler olduğu gibi yazılır.
 * @param {PropEntry[]} entries
 */
export function serializeProps(entries) {
  return entries.map(formatProp).join('\n');
}

/** Anahtar olarak yazılabilecek hale getirir (geçersizse boş döner). */
export function cleanKey(key) {
  const k = String(key).replace(/[:#\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
  return KEY_RE.test(k + ':') ? k : '';
}

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Türü boş değeriyle birlikte verir. */
export function emptyValue(type) {
  return type === 'list' ? [] : type === 'checkbox' ? false : type === 'number' ? null : '';
}

/**
 * Değeri başka bir türe çevirir; çevrilemeyen değer o türün boş değeri olur.
 * @param {PropEntry} entry
 * @param {PropType} type
 * @param {Date} [now]
 * @returns {PropEntry} yazarken yeniden üretilecek (raw: null) yeni girdi
 */
export function convertProp(entry, type, now = new Date()) {
  const key = entry.key;
  const v = entry.value;
  const text = Array.isArray(v) ? v.join(', ') : v == null || entry.type === 'raw' ? '' : String(v);
  /** @type {PropEntry} */
  const next = { key, type, value: emptyValue(type), raw: null };
  switch (type) {
    case 'list':
      next.value = Array.isArray(v) ? v.slice() : toItems(key ?? '', text);
      if (entry.flow) next.flow = true;
      if (entry.indent != null) next.indent = entry.indent;
      break;
    case 'number':
      next.value = NUMBER_RE.test(text.trim()) ? Number(text) : entry.type === 'checkbox' ? Number(!!v) : null;
      break;
    case 'checkbox':
      next.value = entry.type === 'checkbox' ? !!v : /^(?:true|yes|evet|1)$/i.test(text.trim());
      break;
    case 'date':
      next.value = /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : isoDate(now);
      break;
    case 'datetime': {
      const m = DATETIME_RE.exec(text);
      next.value = m ? m[1] + 'T' + m[2] : `${DATE_RE.test(text) ? text : isoDate(now)}T${DATE_RE.test(text) ? '00:00' : pad(now.getHours()) + ':' + pad(now.getMinutes())}`;
      break;
    }
    default:
      next.type = 'text';
      next.value = entry.type === 'datetime' ? text.replace('T', ' ') : text;
  }
  return next;
}

/**
 * Belgedeki frontmatter bloğunu verilen YAML ile değiştirecek en küçük düzenlemeyi hesaplar.
 * Blok yoksa belgenin başına eklenir.
 * @param {string} text
 * @param {string} yaml
 * @returns {{from: number, to: number, insert: string}}
 */
export function frontmatterChange(text, yaml) {
  const block = frontmatterBlock(text);
  if (!block) return { from: 0, to: 0, insert: `---\n${yaml ? yaml + '\n' : ''}---\n` };
  const old = text.slice(block.from, block.to);
  const next = yaml ? yaml + '\n' : '';
  let a = 0;
  const max = Math.min(old.length, next.length);
  while (a < max && old.charCodeAt(a) === next.charCodeAt(a)) a++;
  let b = 0;
  while (b < max - a && old.charCodeAt(old.length - 1 - b) === next.charCodeAt(next.length - 1 - b)) b++;
  return { from: block.from + a, to: block.to - b, insert: next.slice(a, next.length - b) };
}
