// Kasa genelindeki görevler: `- [ ] iş 📅 2026-12-24 ⏫ 🔁 every week` satırlarının ayrıştırılması, tekrar kuralları,
// tamamlama, gruplama ve süzme. Yan etkisizdir; ana süreç (indeks), arayüz ve site dışa aktarma ortak kullanır.
// Yazım Obsidian Tasks eklentisinin emoji biçimiyle uyumludur; ⏰ (hatırlatma) Defter'in kendi ekidir.
import { commentRanges } from './extras.js';
import { basename, fold, noteName, splitFrontmatter } from './links.js';
import { parseQuery } from './search.js';

/** Görev satırı: girinti / alıntı işareti, madde işareti, kutu. */
const TASK_RE = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])\](?=\s|$)/;
const LIST_RE = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+)/;
const BLOCK_ID_RE = /\s+\^[A-Za-z0-9-]+\s*$/;
const TAG_RE = /(?:^|[\s(])#(?!\d+(?:\s|$))([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu;

const DATE_KINDS = { '📅': 'due', '📆': 'due', '🗓': 'due', '⏳': 'scheduled', '⌛': 'scheduled', '🛫': 'start', '➕': 'created', '✅': 'done', '❌': 'cancelled' };
const PRIORITY_SIGNS = { '🔺': 5, '⏫': 4, '🔼': 3, '🔽': 1, '⏬': 0 };
/** Önceliksiz görev "orta"nın altında, "düşük"ün üstünde sıralanır (Obsidian Tasks ile aynı). */
export const NO_PRIORITY = 2;
/** Öncelik değeri, işareti ve adı; yüksekten düşüğe. */
export const PRIORITIES = [
  { value: 5, sign: '🔺', label: 'En yüksek' },
  { value: 4, sign: '⏫', label: 'Yüksek' },
  { value: 3, sign: '🔼', label: 'Orta' },
  { value: 1, sign: '🔽', label: 'Düşük' },
  { value: 0, sign: '⏬', label: 'En düşük' },
];

const FIELD_RE =
  /(📅|📆|🗓|⏳|⌛|🛫|➕|✅|❌)\uFE0F?\s*(\d{4}-\d{2}-\d{2})(?!\d)|⏰\uFE0F?\s*(\d{4}-\d{2}-\d{2})(?!\d)(?:[ T](\d{1,2}:\d{2})(?!\d))?|🔁\uFE0F?\s*([\p{L}\p{N}][\p{L}\p{N}.,!'’ ]*)|(🔺|⏫|🔼|🔽|⏬)\uFE0F?/gu;

// ---------- Tarihler ----------
// Bütün hesap "YYYY-AA-GG" metinleri ve gün numaraları üzerinden yapılır; saat dilimi ve yaz saati karışmaz.

const pad = (n, len = 2) => String(n).padStart(len, '0');
const DAY = 86400000;
const toDay = (date) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / DAY;
const fromDay = (day) => {
  const d = new Date(day * DAY);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && fromDay(toDay(s)) === s;
export const addDays = (date, n) => fromDay(toDay(date) + n);
/** 0 = pazar … 6 = cumartesi */
const weekdayOf = (day) => (((day + 4) % 7) + 7) % 7;
/** Yerel saate göre bugün. */
export const todayStr = (d = new Date()) => `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const DAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
/** "24 Ara" (başka yıldaysa ya da `year` verilirse "24 Ara 2027"). */
export function shortDate(date, today = todayStr(), year = false) {
  return `${+date.slice(8, 10)} ${MONTHS[+date.slice(5, 7) - 1]}${year || date.slice(0, 4) !== today.slice(0, 4) ? ' ' + date.slice(0, 4) : ''}`;
}
/** Bugün / Yarın / Dün / "Cum" (önümüzdeki hafta içinde) / kısa tarih. */
export function relativeDate(date, today = todayStr()) {
  const diff = toDay(date) - toDay(today);
  if (diff === 0) return 'Bugün';
  if (diff === 1) return 'Yarın';
  if (diff === -1) return 'Dün';
  return diff > 1 && diff < 7 ? `${DAYS[weekdayOf(toDay(date))]}, ${shortDate(date, today)}` : shortDate(date, today);
}
export const longDate = (date) => `${shortDate(date, date, true)} ${DAYS[weekdayOf(toDay(date))]}`;

// ---------- Tekrar kuralları ----------

const ascii = (s) =>
  fold(String(s)).replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/['’]/g, '').trim();

const EN_DAYS = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
const TR_DAYS = { pazar: 0, pazartesi: 1, sali: 2, carsamba: 3, persembe: 4, cuma: 5, cumartesi: 6 };
const TR_DAY_RE = /^(pazartesi|cumartesi|sali|carsamba|persembe|cuma|pazar)(?:leri|lari|si|i|yi)?$/;
const NUMBERS = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10, other: 2 };
const ORDINALS = { ilk: 1, birinci: 1, ikinci: 2, ucuncu: 3, dorduncu: 4, besinci: 5, son: -1, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, last: -1 };
const TR_UNITS = { gun: 'day', hafta: 'week', ay: 'month', yil: 'year' };

const dayIndex = (word) => EN_DAYS[word] ?? TR_DAYS[TR_DAY_RE.exec(word)?.[1]] ?? null;
function dayList(text) {
  const words = text.split(/[\s,]+/).filter((w) => w && w !== 've' && w !== 'and' && w !== 'gunu' && w !== 'gunleri');
  const days = words.map(dayIndex);
  return days.length && !days.includes(null) ? [...new Set(days)].sort() : null;
}
function count(word) {
  const n = word == null || word === '' ? 1 : (NUMBERS[word] ?? Number(word));
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null;
}
/** Ayın günü: "15", "15th", "15i", "son günü", "2. salısı", "last friday". */
function monthPart(text) {
  const words = text.replace(/^the /, '').split(/\s+/);
  const num = /^(\d{1,2})(?:\.|st|nd|rd|th|i|u|si|su|inci|uncu|nci|ncu)?$/.exec(words[0]);
  const nth = ORDINALS[words[0]] ?? (num ? Number(num[1]) : null);
  if (nth == null) return null;
  const rest = words.slice(1).join(' ');
  if (!rest || /^(gun|gunu|day)$/.test(rest)) return nth === -1 || (nth >= 1 && nth <= 31) ? { monthDay: nth } : null;
  const weekday = dayIndex(rest);
  return weekday != null && nth <= 5 ? { nth, weekday } : null;
}

/**
 * Tekrar kuralını okur. İngilizce (Obsidian Tasks): `every day`, `every 2 weeks`, `every week on Monday, Friday`,
 * `every weekday`, `every month on the 15th / last / 2nd Friday`, `every year`; sonuna `when done`.
 * Türkçe: `her gün`, `2 haftada bir`, `her pazartesi ve perşembe`, `hafta içi`, `her ayın 15'i`,
 * `her ayın son günü`, `her ayın ilk cuması`, `her yıl`; sonuna `bitince`.
 * @param {string} text
 * @returns {{unit: 'day' | 'week' | 'month' | 'year', n: number, days?: number[], monthDay?: number, nth?: number, weekday?: number, whenDone: boolean} | null}
 */
export function parseRecurrence(text) {
  let s = ascii(text).replace(/[!.,]+$/, '').replace(/\s+/g, ' ');
  const tail = / (?:when done|bitince|tamamlaninca|yapilinca)$/.exec(s);
  if (tail) s = s.slice(0, tail.index);
  const rule = (unit, n, extra = {}) => (n == null || !unit ? null : { unit, n, ...extra, whenDone: !!tail });
  const withRest = (unit, n, rest) => {
    if (!rest) return rule(unit, n);
    const extra = unit === 'week' ? dayList(rest) && { days: dayList(rest) } : unit === 'month' ? monthPart(rest) : null;
    return extra ? rule(unit, n, extra) : null;
  };

  const simple = { daily: 'day', gunluk: 'day', weekly: 'week', haftalik: 'week', monthly: 'month', aylik: 'month', yearly: 'year', yillik: 'year' }[s];
  if (simple) return rule(simple, 1);
  if (/^(every weekday|(her )?hafta ici( her gun)?|(her )?is gun(u|leri))$/.test(s)) return rule('week', 1, { days: [1, 2, 3, 4, 5] });
  if (/^(every weekend|(her )?hafta sonu)$/.test(s)) return rule('week', 1, { days: [0, 6] });

  let m = /^every (?:(\d+|other) )?(day|week|month|year)s?(?: on (.+))?$/.exec(s);
  if (m) return withRest(m[2], count(m[1]), m[3]);
  m = /^her ayin (.+)$/.exec(s);
  if (m) return monthPart(m[1]) && rule('month', 1, monthPart(m[1]));
  m = /^her (gun|hafta|ay|yil)(?: (.+))?$/.exec(s);
  if (m) return withRest(TR_UNITS[m[1]], 1, m[2]);
  m = /^(?:her )?(\w+) (gun|hafta|ay|yil)(?:de|da)?(?: bir)?(?: (.+))?$/.exec(s);
  if (m) return withRest(TR_UNITS[m[2]], count(m[1]), m[3]);
  m = /^(?:every|her) (.+)$/.exec(s);
  const days = m ? dayList(m[1]) : /l[ae]ri$/.test(s) ? dayList(s) : null;
  return days && rule('week', 1, { days });
}

/** Ayı kaydırır; hedef ayda o gün yoksa ayın son günü (31 Oca + 1 ay = 28/29 Şub). */
function addMonths(date, n) {
  const index = +date.slice(0, 4) * 12 + +date.slice(5, 7) - 1 + n;
  return monthDate(index, Math.min(+date.slice(8, 10), monthLength(index)));
}
const monthLength = (index) => new Date(Date.UTC(Math.floor(index / 12), (index % 12) + 1, 0)).getUTCDate();
const monthDate = (index, day) => `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1)}-${pad(day)}`;

/** Kuralın `ref` gününden sonraki ilk tarihi. */
export function nextDate(rule, ref) {
  const start = toDay(ref);
  if (rule.unit === 'day') return fromDay(start + rule.n);
  if (rule.unit === 'week') {
    if (!rule.days) return fromDay(start + 7 * rule.n);
    const monday = start - ((weekdayOf(start) + 6) % 7);
    for (let day = start + 1; ; day++) {
      if (Math.floor((day - monday) / 7) % rule.n === 0 && rule.days.includes(weekdayOf(day))) return fromDay(day);
    }
  }
  if (rule.unit === 'year') return addMonths(ref, 12 * rule.n);
  if (rule.monthDay == null && rule.nth == null) return addMonths(ref, rule.n);
  const base = +ref.slice(0, 4) * 12 + +ref.slice(5, 7) - 1;
  // Hedef gün her ayda yoksa (31, 5. cuma) o aylar atlanır.
  for (let index = base; index <= base + 600 * rule.n; index += rule.n) {
    const len = monthLength(index);
    let day;
    if (rule.monthDay != null) day = rule.monthDay === -1 ? len : rule.monthDay;
    else {
      const first = weekdayOf(toDay(monthDate(index, 1)));
      day = 1 + ((rule.weekday - first + 7) % 7) + 7 * ((rule.nth === -1 ? 1 : rule.nth) - 1);
      if (rule.nth === -1) while (day + 7 <= len) day += 7;
    }
    if (day > len) continue;
    const date = monthDate(index, day);
    if (date > ref) return date;
  }
  return addMonths(ref, rule.n);
}

// ---------- Satır ayrıştırma ----------

const validTime = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h < 24 && m < 60 ? `${pad(h)}:${pad(m)}` : null;
};

/** Arkasından düz metin gelse de kuralı bulmak için: geçerli en uzun kelime öbeği (yoksa bütün metin, geçersiz kural). */
function recurrencePart(text) {
  const whole = text.trimEnd();
  for (let end = whole.length; end > 0; end = whole.lastIndexOf(' ', end - 1)) {
    const part = whole.slice(0, end).trimEnd();
    if (parseRecurrence(part)) return { value: part, valid: true };
  }
  return { value: whole, valid: false };
}

/**
 * Metindeki görev alanları (emoji + değer), konumlarıyla. Satır içi kod ve `[[bağlantı]]` içindekiler sayılmaz;
 * takvimde olmayan tarihler (2026-02-30) alan değildir, metin olarak kalır.
 * @param {string} text
 * @returns {{kind: string, from: number, to: number, value: string, level?: number, valid?: boolean}[]}
 */
export function taskFields(text) {
  const masked = text.replace(/`[^`]*`|\[\[[^\]\n]*\]\]/g, (m) => ' '.repeat(m.length));
  const out = [];
  FIELD_RE.lastIndex = 0;
  for (let m; (m = FIELD_RE.exec(masked)); ) {
    const from = m.index;
    let to = from + m[0].length;
    if (m[1]) {
      if (isDate(m[2])) out.push({ kind: DATE_KINDS[m[1]], from, to, value: m[2] });
    } else if (m[3]) {
      const time = m[4] ? validTime(m[4]) : '09:00';
      if (isDate(m[3]) && time) out.push({ kind: 'reminder', from, to, value: `${m[3]} ${time}` });
    } else if (m[5]) {
      const { value, valid } = recurrencePart(m[5]);
      to = from + m[0].length - m[5].length + value.length;
      out.push({ kind: 'recurrence', from, to, value, valid });
      FIELD_RE.lastIndex = to;
    } else out.push({ kind: 'priority', from, to, value: m[6], level: PRIORITY_SIGNS[m[6]] });
  }
  return out;
}

/** Alanları metinden çıkarır; çıkarılan yerlerde kalan çift boşluklar teke iner. */
function withoutFields(text, fields) {
  let out = '';
  let last = 0;
  for (const f of fields) {
    out = (out + text.slice(last, f.from)).trimEnd() + ' ';
    last = f.to;
    while (text[last] === ' ') last++;
  }
  return (out + text.slice(last)).trim();
}

/**
 * Tek satırı görev olarak okur; görev değilse null.
 * @returns {{done: boolean, prefix: string, body: string, text: string, tags: string[], fields: ReturnType<typeof taskFields>, blockId: string,
 *   due?: string, scheduled?: string, start?: string, created?: string, doneDate?: string, reminder?: string, priority?: number, recurrence?: string} | null}
 *   prefix: kutunun `[` işaretine kadarki kısım; body: kutudan sonrası; text: alanlar ve blok kimliği çıkarılmış metin
 */
export function parseTaskLine(line) {
  const m = TASK_RE.exec(line);
  if (!m) return null;
  const rest = line.slice(m[0].length);
  const blockId = BLOCK_ID_RE.exec(rest)?.[0].trim() ?? '';
  const body = blockId ? rest.slice(0, BLOCK_ID_RE.exec(rest).index) : rest;
  const fields = taskFields(body);
  const text = withoutFields(body, fields);
  const task = { done: m[2] !== ' ', prefix: m[1], body, text, tags: [...text.matchAll(TAG_RE)].map((t) => t[1]), fields, blockId };
  for (const f of fields) {
    if (f.kind === 'priority') task.priority = f.level;
    else task[f.kind === 'done' ? 'doneDate' : f.kind] = f.value;
  }
  return task;
}

/** Görev sayılabilecek satırlar: frontmatter, kod blokları ve `%%yorum%%`lar dışında kalanlar. */
function* proseLines(content) {
  const lines = content.split('\n');
  const skip = splitFrontmatter(content).lines;
  const comments = commentRanges(content);
  let offset = 0;
  let fence = null;
  let inList = false;
  for (let i = 0; i < lines.length; offset += lines[i].length + 1, i++) {
    if (i < skip) continue;
    const line = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
    const quote = /^(?:\s*>)*/.exec(line)[0];
    const inner = line.slice(quote.length);
    if (fence && fence.quoted && !quote.includes('>')) fence = null; // Alıntı bitince içindeki kod bloğu da biter.
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(inner);
    if (fence) {
      if (mark && mark[1][0] === fence.char && mark[1].length >= fence.len && !mark[2].trim()) fence = null;
      continue;
    }
    if (mark && !(mark[1][0] === '`' && mark[2].includes('`'))) {
      fence = { char: mark[1][0], len: mark[1].length, quoted: quote.includes('>') };
      continue;
    }
    // Dört boşlukla girintili satır, bir listenin içinde değilse kod bloğudur.
    const indented = /^(?: {4,}| {0,3}\t)/.test(inner);
    if (indented && !inList) continue;
    if (LIST_RE.test(line)) inList = true;
    else if (inner.trim() && !indented && !/^\s{2,}/.test(inner)) inList = false;
    if (comments.length) {
      const at = offset + line.length - line.trimStart().length;
      if (comments.some(([a, b]) => at >= a && at < b)) continue;
    }
    yield [i, line];
  }
}

/**
 * @typedef {object} Task
 * @property {number} line sıfırdan başlayan satır numarası
 * @property {string} raw satırın tamamı (değişmiş mi diye karşılaştırmak için)
 * @property {boolean} done
 * @property {string} text
 * @property {string[]} tags
 * @property {string} [due] @property {string} [scheduled] @property {string} [start] @property {string} [doneDate]
 * @property {string} [reminder] "YYYY-AA-GG SS:DD"
 * @property {number} [priority]
 * @property {string} [recurrence]
 * @property {string} [path] notun yolu (indeksten gelen listelerde)
 */

/**
 * Nottaki bütün görevler.
 * @param {string} content
 * @returns {Task[]}
 */
export function parseTasks(content) {
  if (!/\[[ xX]\]/.test(content)) return [];
  const out = [];
  for (const [line, raw] of proseLines(content)) {
    const t = parseTaskLine(raw);
    if (!t || !t.text) continue;
    const task = { line, raw, done: t.done, text: t.text, tags: t.tags };
    for (const key of ['due', 'scheduled', 'start', 'doneDate', 'reminder', 'priority', 'recurrence']) if (t[key] != null) task[key] = t[key];
    out.push(task);
  }
  return out;
}

/** Satır kod bloğu, yorum ya da frontmatter içinde mi değil mi (görev olabilir mi)? */
export function isTaskable(content, line) {
  for (const [i] of proseLines(content)) if (i === line) return true;
  return false;
}

// ---------- Satır düzenleme ----------

const join = (...parts) => parts.filter(Boolean).join(' ');

/**
 * Görevin kutusunu değiştirir. Tamamlanınca, görevin herhangi bir alanı (tarih, öncelik, tekrar) varsa ✅ tarihi eklenir;
 * düz `- [ ]` listelerine tarih yazılmaz. Tekrarlayan görev tamamlanınca sonraki tekrarı üst satıra eklenir.
 * @param {string} line
 * @param {string} today
 * @returns {{line: string, next: string | null} | null} görev satırı değilse null
 */
export function toggleTaskLine(line, today = todayStr()) {
  const t = parseTaskLine(line);
  if (!t) return null;
  const mark = (x, body) => `${t.prefix}${x}]${body}${t.blockId ? ' ' + t.blockId : ''}`;
  if (t.done) {
    const stamps = t.fields.filter((f) => f.kind === 'done');
    if (!stamps.length) return { line: line.replace(TASK_RE, (_m, a) => `${a} ]`), next: null };
    return { line: mark(' ', ' ' + withoutFields(t.body, stamps)), next: null };
  }
  if (!t.fields.length) return { line: line.replace(TASK_RE, (_m, a) => `${a}x]`), next: null };
  const done = t.doneDate ? t.body : `${t.body.trimEnd()} ✅ ${today}`;
  return { line: mark('x', done), next: nextOccurrence(t, today) };
}

/** Tekrarlayan görevin sonraki satırı; tekrar yoksa ya da kural anlaşılmıyorsa null. */
function nextOccurrence(t, today) {
  const rule = t.recurrence ? parseRecurrence(t.recurrence) : null;
  if (!rule) return null;
  // Başvuru tarihi: son tarih, yoksa planlanan, başlangıç ya da hatırlatma günü. Öbür tarihler aradaki farkı korur.
  const ref = t.due ?? t.scheduled ?? t.start ?? t.reminder?.slice(0, 10) ?? null;
  const next = nextDate(rule, rule.whenDone || !ref ? today : ref);
  const shift = ref ? toDay(next) - toDay(ref) : 0;
  let body = '';
  let last = 0;
  for (const f of t.fields) {
    const drop = f.kind === 'done' || f.kind === 'cancelled';
    body += drop ? t.body.slice(last, f.from).trimEnd() : t.body.slice(last, f.from);
    if (!drop) {
      const source = t.body.slice(f.from, f.to);
      if (['due', 'scheduled', 'start', 'reminder'].includes(f.kind)) body += source.replace(/\d{4}-\d{2}-\d{2}/, (d) => addDays(d, shift));
      else if (f.kind === 'created') body += source.replace(/\d{4}-\d{2}-\d{2}/, today);
      else body += source;
    }
    last = f.to;
  }
  body = (body + t.body.slice(last)).trimEnd();
  return `${t.prefix} ]${body}${ref ? '' : ` 📅 ${next}`}`;
}

/** Görev olmayan satırı göreve çevirir (liste öğesine kutu ekler); başlıkta null. */
export function toTaskLine(line) {
  if (TASK_RE.test(line)) return line;
  const item = LIST_RE.exec(line);
  if (item) return `${item[0]}[ ] ${line.slice(item[0].length)}`;
  const quote = /^(?:\s*>)*\s*/.exec(line)[0];
  const rest = line.slice(quote.length);
  return /^#{1,6}\s/.test(rest) ? null : `${quote}- [ ] ${rest}`;
}

/**
 * Görevin metnini ve alanlarını yazar. Verilmeyen alan korunur, null ya da '' siler. Alanlar satır sonuna Obsidian
 * Tasks'ın sırasıyla dizilir; ⏰ onun tanımadığı bir işaret olduğu için hepsinin önüne konur (eklenti satırı sondan okur).
 * @param {string} line
 * @param {{text?: string, due?: string | null, scheduled?: string | null, start?: string | null, reminder?: string | null, priority?: number | null, recurrence?: string | null}} patch
 */
export function updateTaskLine(line, patch) {
  const t = parseTaskLine(line);
  if (!t) return line;
  const get = (key) => (key in patch ? patch[key] : t[key]) ?? null;
  const date = (sign, value) => (value ? `${sign} ${value}` : '');
  const priority = PRIORITIES.find((p) => p.value === get('priority'));
  const meta = join(
    date('⏰', get('reminder')),
    priority?.sign,
    get('recurrence') && `🔁 ${get('recurrence')}`,
    date('➕', t.created),
    date('🛫', get('start')),
    date('⏳', get('scheduled')),
    date('📅', get('due')),
    date('❌', t.cancelled),
    date('✅', t.doneDate),
  );
  const text = (patch.text ?? t.text).replace(/\s*\n\s*/g, ' ').trim();
  return `${t.prefix}${t.done ? 'x' : ' '}] ${join(text, meta, t.blockId)}`;
}

/** Görevin güncel satırı: beklenen yerdeyse o, not değiştiyse aynı metinli en yakın satır; yoksa -1. */
export function findTaskLine(lines, line, raw) {
  const same = (i) => lines[i]?.replace(/\r$/, '') === raw;
  if (same(line)) return line;
  let best = -1;
  for (let i = 0; i < lines.length; i++) if (same(i) && (best < 0 || Math.abs(i - line) < Math.abs(best - line))) best = i;
  return best;
}

/**
 * Notun metninde tek bir satırı değiştirir. `edit` null dönerse ya da satır bulunamazsa null (hiçbir şey yazılmamalı).
 * @param {(line: string) => string[] | null} edit yerine geçecek satırlar
 */
export function editTaskLine(content, line, raw, edit) {
  const lines = content.split('\n');
  const at = findTaskLine(lines, line, raw);
  if (at < 0) return null;
  const cr = lines[at].endsWith('\r') ? '\r' : '';
  const next = edit(raw);
  if (!next) return null;
  lines.splice(at, 1, ...next.map((l) => l + cr));
  return lines.join('\n');
}

// ---------- Gruplama, sıralama ----------

/** @type {[string, string][]} */
export const TASK_GROUPS = [
  ['overdue', 'Gecikmiş'],
  ['today', 'Bugün'],
  ['upcoming', 'Yaklaşan'],
  ['undated', 'Tarihsiz'],
  ['done', 'Tamamlanan'],
];

/** Görevin takvimdeki günü: son tarih, yoksa planlanan gün, yoksa hatırlatma günü. */
export const taskDay = (t) => t.due ?? t.scheduled ?? t.reminder?.slice(0, 10) ?? null;

/** Planlanan ya da hatırlatma günü gelmiş görev "bugün"dedir; yalnız son tarihi geçen "gecikmiş" sayılır. */
export function taskGroup(t, today) {
  if (t.done) return 'done';
  if (t.due && t.due < today) return 'overdue';
  const active = [t.due, t.scheduled, t.reminder?.slice(0, 10)].filter(Boolean);
  if (active.some((d) => d <= today)) return 'today';
  return active.length || (t.start && t.start > today) ? 'upcoming' : 'undated';
}

const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
const byPlace = (a, b) => collator.compare(a.path ?? '', b.path ?? '') || a.line - b.line;
const rank = (t) => t.priority ?? NO_PRIORITY;
const FAR = '9999-12-31';
const sortDay = (t) => taskDay(t) ?? t.start ?? FAR;
const byDate = (a, b) => (sortDay(a) < sortDay(b) ? -1 : sortDay(a) > sortDay(b) ? 1 : 0);
const byReminder = (a, b) => ((a.reminder ?? '~') < (b.reminder ?? '~') ? -1 : (a.reminder ?? '~') > (b.reminder ?? '~') ? 1 : 0);

export function sortTasks(tasks, by = 'date') {
  const dated = (a, b) => byDate(a, b) || rank(b) - rank(a) || byReminder(a, b) || byPlace(a, b);
  const list = [...tasks];
  if (by === 'priority') return list.sort((a, b) => rank(b) - rank(a) || dated(a, b));
  if (by === 'note') return list.sort(byPlace);
  return list.sort(dated);
}

/** Durum gruplarına ayırır (boş gruplar atlanır). Tamamlananlar en son bitenden başlar. */
export function groupTasks(tasks, today, by = 'date') {
  const groups = new Map(TASK_GROUPS.map(([id]) => [id, []]));
  for (const t of tasks) groups.get(taskGroup(t, today)).push(t);
  const recent = (a, b) => (a.doneDate ?? '') < (b.doneDate ?? '') ? 1 : (a.doneDate ?? '') > (b.doneDate ?? '') ? -1 : byPlace(a, b);
  return TASK_GROUPS.map(([id, label]) => ({ id, label, tasks: id === 'done' ? groups.get(id).sort(recent) : sortTasks(groups.get(id), by) })).filter(
    (g) => g.tasks.length,
  );
}

// ---------- Süzme ----------

/** `klasör` altındaki notlar (boş: hepsi). */
const inFolder = (path, dir) => !dir || fold(path).startsWith(fold(dir) + '/');
const hasTag = (tags, tag) => tags.some((t) => fold(t) === tag || fold(t).startsWith(tag + '/'));

/**
 * Arama kutusu / `ara:` süzgeci. Sözdizimi notlardaki aramayla aynıdır (shared/search.js) ama görevin kendisine bakar:
 * kelime görevin metninde ya da not adında, etiket görevin satırında aranır.
 */
export function taskMatcher(query) {
  const groups = parseQuery(String(query ?? ''));
  if (!groups.length) return () => true;
  const test = (c, t, text) => {
    if (c.kind === 'tag') return hasTag(t.tags, c.value);
    if (c.kind === 'path') return fold(t.path).includes(c.value);
    if (c.kind === 'file') return fold(noteName(basename(t.path))).includes(c.value);
    if (c.kind === 'regex') return c.re.test(t.raw);
    return text.includes(c.value);
  };
  return (t) => {
    const text = fold(t.text) + '\n' + fold(noteName(basename(t.path)));
    return groups.some((g) => g.every((c) => test(c, t, text) !== c.neg));
  };
}

/** @param {Task[]} tasks @param {{query?: string, tag?: string, folder?: string}} f */
export function filterTasks(tasks, { query = '', tag = '', folder = '' }) {
  const match = taskMatcher(query);
  const key = fold(tag.replace(/^#/, ''));
  return tasks.filter((t) => inFolder(t.path, folder) && (!key || hasTag(t.tags, key)) && match(t));
}

// ---------- ```görevler bloğu ----------

/** Kod bloğunun dili (küçük harfe çevrilmiş) görev listesi mi? */
export const isTaskLang = (lang) => lang === 'görevler' || lang === 'gorevler';

export const TASK_KEYS = [
  { key: 'başlık', hint: 'listenin üstünde yazacak metin' },
  { key: 'ara', hint: 'arama sözdizimi: kelime, #etiket, path:klasör, -hariç, a OR b' },
  { key: 'klasör', hint: 'yalnız bu klasördeki notlar (“bu not”: yalnız bu not)' },
  { key: 'etiket', hint: 'görevin satırındaki etiketler; virgülle birden çok (herhangi biri)' },
  { key: 'durum', hint: 'açık (varsayılan), bitti, hepsi' },
  { key: 'tarih', hint: 'gecikmiş, bugün, yaklaşan, tarihsiz, bu hafta, 7 gün (virgülle birden çok)' },
  { key: 'öncelik', hint: 'en az bu öncelik: yüksek, orta, düşük' },
  { key: 'grupla', hint: 'tarih (varsayılan), not, yok' },
  { key: 'sırala', hint: 'tarih (varsayılan), öncelik, not' },
  { key: 'limit', hint: 'en çok bu kadar görev' },
];
export const TASK_STARTER = '```görevler\ntarih: gecikmiş, bugün, 7 gün\n```';

/**
 * @param {string} source blok içeriği (`anahtar: değer` satırları)
 * @returns {{spec: {title: string, query: string, folder: string, here: boolean, tags: string[], status: string, dates: string[], priority: number | null, group: string, sort: string, limit: number}, errors: string[]}}
 */
export function parseTaskSpec(source) {
  const spec = { title: '', query: '', folder: '', here: false, tags: [], status: 'open', dates: [], priority: null, group: 'date', sort: 'date', limit: 0 };
  const errors = [];
  const pick = (key, value, options) => {
    const hit = options[ascii(value)];
    if (hit == null) errors.push(`“${key}: ${value}” anlaşılamadı.`);
    return hit;
  };
  for (const row of source.split('\n')) {
    if (!row.trim() || /^\s*(#|\/\/)/.test(row)) continue;
    const m = /^\s*([^:]+?)\s*:\s*(.*?)\s*$/.exec(row);
    const key = m ? ascii(m[1]) : '';
    if (!m) errors.push(`“${row.trim()}” satırında “anahtar: değer” bekleniyordu.`);
    else if (!m[2]) continue;
    else if (key === 'baslik') spec.title = m[2];
    else if (key === 'ara' || key === 'kaynak' || key === 'filtre') spec.query = m[2];
    else if (key === 'klasor') {
      if (ascii(m[2]) === 'bu not') spec.here = true;
      else spec.folder = m[2].replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    } else if (key === 'etiket' || key === 'etiketler') spec.tags = m[2].split(',').map((t) => fold(t.trim().replace(/^#/, ''))).filter(Boolean);
    else if (key === 'durum') spec.status = pick(m[1], m[2], { acik: 'open', bitti: 'done', tamamlanan: 'done', hepsi: 'all' }) ?? 'open';
    else if (key === 'tarih') {
      for (const part of m[2].split(',').map((p) => p.trim()).filter(Boolean)) {
        const days = /^(\d{1,4}) gun$/.exec(ascii(part));
        const hit = days ? 'd' + days[1] : pick(m[1], part, { gecikmis: 'overdue', bugun: 'today', yaklasan: 'upcoming', tarihsiz: 'undated', 'bu hafta': 'week' });
        if (hit) spec.dates.push(hit);
      }
    } else if (key === 'oncelik') spec.priority = pick(m[1], m[2], { 'en yuksek': 5, yuksek: 4, orta: 3, dusuk: 1, 'en dusuk': 0 }) ?? null;
    else if (key === 'grupla') spec.group = pick(m[1], m[2], { tarih: 'date', not: 'note', dosya: 'note', yok: 'none' }) ?? 'date';
    else if (key === 'sirala') spec.sort = pick(m[1], m[2], { tarih: 'date', oncelik: 'priority', not: 'note' }) ?? 'date';
    else if (key === 'limit') {
      spec.limit = Number(m[2]);
      if (!Number.isInteger(spec.limit) || spec.limit < 1) errors.push(`“limit: ${m[2]}” pozitif bir tam sayı olmalı.`);
    } else errors.push(`“${m[1]}” diye bir anahtar yok.`);
  }
  return { spec, errors };
}

/**
 * Blok tanımını görevlere uygular.
 * @returns {{groups: {id: string, label: string, tasks: Task[]}[], total: number, shown: number}}
 */
export function runTaskSpec(spec, tasks, { from = '', today = todayStr() } = {}) {
  const now = toDay(today);
  const sunday = addDays(today, 6 - ((weekdayOf(now) + 6) % 7));
  const inDates = (t) => {
    if (!spec.dates.length) return true;
    const group = taskGroup({ ...t, done: false }, today);
    const day = taskDay(t);
    return spec.dates.some((d) => {
      if (d === 'week') return day != null && day >= addDays(sunday, -6) && day <= sunday;
      if (/^d\d/.test(d)) return day != null && day >= today && day <= addDays(today, Number(d.slice(1)));
      return group === d;
    });
  };
  let list = filterTasks(tasks, { query: spec.query, folder: spec.folder }).filter(
    (t) =>
      (!spec.here || t.path === from) &&
      (spec.status === 'all' || t.done === (spec.status === 'done')) &&
      (!spec.tags.length || spec.tags.some((tag) => hasTag(t.tags, tag))) &&
      (spec.priority == null || (t.priority ?? -1) >= spec.priority) &&
      inDates(t),
  );
  const total = list.length;
  const flat = spec.group === 'date' ? groupTasks(list, today, spec.sort).flatMap((g) => g.tasks) : sortTasks(list, spec.sort);
  list = spec.limit ? flat.slice(0, spec.limit) : flat;
  let groups;
  if (spec.group === 'date') groups = groupTasks(list, today, spec.sort);
  else if (spec.group === 'none') groups = list.length ? [{ id: '', label: '', tasks: list }] : [];
  else {
    const byNote = new Map();
    for (const t of list) byNote.set(t.path, [...(byNote.get(t.path) ?? []), t]);
    groups = [...byNote].sort((a, b) => collator.compare(a[0], b[0])).map(([path, items]) => ({ id: path, label: noteName(path), tasks: items }));
  }
  return { groups, total, shown: list.length };
}

// ---------- Rozetler ----------

const CHIP_NAMES = { due: 'Son tarih', scheduled: 'Planlanan', start: 'Başlangıç', created: 'Oluşturulma', done: 'Tamamlandı', cancelled: 'İptal', reminder: 'Hatırlatma', recurrence: 'Tekrar', priority: 'Öncelik' };
const CHIP_SIGNS = { due: '📅', scheduled: '⏳', start: '🛫', created: '➕', done: '✅', cancelled: '❌', reminder: '⏰', recurrence: '🔁' };

/**
 * Alanın rozet olarak gösterimi. Notun içinde tarih mutlak yazılır (yazdırma ve dışa aktarmada da doğru kalsın),
 * panelde `relative` ile "Bugün / Yarın" olur.
 * @param {{kind: string, value: string, level?: number, valid?: boolean}} f
 * @param {{today?: string, done?: boolean, relative?: boolean, fixed?: boolean}} [opts] fixed: durağan çıktı (site): yıl hep yazılır, gecikme vurgulanmaz
 * @returns {{cls: string, sign: string, text: string, title: string}}
 */
export function taskChip(f, { today = todayStr(), done = false, relative = false, fixed = false } = {}) {
  const name = CHIP_NAMES[f.kind];
  let cls = 'task-chip tc-' + f.kind;
  if (f.kind === 'priority') {
    const p = PRIORITIES.find((x) => x.value === f.level);
    return { cls: `${cls} tc-p${f.level}`, sign: p.sign, text: p.label, title: `${name}: ${p.label}` };
  }
  if (f.kind === 'recurrence') {
    const valid = f.valid ?? !!parseRecurrence(f.value);
    return { cls: valid ? cls : cls + ' tc-bad', sign: '🔁', text: f.value, title: valid ? `${name}: ${f.value}` : `Tekrar kuralı anlaşılamadı: “${f.value}”. Tamamlanınca yenisi eklenmez.` };
  }
  const date = f.value.slice(0, 10);
  const time = f.value.slice(10);
  if (!done && !fixed && f.kind === 'due') cls += date < today ? ' tc-overdue' : date === today ? ' tc-today' : '';
  const shown = relative ? relativeDate(date, today) : shortDate(date, today, fixed);
  const near = relativeDate(date, today);
  const hint = !fixed && /^(Bugün|Yarın|Dün)$/.test(near) ? ` (${near.toLocaleLowerCase('tr')})` : '';
  return { cls, sign: CHIP_SIGNS[f.kind], text: shown + time, title: `${name}: ${longDate(date)}${time}${hint}` };
}

/** Listelerde gösterilecek rozetler (indeksten gelen görev için), sabit sırayla. */
export function taskChips(t, opts = {}) {
  const out = [];
  const add = (kind, value, extra = {}) => value != null && out.push(taskChip({ kind, value, ...extra }, { ...opts, done: t.done }));
  if (t.priority != null) add('priority', '', { level: t.priority });
  add('due', t.due);
  add('scheduled', t.scheduled);
  if (!t.done) add('start', t.start);
  add('reminder', t.done ? null : t.reminder);
  add('recurrence', t.recurrence);
  add('done', t.doneDate);
  return out;
}

/**
 * Listede gösterilecek düz metin: bağlantı ve biçim işaretleri atılır.
 * @param {string} text
 * @returns {string}
 */
export const plainTaskText = (text) =>
  text
    .replace(/!?\[\[([^\[\]]+)\]\]/g, (_m, inner) => inner.split('|').pop().trim())
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|==|`)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])([*_])(?=\S)(.+?)\2(?=$|[\s).,;:!?])/g, '$1$3');

// ---------- Hatırlatmalar ----------

/** "YYYY-AA-GG SS:DD" -> yerel saate göre epoch ms. */
export const reminderTime = (s) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16)).getTime();

/** Uygulama kapalıyken kaçırılan hatırlatmalar en çok bu kadar geriye dönük bildirilir. */
export const REMINDER_WINDOW = 7 * DAY;

/**
 * (last, now] aralığında zamanı gelen açık görevler. Bildirilenler tek tek saklanmaz: yalnız son bakılan an saklanır,
 * böylece not taşınsa, satır düzenlense ya da uygulama yeniden başlasa da aynı hatırlatma yinelenmez.
 * @param {Task[]} tasks
 * @param {number} last son denetimin zamanı
 * @param {number} now
 */
export function dueReminders(tasks, last, now) {
  const from = Math.max(Math.min(last, now), now - REMINDER_WINDOW);
  return tasks
    .filter((t) => !t.done && t.reminder && reminderTime(t.reminder) > from && reminderTime(t.reminder) <= now)
    .sort((a, b) => reminderTime(a.reminder) - reminderTime(b.reminder) || byPlace(a, b));
}
