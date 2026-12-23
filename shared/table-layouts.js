// Pano, takvim ve zaman görünümlerinin (```tablo bloğu) yan etkisiz mantığı: tarih metinlerini biçimini
// bozmadan okuma/kaydırma, takvim ve zaman yerleşimi, pano sütunları ve taşıma, kapak görseli,
// yeni notun içeriği ve blok kaynağını (yalnız ilgili satırı) düzenleme.
// Günler, saat dilimi ve yaz saatinden etkilenmeyen tam sayılarla (1970-01-01'den beri geçen gün) hesaplanır.
import { monthNames, shortMonths, weekdayNames } from './daily.js';
import { L, lang } from './i18n.js';
import { dirname, fold, splitLink } from './links.js';
import { parseQuery } from './search.js';
import { cellValue, columnType, displayText, isTableLang, joinList, namesGroup, parseBool, parseDate, parseSpec, resolveColumn, setProperty, specKey } from './table-view.js';

/** @typedef {ReturnType<typeof resolveColumn>} Column */
/** @typedef {ReturnType<typeof parseSpec>['spec']} Spec */

// ---------- Günler ----------

const two = (n) => String(n).padStart(2, '0');

/** @param {number} m 1-12 (taşabilir: 13 = gelecek ocak) */
export const dayNumber = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / 86400000);
/** @returns {{y: number, m: number, d: number, wd: number}} wd: 0 = pazartesi */
export function dayParts(n) {
  const t = new Date(n * 86400000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: (t.getUTCDay() + 6) % 7 };
}
export const today = (now = new Date()) => dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate());
/** `31.01.2026` (İngilizcede `31 Jan 2026`) */
export function dayText(n) {
  const { y, m, d } = dayParts(n);
  if (lang() === 'en') return `${d} ${shortMonths()[m - 1]} ${y}`;
  return `${two(d)}.${two(m)}.${y}`;
}
/** `31 Ocak 2026 Cmt` (ekran okuyucu ve ipuçları) */
export function dayTitle(n) {
  const { y, m, d, wd } = dayParts(n);
  return L`${d} ${monthNames()[m - 1]} ${y} ${weekdayNames()[wd]}@@tarih`;
}
/** `31 Oca` */
export const dayShort = (n) => `${dayParts(n).d} ${shortMonths()[dayParts(n).m - 1]}`;
/** `Ocak 2026` */
export const monthTitle = (y, m) => `${monthNames()[m - 1]} ${y}`;

const isoDay = (n) => {
  const { y, m, d } = dayParts(n);
  return `${String(y).padStart(4, '0')}-${two(m)}-${two(d)}`;
};
// Biçimler: ISO (saatli/saatsiz), `31.01.2026`, günlük nota bağlantı `[[2026-01-31]]` / `[[Günlük/2026-01-31]]`.
const DOTTED_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(\s+\d{1,2}:\d{2})?$/;
const WIKI_DAY_RE = /^(\[\[(?:[^\[\]|#]*\/)?)(\d{4}-\d{2}-\d{2})(\]\])$/;

/**
 * Bir değerdeki gün; tarih değilse null. Sayılar (oluşturma / değişiklik) yerel saate göre okunur.
 * @returns {{day: number, time: string} | null} time: `14:30` ya da ''
 */
export function readDay(value) {
  if (typeof value === 'number' && value > 1e10) {
    const t = new Date(value);
    return { day: today(t), time: `${two(t.getHours())}:${two(t.getMinutes())}` };
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const wiki = WIKI_DAY_RE.exec(text);
  const iso = wiki ? wiki[2] : text;
  if (parseDate(iso)) {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return { day: dayNumber(y, m, d), time: /[T ](\d{2}:\d{2})/.exec(iso)?.[1] ?? '' };
  }
  const dot = DOTTED_RE.exec(text);
  if (!dot || !parseDate(`${dot[3]}-${two(dot[2])}-${two(dot[1])}`)) return null;
  return { day: dayNumber(Number(dot[3]), Number(dot[2]), Number(dot[1])), time: (dot[4] ?? '').trim().padStart(dot[4] ? 5 : 0, '0') };
}

/** Tarih metninin yalnız gün kısmını değiştirir; saat, saat dilimi, ayraç ve bağlantı biçimi aynı kalır. */
export function withDay(text, day) {
  const t = String(text).trim();
  const wiki = WIKI_DAY_RE.exec(t);
  if (wiki) return wiki[1] + isoDay(day) + wiki[3];
  const dot = DOTTED_RE.exec(t);
  if (dot) {
    const { y, m, d } = dayParts(day);
    const pad = dot[1].length === 2 && dot[2].length === 2 ? two : String; // `5.2.2026` biçimi sıfırsız kalır.
    return `${pad(d)}.${pad(m)}.${y}${dot[4] ?? ''}`;
  }
  return isoDay(day) + (parseDate(t) ? t.slice(10) : '');
}

/** Yeni bir tarih değeri: sütunda en çok kullanılan biçimde, saatsiz. */
export function newDay(rows, col, day) {
  const counts = new Map();
  for (const row of rows) {
    for (const v of [cellValue(row, col)].flat()) {
      if (typeof v !== 'string' || !readDay(v)) continue;
      const wiki = WIKI_DAY_RE.exec(v.trim());
      const shape = wiki ? wiki[1] + '2000-01-01' + wiki[3] : DOTTED_RE.test(v.trim()) ? '01.01.2000' : '2000-01-01';
      counts.set(shape, (counts.get(shape) ?? 0) + 1);
    }
  }
  const shape = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '2000-01-01';
  return withDay(shape, day);
}

// ---------- Tarihli kayıtlar ----------

/**
 * @template R
 * @typedef {{row: R, index: number | null, start: number, end: number, hasStart: boolean, hasEnd: boolean, time: string, swapped: boolean}} DayEvent
 * index: başlangıç özelliği listeyse öğenin sırası; hasStart/hasEnd: notta gerçekten yazılı mı; swapped: bitiş başlangıçtan önce
 */

/**
 * Satırları tarihli kayıtlara çevirir. Liste değerli tarihte her öğe ayrı kayıttır (bitişi yoktur).
 * Yalnız bitişi olan not bitiş gününde tek günlük görünür.
 * @template {{path: string, name: string}} R
 * @param {R[]} rows
 * @param {Column | null} dateCol
 * @param {Column | null} endCol
 * @returns {{events: DayEvent<R>[], undated: R[]}}
 */
export function dayEvents(rows, dateCol, endCol) {
  const events = [];
  const undated = [];
  for (const row of rows) {
    const value = dateCol ? cellValue(row, dateCol) : null;
    if (Array.isArray(value) && value.length) {
      const items = value.map((v, index) => ({ index, at: readDay(v) })).filter((x) => x.at);
      if (!items.length) undated.push(row);
      for (const { index, at } of items) events.push({ row, index, start: at.day, end: at.day, hasStart: true, hasEnd: false, time: at.time, swapped: false });
      continue;
    }
    const start = readDay(value);
    const rawEnd = endCol ? cellValue(row, endCol) : null;
    const end = readDay(rawEnd);
    if (!start && !end) {
      undated.push(row);
      continue;
    }
    const from = start ? start.day : end.day;
    const swapped = !!end && end.day < from;
    events.push({ row, index: null, start: from, end: end && !swapped ? end.day : from, hasStart: !!start, hasEnd: !!end, time: start?.time ?? '', swapped });
  }
  return { events, undated };
}

const shifted = (raw, delta) => withDay(raw, readDay(raw).day + delta);

/** Kaydı `delta` gün kaydırmak için yazılacak değerler (yalnız notta bulunan tarihler). @returns {{col: Column, value: any}[]} */
export function moveEvent(ev, dateCol, endCol, delta) {
  if (!delta) return [];
  const out = [];
  if (ev.hasStart) {
    const raw = cellValue(ev.row, dateCol);
    out.push({ col: dateCol, value: ev.index == null ? shifted(raw, delta) : raw.map((v, i) => (i === ev.index ? shifted(v, delta) : v)) });
  }
  if (ev.hasEnd) out.push({ col: endCol, value: shifted(cellValue(ev.row, endCol), delta) });
  return out;
}

/** Kaydın bir ucunu `day` gününe çeker (öteki ucu geçemez). @param {'start' | 'end'} edge */
export function resizeEvent(ev, rows, dateCol, endCol, edge, day) {
  if (!endCol || ev.index != null) return [];
  const start = edge === 'start' ? Math.min(day, ev.end) : ev.start;
  const end = edge === 'end' ? Math.max(day, ev.start) : ev.end;
  if (start === ev.start && end === ev.end) return [];
  const out = [];
  const put = (col, has, at) => out.push({ col, value: has ? withDay(cellValue(ev.row, col), at) : newDay([ev.row, ...rows], col, at) });
  if (start !== ev.start || !ev.hasStart) put(dateCol, ev.hasStart, start);
  if (end !== ev.end || !ev.hasEnd || ev.swapped) put(endCol, ev.hasEnd, end);
  return out;
}

/** Tarihsiz bir notu güne yerleştirir. Tarih olmayan öğeler içeren listeye eklenir. */
export function placeRow(row, rows, dateCol, day) {
  const old = cellValue(row, dateCol);
  const value = newDay(rows, dateCol, day);
  return [{ col: dateCol, value: Array.isArray(old) ? [...old, value] : value }];
}

// ---------- Takvim ----------

/** Ayı kaplayan haftaların pazartesileri. @returns {number[]} */
export function monthWeeks(y, m) {
  const first = dayNumber(y, m, 1);
  const last = dayNumber(y, m + 1, 1) - 1;
  const out = [];
  for (let w = first - dayParts(first).wd; w <= last; w += 7) out.push(w);
  return out;
}

const byName = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
const eventOrder = (a, b) =>
  a.start - b.start || b.end - b.start - (a.end - a.start) || a.time.localeCompare(b.time) || byName.compare(a.row.name, b.row.name);

/**
 * Bir haftadaki kayıtların yerleşimi: üst üste binmeyen şeritler (lane), haftanın gün aralığı (from..to, 0-6).
 * @template R
 * @param {DayEvent<R>[]} events
 * @returns {{ev: DayEvent<R>, lane: number, from: number, to: number, before: boolean, after: boolean}[]}
 *   before / after: kayıt önceki / sonraki haftada da sürüyor
 */
export function weekSegments(events, week) {
  const ends = [];
  return events
    .filter((e) => e.start <= week + 6 && e.end >= week)
    .sort(eventOrder)
    .map((ev) => {
      const from = Math.max(ev.start - week, 0);
      const to = Math.min(ev.end - week, 6);
      let lane = ends.findIndex((end) => end < from);
      if (lane < 0) lane = ends.length;
      ends[lane] = to;
      return { ev, lane, from, to, before: ev.start < week, after: ev.end > week + 6 };
    });
}

/** Her günde `lanes` şeride sığmayan kayıt sayısı (7 öğe). */
export function hiddenPerDay(segments, lanes) {
  const out = [0, 0, 0, 0, 0, 0, 0];
  for (const s of segments) if (s.lane >= lanes) for (let d = s.from; d <= s.to; d++) out[d]++;
  return out;
}

/** Durağan çıktı için kayıt içeren aylar (`y*12+m-1` sıralı); en çok `max`, bugüne en yakın olanlar. */
export function eventMonths(events, now, max) {
  const months = new Set();
  const index = (n) => {
    const { y, m } = dayParts(n);
    return y * 12 + m - 1;
  };
  // Çok uzun süren (ya da yanlış yazılmış) kayıt yüzlerce ay üretmesin: uçları yeter.
  for (const e of events) {
    const [a, b] = [index(e.start), index(e.end)];
    for (let i = a; i <= Math.min(b, a + 24); i++) months.add(i);
    months.add(b);
  }
  const cur = index(now);
  const near = [...months].sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur));
  return near.slice(0, max).sort((a, b) => a - b).map((i) => ({ y: Math.floor(i / 12), m: (i % 12) + 1 }));
}

// ---------- Zaman çizelgesi ----------

/** Bir günün piksel genişliği ve bir seferde çizilen en çok gün sayısı. */
// i18n-ignore
export const ZOOM = { gün: { px: 34, max: 400 }, hafta: { px: 12, max: 1400 }, ay: { px: 4, max: 4000 } };

/**
 * Çizilecek gün aralığı. Bütün kayıtlar sığıyorsa hepsini (kenar boşluğuyla), sığmıyorsa `center` çevresini kapsar.
 * @param {{pad?: number, min?: number, max?: number, center?: number}} opts
 * @returns {{from: number, to: number, clipped: boolean}} to dahildir
 */
export function timelineRange(events, { pad = 7, min = 30, max = 1400, center }) {
  let from = Math.min(...events.map((e) => e.start), ...(events.length ? [] : [center]));
  let to = Math.max(...events.map((e) => e.end), ...(events.length ? [] : [center]));
  const clipped = to - from + 1 + 2 * pad > max;
  if (clipped) {
    from = Math.round(center - max / 2);
    return { from, to: from + max - 1, clipped };
  }
  from -= pad;
  to += pad;
  if (to - from + 1 < min) to = from + min - 1;
  return { from, to, clipped };
}

/**
 * Başlık çizgileri: üst sıra (ay ya da yıl) ve alt sıra (gün, hafta ya da ay). Aralığın dışına taşan parçalar kırpılır.
 * @param {'gün' | 'hafta' | 'ay' | 'yıl'} zoom
 * @returns {{top: {from: number, to: number, label: string}[], bottom: {from: number, to: number, label: string, weekend?: boolean}[]}}
 */
export function timelineTicks(from, to, zoom) {
  const cut = (start, next, label, extra) => ({ from: Math.max(start, from), to: Math.min(next - 1, to), label, ...extra });
  const months = (label) => {
    const out = [];
    let { y, m } = dayParts(from);
    for (let s = dayNumber(y, m, 1); s <= to; s = dayNumber(y, m, 1)) {
      out.push(cut(s, dayNumber(y, m + 1, 1), label(m, y)));
      if (++m > 12) (m = 1), y++;
    }
    return out;
  };
  const years = () => {
    const out = [];
    for (let { y } = dayParts(from); dayNumber(y, 1, 1) <= to; y++) out.push(cut(dayNumber(y, 1, 1), dayNumber(y + 1, 1, 1), String(y)));
    return out;
  };
  // i18n-ignore
  if (zoom === 'yıl') return { top: [], bottom: years() };
  if (zoom === 'ay') return { top: years(), bottom: months((m) => shortMonths()[m - 1]) };
  const top = months((m, y) => monthTitle(y, m));
  const bottom = [];
  if (zoom === 'hafta') for (let w = from - dayParts(from).wd; w <= to; w += 7) bottom.push(cut(w, w + 7, String(dayParts(w).d)));
  else for (let n = from; n <= to; n++) bottom.push(cut(n, n + 1, String(dayParts(n).d), { weekend: dayParts(n).wd > 4 }));
  return { top, bottom };
}

/** Durağan çıktıda aralığın sayfaya sığacağı ölçek. */
// i18n-ignore
export const fitZoom = (days) => (days <= 45 ? 'gün' : days <= 200 ? 'hafta' : days <= 1100 ? 'ay' : 'yıl');

// ---------- Pano ----------

// i18n-ignore
const EMPTY = { tr: 'Değer yok', en: 'No value' };
/** Değeri olmayanların grubu; `gruplar:` satırına bloğun dilinde yazılır, iki dilde de okunur. */
export const emptyLabel = (to = lang()) => EMPTY[to];
const isEmptyLabel = (name) => Object.values(EMPTY).some((e) => fold(e) === fold(name));
const labelId = (key) => fold(displayText(key));

/** Yazılan metni sütun türüne göre değere çevirir (`gruplar:` öğeleri ve yeni pano sütunu). */
export function typedValue(text, type) {
  if (type === 'checkbox') return parseBool(text) ?? text;
  if (type === 'number' && /^-?\d+(?:[.,]\d+)?$/.test(text)) return Number(text.replace(',', '.'));
  return text;
}

/**
 * Pano sütunları: `gruplar:` satırındakiler (boş olsa da) önce, sonra notlardan gelenler, sonda değeri olmayanlar.
 * Onay kutusu özelliğinde iki sütun da her zaman vardır. Aynı görünen değerler (3 ve "3") tek sütundur.
 * @param {{key: any, label: string, rows: any[]}[]} groups runTable grupları
 * @param {string[]} names `gruplar:`
 * @param {string} type columnType
 * @returns {{key: any, label: string, rows: any[], listed: boolean}[]}
 */
export function boardColumns(groups, names, type) {
  const out = new Map();
  const add = (key, listed) => {
    const id = key == null ? '\0' : labelId(key);
    if (!out.has(id)) out.set(id, { key, label: key == null ? emptyLabel() : displayText(key), rows: [], listed });
    return out.get(id);
  };
  for (const name of names) {
    if (isEmptyLabel(name)) add(null, true);
    else add(groups.find((g) => g.key != null && namesGroup(name, g))?.key ?? typedValue(name, type), true);
  }
  if (type === 'checkbox') for (const v of [false, true]) add(v, false);
  for (const g of groups) {
    const col = add(g.key, false);
    for (const row of g.rows) if (!col.rows.includes(row)) col.rows.push(row);
  }
  const cols = [...out.values()];
  // Yazılmadıysa "Değer yok" sonda durur.
  const last = cols.filter((c) => c.key == null && !c.listed);
  return [...cols.filter((c) => !last.includes(c)), ...last];
}

/**
 * Kart `from` sütunundan `to` sütununa taşınınca özelliğin yeni değeri. Listede yalnız taşınan öğe değişir
 * (yeri korunur, ötekiler kalır, yinelenen yazılmaz); "Değer yok"a bırakılınca o öğe listeden çıkar.
 * @param {string} type özellik notta yokken sütunun türü (`list` ise tek öğeli liste yazılır)
 */
export function moveValue(old, from, to, type) {
  if (!Array.isArray(old)) return to != null && old == null && type === 'list' ? [to] : to;
  const same = (a, b) => a != null && b != null && labelId(a) === labelId(b);
  if (same(from, to)) return old;
  const at = old.findIndex((v) => same(v, from));
  const has = to == null || old.some((v) => same(v, to));
  if (at < 0) return has ? old : [...old, to];
  return has ? old.filter((_, i) => i !== at) : old.map((v, i) => (i === at ? to : v));
}

// ---------- Kendiliğinden seçilen özellikler ----------

const plain = (s) => fold(s).replace(/[öüşçğ]/g, (c) => ({ ö: 'o', ü: 'u', ş: 's', ç: 'c', ğ: 'g' })[c]);
const DATE_NAMES = ['tarih', 'date', 'baslangic', 'start', 'gun', 'bitis', 'due', 'son tarih'];
const END_NAMES = ['bitis', 'end', 'bitis tarihi', 'son', 'son tarih', 'end date', 'due'];
const GROUP_NAMES = ['durum', 'status', 'asama', 'state', 'stage'];
const rank = (names, key) => (names.indexOf(plain(key)) + names.length + 1) % (names.length + 1);

/** Notlardaki özellik adları (en çok kullanılandan aza). @returns {string[]} */
export function propNames(rows) {
  const seen = new Map();
  for (const row of rows) {
    for (const key of Object.keys(row.props ?? {})) {
      const hit = seen.get(fold(key)) ?? { key, n: 0 };
      hit.n++;
      seen.set(fold(key), hit);
    }
  }
  return [...seen.values()].sort((a, b) => b.n - a.n || byName.compare(a.key, b.key)).map((x) => x.key);
}

/**
 * Görünümün kullanacağı özellikler. `grupla:` / `tarih:` yazılmamışsa notlardan tahmin edilir; bulunamazsa null.
 * @param {string} view
 * @returns {{group: Column | null, date: Column | null, end: Column | null}}
 */
export function viewColumns(spec, view, rows) {
  const out = { group: spec.group, date: spec.date, end: spec.end };
  const first = (names, ok) => {
    const keys = propNames(rows).filter(ok);
    const best = keys.sort((a, b) => rank(names, a) - rank(names, b))[0];
    return best == null ? null : resolveColumn(best);
  };
  const values = (key) => rows.flatMap((r) => cellValue(r, resolveColumn(key)) ?? []);
  if (view === 'pano' && !out.group) {
    out.group = first(GROUP_NAMES, (key) => {
      const all = values(key);
      if (all.some((v) => readDay(v) || (typeof v === 'string' && (v.length > 40 || v.includes('[['))))) return false;
      return GROUP_NAMES.includes(plain(key)) || (columnType(rows, resolveColumn(key)) !== 'number' && all.length > 1 && new Set(all.map(labelId)).size <= Math.min(8, all.length - 1));
    });
  }
  if ((view === 'takvim' || view === 'zaman') && !out.date) {
    const dated = (key) => values(key).some(readDay) && (!out.end || fold(key) !== fold(out.end.key));
    out.date = first(DATE_NAMES, dated);
    if (out.date && !out.end) {
      const rest = propNames(rows).filter((k) => dated(k) && k !== out.date.key && END_NAMES.includes(plain(k)));
      out.end = rest.length ? resolveColumn(rest[0]) : null;
    }
  }
  return out;
}

// ---------- Kapak ----------

/** Kapak özelliğinin gösterdiği görsel (kasa içi hedef ya da https adresi); yoksa null. */
export function coverTarget(value) {
  const text = [value].flat().find((v) => typeof v === 'string' && v.trim())?.trim();
  if (!text) return null;
  const wiki = /^!?\[\[([^\[\]]+)\]\]$/.exec(text);
  if (wiki) return splitLink(wiki[1]).target || null;
  const md = /^!\[[^\]]*\]\(<?([^)>]+)>?\)$/.exec(text);
  const target = (md ? md[1] : text).trim();
  if (/^https?:\/\//i.test(target)) return target;
  if (/^[a-z][a-z\d+.-]+:/i.test(target)) return null;
  try {
    return md ? decodeURI(target) : target;
  } catch {
    return target;
  }
}

// ---------- Yeni not ----------

/** Yeni notun klasörü: satırların çoğunun bulunduğu klasör; satır yoksa bloğun bulunduğu notun klasörü. */
export function newNoteDir(rows, from) {
  const counts = new Map();
  for (const r of rows) counts.set(dirname(r.path), (counts.get(dirname(r.path)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? dirname(from);
}

/**
 * Yeni notun içeriği: verilen özellikler ve notun bu görünümde kalması için tanımdan çıkarılabilenler
 * (`kaynak: tag:x` → etiket, `filtre: tür = "görev" ve …` → özellik).
 * @param {{col: Column, value: any}[]} values
 */
export function newNoteContent(spec, values) {
  const props = new Map();
  const groups = parseQuery(spec.source);
  if (groups.length === 1) {
    const tags = groups[0].filter((c) => c.kind === 'tag' && !c.neg).map((c) => c.raw);
    if (tags.length) props.set('tags', tags);
  }
  const walk = (n) => {
    if (n?.type === 'and') (walk(n.left), walk(n.right));
    else if (n?.type === 'cmp' && n.op === '=' && n.left.col?.id === 'prop' && 'lit' in n.right && n.right.lit !== '') props.set(n.left.col.key, n.right.lit);
    else if (n?.type === 'truthy' && n.operand.col?.id === 'prop') props.set(n.operand.col.key, true);
  };
  walk(spec.filter);
  for (const { col, value } of values) {
    for (const key of props.keys()) if (fold(key) === fold(col.key)) props.delete(key);
    if (value != null) props.set(col.key, value);
  }
  let text = '';
  for (const [key, value] of props) text = setProperty(text, key, value);
  return text;
}

// ---------- Blok kaynağı ----------

/**
 * Tanımdaki anahtarların satırlarını değiştirir ya da sona ekler; öteki satırlar, yorumlar ve anahtarın yazımı kalır.
 * @param {string} source blok içeriği
 * @param {Record<string, string>} values ör. { görünüm: 'pano', gruplar: 'a, b' }
 */
export function setSpecKeys(source, values) {
  const lines = String(source).split('\n');
  const canon = (line) => {
    const m = /^(\s*)([\p{L}_][\p{L}\p{N}_ ]*?)(\s*:)/u.exec(line);
    return m ? { head: m[0], name: specKey(m[2]) } : null;
  };
  for (const [key, value] of Object.entries(values)) {
    const want = specKey(key);
    const at = lines.findLastIndex((l) => canon(l)?.name === want);
    if (at < 0) {
      // Sondaki boş satırların önüne eklenir.
      let end = lines.length;
      while (end > 0 && !lines[end - 1].trim()) end--;
      lines.splice(end, 0, `${key}: ${value}`);
      continue;
    }
    const line = lines[at];
    const { head } = canon(line);
    const comment = /\s+#(?:\s.*)?$/.exec(line.slice(head.length).replace(/"(?:[^"\\]|\\.)*"/g, (q) => '"'.repeat(q.length)));
    lines[at] = `${head} ${value}${comment ? line.slice(head.length + comment.index) : ''}`;
  }
  return lines.join('\n');
}
export const groupsValue = (labels) => joinList(labels);

/** Metindeki ```tablo blokları (alıntı / liste içindekiler dahil). @returns {{from: number, to: number, start: number, end: number, prefix: string, source: string, empty: boolean}[]} */
export function tableBlocks(text) {
  const out = [];
  let open = null;
  let pos = 0;
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\r$/, '');
    const m = /^((?:[ \t]*>)*[ \t]*)(`{3,}|~{3,})(.*)$/.exec(line);
    if (!open) {
      if (m && !(m[2][0] === '`' && m[3].includes('`'))) {
        open = { fence: m[2], prefix: m[1], tablo: isTableLang(m[3].trim().split(/\s+/)[0].toLowerCase()), at: pos, start: pos + raw.length + 1, lines: [] };
      }
    } else if (m && m[2][0] === open.fence[0] && m[2].length >= open.fence.length && !m[3].trim()) {
      if (open.tablo) {
        const source = open.lines.join('\n');
        out.push({ from: open.at, to: pos + line.length, start: open.start, end: Math.max(pos - 1, open.start), prefix: open.prefix, source, empty: !open.lines.length });
      }
      open = null;
    } else {
      const n = open.prefix.length;
      open.lines.push(line.startsWith(open.prefix) ? line.slice(n) : line.replace(/^[\s>]+/, (s) => s.slice(Math.min(n, s.length))));
    }
    pos += raw.length + 1;
  }
  return out;
}

/**
 * Notun metnindeki bir tablo bloğunun kaynağını değiştirir.
 * @param {{pos: number} | {source: string, nth: number}} which bloğun içindeki bir konum ya da aynı kaynaklı blokların kaçıncısı
 * @param {string} next yeni kaynak
 * @returns {string | null} null: blok bulunamadı
 */
export function replaceTableBlock(text, which, next) {
  const blocks = tableBlocks(text);
  const hit = 'pos' in which ? blocks.find((b) => which.pos >= b.from && which.pos <= b.to) : blocks.filter((b) => b.source === which.source)[which.nth];
  if (!hit) return null;
  const eol = text.slice(hit.from, hit.start).endsWith('\r\n') ? '\r\n' : '\n';
  const body = next.split('\n').map((l) => hit.prefix + l).join(eol);
  const old = text.slice(hit.start, hit.end);
  return text.slice(0, hit.start) + body + (hit.empty ? eol : '') + text.slice(old.endsWith('\r') ? hit.end - 1 : hit.end);
}

// ---------- Başlangıç blokları ----------

/** Aynı başlangıç bloğunun iki dildeki yazımı; satırlar aynı sırada. */
const starter = (tr, en) => () => (lang() === 'en' ? ['```table-view', ...en, '```'] : ['```tablo', ...tr, '```']).join('\n');
const option = (view, label, detail, text) => ({
  view,
  get label() {
    return label();
  },
  get detail() {
    return detail();
  },
  get text() {
    return text();
  },
});
/** Komut paletindeki “Tablo görünümü ekle” seçenekleri (tablo: table-view.js tableStarter). */
export const VIEW_STARTERS = [
  option('liste', () => L('Liste'), () => L('satır satır notlar'), starter(
    ['kaynak: ', 'sütunlar: dosya, etiketler, değişiklik', 'sırala: değişiklik azalan', 'görünüm: liste', 'limit: 50'], // i18n-ignore
    ['source: ', 'columns: file, tags, modified', 'sort: modified descending', 'view: list', 'limit: 50'],
  )),
  option('kart', () => L('Kartlar@@görünüm'), () => L('kapak görselli kartlar'), starter(
    ['kaynak: ', 'sütunlar: dosya, etiketler, değişiklik', 'sırala: değişiklik azalan', 'görünüm: kart', 'kapak: kapak', 'limit: 50'], // i18n-ignore
    ['source: ', 'columns: file, tags, modified', 'sort: modified descending', 'view: cards', 'cover: cover', 'limit: 50'],
  )),
  option('pano', () => L('Pano (kanban)'), () => L('bir özelliğe göre sütunlar'), starter(
    ['kaynak: ', 'sütunlar: dosya, etiketler', 'görünüm: pano', 'grupla: durum', 'gruplar: yapılacak, sürüyor, bitti', 'filtre: durum var'], // i18n-ignore
    ['source: ', 'columns: file, tags', 'view: board', 'group: status', 'groups: to do, in progress, done', 'filter: status exists'],
  )),
  option('takvim', () => L('Takvim'), () => L('tarih özelliğine göre ay'), starter(
    ['kaynak: ', 'sütunlar: dosya', 'görünüm: takvim', 'tarih: tarih', 'bitiş: bitiş'], // i18n-ignore
    ['source: ', 'columns: file', 'view: calendar', 'date: date', 'end: end'],
  )),
  option('zaman', () => L('Zaman çizelgesi'), () => L('başlangıç ve bitiş tarihleri (Gantt)'), starter(
    ['kaynak: ', 'sütunlar: dosya', 'görünüm: zaman', 'tarih: tarih', 'bitiş: bitiş', 'ölçek: hafta'], // i18n-ignore
    ['source: ', 'columns: file', 'view: timeline', 'date: date', 'end: end', 'zoom: week'],
  )),
];
