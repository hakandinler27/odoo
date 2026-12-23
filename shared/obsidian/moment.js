// i18n-ignore-file: buradaki Türkçe metinler arayüz çevirisi değil, moment'in 'tr' yerel ayarıdır.
// Genel yerel ayar arayüz dilinden BAĞIMSIZDIR ve hep 'en' başlar: eklentiler dosya adlarını moment().format('MMMM')
// ve hafta numarasıyla üretir; arayüz dili değişince aynı günün notu başka bir adla aranmamalıdır.
// moment.js'in Obsidian eklentilerinde en çok kullanılan alt kümesi (bağımlılık eklememek için).
// Var: oluşturma (şimdi, Date, sayı, ISO metni, biçimli metin), format, add/subtract, startOf/endOf,
// karşılaştırmalar, diff, alıcı/ayarlayıcılar, hafta/ISO hafta, fromNow (kaba), duration (temel), locale (ay/gün adları Intl'den).
// Yok: saat dilimleri (moment-timezone), utcOffset ayarı, takvim yerelleştirmesinin ayrıntıları, çoğul kuralları, parseZone.

const UNITS = {
  y: 'year', year: 'year', years: 'year', Q: 'quarter', quarter: 'quarter', quarters: 'quarter',
  M: 'month', month: 'month', months: 'month', w: 'week', week: 'week', weeks: 'week',
  W: 'isoWeek', isoweek: 'isoWeek', isoWeek: 'isoWeek', isoweeks: 'isoWeek', isoWeeks: 'isoWeek',
  d: 'day', day: 'day', days: 'day', D: 'date', date: 'date', dates: 'date',
  h: 'hour', hour: 'hour', hours: 'hour', m: 'minute', minute: 'minute', minutes: 'minute',
  s: 'second', second: 'second', seconds: 'second', ms: 'millisecond', millisecond: 'millisecond', milliseconds: 'millisecond',
};
const unitOf = (u) => UNITS[u] ?? UNITS[String(u).toLowerCase()] ?? null;
const MS = { millisecond: 1, second: 1000, minute: 60000, hour: 3600000, day: 86400000, date: 86400000, week: 604800000, isoWeek: 604800000 };
const pad = (n, len = 2) => String(Math.abs(n)).padStart(len, '0');

let globalLocale = 'en';
const localeCache = new Map();
/** Yerel ay/gün adları (Intl'den) ve haftanın ilk günü. */
function localeData(name) {
  let data = localeCache.get(name);
  if (data) return data;
  const fmt = (opts) => {
    try {
      return new Intl.DateTimeFormat(name, { ...opts, timeZone: 'UTC' });
    } catch {
      return new Intl.DateTimeFormat('en', { ...opts, timeZone: 'UTC' });
    }
  };
  const month = (style) => Array.from({ length: 12 }, (_, i) => fmt({ month: style }).format(new Date(Date.UTC(2021, i, 1))));
  // 2021-08-01 bir pazar günüdür.
  const day = (style) => Array.from({ length: 7 }, (_, i) => fmt({ weekday: style }).format(new Date(Date.UTC(2021, 7, 1 + i))));
  let dow = /^en(-US)?$/i.test(name) ? 0 : 1;
  try {
    const info = new Intl.Locale(name);
    const first = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay;
    if (first) dow = first % 7;
  } catch {}
  const weekdaysShort = day('short');
  data = {
    months: month('long'),
    monthsShort: month('short'),
    weekdays: day('long'),
    weekdaysShort,
    weekdaysMin: weekdaysShort.map((d) => d.slice(0, 2)),
    dow,
    // moment'in kuralı: yılın ilk haftası ABD'de 1 Ocak'ı, ISO düzeninde 4 Ocak'ı içerir.
    doy: dow === 0 ? 6 : 4,
  };
  localeCache.set(name, data);
  return data;
}

const ordinal = (n, loc) => {
  if (!/^en/i.test(loc)) return n + '.';
  const v = n % 100;
  return n + (v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
};

/** Hafta numarası ve hafta yılı (dow: haftanın ilk günü, doy: moment'in "ilk hafta" kuralı). */
function weekOf(date, dow, doy) {
  const startOfYear = (year) => {
    const fwd = 7 + dow - doy;
    const fwdlw = (7 + new Date(year, 0, fwd).getDay() - dow) % 7;
    return -fwdlw + fwd - 1; // 1 Ocak'a göre ilk haftanın başlangıcı (gün)
  };
  const dayOfYear = (d) => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 1)) / 86400000) + 1;
  const weeksIn = (year) => {
    const days = new Date(year, 1, 29).getMonth() === 1 ? 366 : 365;
    return (days - startOfYear(year) + startOfYear(year + 1)) / 7;
  };
  const year = date.getFullYear();
  const week = Math.floor((dayOfYear(date) - startOfYear(year) - 1) / 7) + 1;
  if (week < 1) return { year: year - 1, week: week + weeksIn(year - 1) };
  if (week > weeksIn(year)) return { year: year + 1, week: week - weeksIn(year) };
  return { year, week };
}

const TOKEN_RE = /\[([^\]]*)\]|YYYY|YY|Qo|Q|MMMM|MMM|Mo|MM|M|DDDD|DDD|Do|DD|D|dddd|ddd|dd|do|d|E|e|ww|wo|w|WW|Wo|W|gggg|gg|GGGG|GG|HH|H|hh|h|kk|k|mm|m|ss|s|SSS|SS|S|A|a|ZZ|Z|X|x|LTS|LT|LLLL|LLL|LL|L|llll|lll|ll|l/g;
const LONG = {
  en: { LT: 'h:mm A', LTS: 'h:mm:ss A', L: 'MM/DD/YYYY', LL: 'MMMM D, YYYY', LLL: 'MMMM D, YYYY h:mm A', LLLL: 'dddd, MMMM D, YYYY h:mm A' },
  other: { LT: 'HH:mm', LTS: 'HH:mm:ss', L: 'DD.MM.YYYY', LL: 'D MMMM YYYY', LLL: 'D MMMM YYYY HH:mm', LLLL: 'dddd, D MMMM YYYY HH:mm' },
};
const longFormat = (token, loc) => {
  const table = /^en/i.test(loc) ? LONG.en : LONG.other;
  const upper = token.toUpperCase();
  const out = table[upper];
  return token === upper ? out : out.replace(/MMMM/g, 'MMM').replace(/dddd/g, 'ddd').replace(/MM|DD/g, (m) => m[0]);
};

const PARSE = {
  YYYY: ['(\\d{4})', (p, v) => (p.y = +v)], YY: ['(\\d{2})', (p, v) => (p.y = 2000 + +v)],
  MM: ['(\\d{2})', (p, v) => (p.M = +v - 1)], M: ['(\\d{1,2})', (p, v) => (p.M = +v - 1)],
  DD: ['(\\d{2})', (p, v) => (p.D = +v)], D: ['(\\d{1,2})', (p, v) => (p.D = +v)], Do: ['(\\d{1,2})(?:st|nd|rd|th|\\.)?', (p, v) => (p.D = +v)],
  HH: ['(\\d{2})', (p, v) => (p.h = +v)], H: ['(\\d{1,2})', (p, v) => (p.h = +v)],
  hh: ['(\\d{2})', (p, v) => (p.h = +v)], h: ['(\\d{1,2})', (p, v) => (p.h = +v)],
  mm: ['(\\d{2})', (p, v) => (p.m = +v)], m: ['(\\d{1,2})', (p, v) => (p.m = +v)],
  ss: ['(\\d{2})', (p, v) => (p.s = +v)], s: ['(\\d{1,2})', (p, v) => (p.s = +v)],
  SSS: ['(\\d{3})', (p, v) => (p.ms = +v)],
  A: ['([AaPp][Mm])', (p, v) => (p.pm = /p/i.test(v))], a: ['([AaPp][Mm])', (p, v) => (p.pm = /p/i.test(v))],
  X: ['(-?\\d+(?:\\.\\d+)?)', (p, v) => (p.ts = +v * 1000)], x: ['(-?\\d+)', (p, v) => (p.ts = +v)],
  Z: ['(Z|[+-]\\d{2}:?\\d{2})', (p, v) => (p.off = v)], ZZ: ['(Z|[+-]\\d{2}:?\\d{2})', (p, v) => (p.off = v)],
};
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Biçimli metni tarihe çevirir (geçersizse Invalid Date). */
function parseWith(input, format, loc, strict) {
  const data = localeData(loc);
  const setters = [];
  const names = (list, key) => {
    setters.push((p, v) => {
      const at = list.findIndex((n) => n.toLowerCase() === v.toLowerCase());
      if (key && at >= 0) p[key] = at;
    });
    return '(' + [...list].sort((a, b) => b.length - a.length).map(escapeRe).join('|') + ')';
  };
  const src = format.replace(TOKEN_RE, (token, literal) => {
    if (literal != null) return escapeRe(literal).replace(/\\?[()]/g, (m) => m); // sabit metin
    if (token === 'MMMM') return names(data.months, 'M');
    if (token === 'MMM') return names(data.monthsShort, 'M');
    if (token === 'dddd') return names(data.weekdays, null);
    if (token === 'ddd') return names(data.weekdaysShort, null);
    if (token === 'dd') return names(data.weekdaysMin, null);
    const rule = PARSE[token];
    if (!rule) return escapeRe(token);
    setters.push(rule[1]);
    return rule[0];
  });
  // Biçimdeki sabit karakterler (ayraçlar) TOKEN_RE dışında kalır; onları da kaçır.
  const safe = src.replace(/(\((?:\?:)?[^)]*\)\??)|([.*+?^${}|[\]\\/])/g, (m, group) => (group ? group : '\\' + m));
  let match;
  try {
    match = new RegExp('^\\s*' + safe + (strict ? '\\s*$' : ''), 'i').exec(String(input));
  } catch {
    match = null;
  }
  if (!match) return new Date(NaN);
  const p = { y: new Date().getFullYear(), M: 0, D: 1, h: 0, m: 0, s: 0, ms: 0 };
  setters.forEach((set, i) => set(p, match[i + 1]));
  if (p.ts != null) return new Date(p.ts);
  if (p.pm != null) p.h = (p.h % 12) + (p.pm ? 12 : 0);
  if (p.M < 0 || p.M > 11 || p.D < 1 || p.D > new Date(p.y, p.M + 1, 0).getDate() || p.h > 24 || p.m > 59 || p.s > 59) return new Date(NaN);
  if (p.off != null) {
    const off = p.off === 'Z' ? 0 : (p.off[0] === '-' ? -1 : 1) * (+p.off.slice(1, 3) * 60 + +p.off.slice(-2));
    return new Date(Date.UTC(p.y, p.M, p.D, p.h, p.m, p.s, p.ms) - off * 60000);
  }
  return new Date(p.y, p.M, p.D, p.h, p.m, p.s, p.ms);
}

const ISO_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,3})\d*)?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/;
function parseIso(input) {
  const s = String(input).trim();
  const m = ISO_RE.exec(s);
  if (!m) {
    const w = /^(\d{4})-W(\d{2})(?:-(\d))?$/.exec(s); // ISO hafta tarihi
    if (w) {
      const jan4 = new Date(+w[1], 0, 4);
      const monday = new Date(+w[1], 0, 4 - ((jan4.getDay() + 6) % 7) + (+w[2] - 1) * 7 + (+(w[3] ?? 1) - 1));
      return monday;
    }
    const t = Date.parse(s);
    return new Date(Number.isNaN(t) ? NaN : t);
  }
  const [y, M, D, h, mi, sec, ms] = [+m[1], +m[2] - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), +((m[7] ?? '0').padEnd(3, '0'))];
  if (M > 11 || D < 1 || D > new Date(y, M + 1, 0).getDate() || h > 24 || mi > 59 || sec > 59) return new Date(NaN);
  if (m[8]) {
    const off = m[8] === 'Z' ? 0 : (m[8][0] === '-' ? -1 : 1) * (+m[8].slice(1, 3) * 60 + +(m[8].replace(':', '').slice(3, 5) || 0));
    return new Date(Date.UTC(y, M, D, h, mi, sec, ms) - off * 60000);
  }
  return new Date(y, M, D, h, mi, sec, ms);
}

class Moment {
  constructor(date, locale = globalLocale, utc = false) {
    this._d = date;
    this._locale = locale;
    this._isUTC = utc;
    this._isAMomentObject = true;
  }
  // UTC kipinde alanlar UTC'ye göre okunur: yerel alıcıları kullanabilmek için tarih kaydırılır.
  _view() {
    return this._isUTC ? new Date(this._d.getTime() + this._d.getTimezoneOffset() * 60000) : this._d;
  }
  _fromView(v) {
    this._d = this._isUTC ? new Date(v.getTime() - v.getTimezoneOffset() * 60000) : v;
    return this;
  }
  clone() {
    return new Moment(new Date(this._d.getTime()), this._locale, this._isUTC);
  }
  isValid() {
    return !Number.isNaN(this._d.getTime());
  }
  valueOf() {
    return this._d.getTime();
  }
  unix() {
    return Math.floor(this._d.getTime() / 1000);
  }
  toDate() {
    return new Date(this._d.getTime());
  }
  toISOString() {
    return this.isValid() ? this._d.toISOString() : null;
  }
  toJSON() {
    return this.toISOString();
  }
  toString() {
    return this.format('ddd MMM DD YYYY HH:mm:ss [GMT]ZZ');
  }
  utc() {
    this._isUTC = true;
    return this;
  }
  local() {
    this._isUTC = false;
    return this;
  }
  utcOffset() {
    return this._isUTC ? 0 : -this._d.getTimezoneOffset();
  }
  locale(name) {
    if (name === undefined) return this._locale;
    this._locale = String(name);
    return this;
  }
  localeData() {
    return localeApi(this._locale);
  }
  get(unit) {
    const u = unitOf(unit);
    const d = this._view();
    switch (u) {
      case 'year': return d.getFullYear();
      case 'quarter': return Math.floor(d.getMonth() / 3) + 1;
      case 'month': return d.getMonth();
      case 'week': return weekOf(d, localeData(this._locale).dow, localeData(this._locale).doy).week;
      case 'isoWeek': return weekOf(d, 1, 4).week;
      case 'date': return d.getDate();
      case 'day': return d.getDay();
      case 'hour': return d.getHours();
      case 'minute': return d.getMinutes();
      case 'second': return d.getSeconds();
      case 'millisecond': return d.getMilliseconds();
      default: return NaN;
    }
  }
  set(unit, value) {
    if (unit && typeof unit === 'object') {
      for (const [k, v] of Object.entries(unit)) this.set(k, v);
      return this;
    }
    const u = unitOf(unit);
    const d = new Date(this._view().getTime());
    const n = Number(value);
    switch (u) {
      case 'year': d.setFullYear(n); break;
      case 'quarter': d.setMonth((n - 1) * 3 + (d.getMonth() % 3)); break;
      case 'month': {
        const day = d.getDate();
        d.setDate(1);
        d.setMonth(n);
        d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
        break;
      }
      case 'week': d.setDate(d.getDate() + (n - this.get('week')) * 7); break;
      case 'isoWeek': d.setDate(d.getDate() + (n - this.get('isoWeek')) * 7); break;
      case 'date': d.setDate(n); break;
      case 'day': d.setDate(d.getDate() + (n - d.getDay())); break;
      case 'hour': d.setHours(n); break;
      case 'minute': d.setMinutes(n); break;
      case 'second': d.setSeconds(n); break;
      case 'millisecond': d.setMilliseconds(n); break;
    }
    return this._fromView(d);
  }
  add(amount, unit) {
    if (amount && typeof amount === 'object' && !(amount instanceof Duration)) {
      for (const [k, v] of Object.entries(amount)) this.add(v, k);
      return this;
    }
    if (amount instanceof Duration) return this._fromTime(this._d.getTime() + amount.asMilliseconds());
    if (typeof amount === 'string' && typeof unit === 'number') [amount, unit] = [unit, amount];
    const u = unitOf(unit ?? 'ms');
    const n = Number(amount);
    if (!u || !Number.isFinite(n)) return this;
    if (u === 'year') return this.set('month', this.get('month') + n * 12);
    if (u === 'quarter') return this.set('month', this.get('month') + n * 3);
    if (u === 'month') return this.set('month', this.get('month') + n);
    if (u === 'day' || u === 'date' || u === 'week' || u === 'isoWeek') {
      // Gün eklerken yaz saati geçişinde saat kaymasın diye takvim günü üzerinden gidilir.
      const d = new Date(this._view().getTime());
      d.setDate(d.getDate() + Math.trunc(n * (u === 'week' || u === 'isoWeek' ? 7 : 1)));
      return this._fromView(d);
    }
    return this._fromTime(this._d.getTime() + n * MS[u]);
  }
  _fromTime(t) {
    this._d = new Date(t);
    return this;
  }
  subtract(amount, unit) {
    if (amount && typeof amount === 'object' && !(amount instanceof Duration)) {
      for (const [k, v] of Object.entries(amount)) this.add(-v, k);
      return this;
    }
    if (amount instanceof Duration) return this._fromTime(this._d.getTime() - amount.asMilliseconds());
    if (typeof amount === 'string' && typeof unit === 'number') [amount, unit] = [unit, amount];
    return this.add(-Number(amount), unit);
  }
  startOf(unit) {
    const u = unitOf(unit);
    const d = new Date(this._view().getTime());
    switch (u) {
      case 'year': d.setMonth(0, 1); d.setHours(0, 0, 0, 0); break;
      case 'quarter': d.setMonth(Math.floor(d.getMonth() / 3) * 3, 1); d.setHours(0, 0, 0, 0); break;
      case 'month': d.setDate(1); d.setHours(0, 0, 0, 0); break;
      case 'week': d.setDate(d.getDate() - ((d.getDay() - localeData(this._locale).dow + 7) % 7)); d.setHours(0, 0, 0, 0); break;
      case 'isoWeek': d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); d.setHours(0, 0, 0, 0); break;
      case 'day': case 'date': d.setHours(0, 0, 0, 0); break;
      case 'hour': d.setMinutes(0, 0, 0); break;
      case 'minute': d.setSeconds(0, 0); break;
      case 'second': d.setMilliseconds(0); break;
    }
    return this._fromView(d);
  }
  endOf(unit) {
    const u = unitOf(unit);
    if (!u || u === 'millisecond') return this;
    return this.startOf(u).add(1, u === 'date' ? 'day' : u).subtract(1, 'ms');
  }
  _cmp(other, unit) {
    const o = moment(other);
    if (!unit || unitOf(unit) === 'millisecond') return [this.valueOf(), this.valueOf(), o.valueOf()];
    return [this.clone().startOf(unit).valueOf(), this.clone().endOf(unit).valueOf(), o.valueOf()];
  }
  isBefore(other, unit) {
    const [, end, o] = this._cmp(other, unit);
    return end < o;
  }
  isAfter(other, unit) {
    const [start, , o] = this._cmp(other, unit);
    return start > o;
  }
  isSame(other, unit) {
    const [start, end, o] = this._cmp(other, unit);
    return start <= o && o <= end;
  }
  isSameOrBefore(other, unit) {
    return this.isSame(other, unit) || this.isBefore(other, unit);
  }
  isSameOrAfter(other, unit) {
    return this.isSame(other, unit) || this.isAfter(other, unit);
  }
  isBetween(a, b, unit, inclusivity = '()') {
    const lo = inclusivity[0] === '[' ? this.isSameOrAfter(a, unit) : this.isAfter(a, unit);
    const hi = inclusivity[1] === ']' ? this.isSameOrBefore(b, unit) : this.isBefore(b, unit);
    return lo && hi;
  }
  diff(other, unit = 'ms', precise = false) {
    const o = moment(other);
    const u = unitOf(unit) ?? 'millisecond';
    let out;
    if (u === 'year' || u === 'quarter' || u === 'month') {
      const a = this._view();
      const b = o._view();
      let months = (a.getFullYear() - b.getFullYear()) * 12 + (a.getMonth() - b.getMonth());
      // Ayın içindeki kesir: b'ye `months` ay eklenince a'ya ne kadar kalıyor.
      const anchor = o.clone().add(months, 'month').valueOf();
      const next = o.clone().add(months + (this.valueOf() < anchor ? -1 : 1), 'month').valueOf();
      months += this.valueOf() < anchor ? -(this.valueOf() - anchor) / (next - anchor) : (this.valueOf() - anchor) / (next - anchor);
      out = u === 'year' ? months / 12 : u === 'quarter' ? months / 3 : months;
    } else {
      let delta = this.valueOf() - o.valueOf();
      // Gün ve hafta farkı yaz saati geçişlerinden etkilenmesin.
      if (u === 'day' || u === 'date' || u === 'week' || u === 'isoWeek') delta -= (this.utcOffset() - o.utcOffset()) * -60000;
      out = delta / MS[u];
    }
    return precise ? out : out < 0 ? Math.ceil(out) || 0 : Math.floor(out);
  }
  format(fmt) {
    if (!this.isValid()) return 'Invalid date';
    const loc = this._locale;
    const data = localeData(loc);
    const d = this._view();
    const off = this.utcOffset();
    const zone = (sep) => (off < 0 ? '-' : '+') + pad(Math.floor(Math.abs(off) / 60)) + sep + pad(Math.abs(off) % 60);
    let f = fmt ?? 'YYYY-MM-DDTHH:mm:ssZ';
    // Yerel uzun biçimler (L, LL, LT ...) önce açılır.
    f = f.replace(/\[[^\]]*\]|LTS|LT|LLLL|LLL|LL|L|llll|lll|ll|l/g, (t) => (t[0] === '[' ? t : longFormat(t, loc)));
    const week = () => weekOf(d, data.dow, data.doy);
    const iso = () => weekOf(d, 1, 4);
    const doy = () => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 1)) / 86400000) + 1;
    const h12 = d.getHours() % 12 || 12;
    return f.replace(TOKEN_RE, (token, literal) => {
      if (literal != null) return literal;
      switch (token) {
        case 'YYYY': return pad(d.getFullYear(), 4);
        case 'YY': return pad(d.getFullYear() % 100);
        case 'Q': return String(Math.floor(d.getMonth() / 3) + 1);
        case 'Qo': return ordinal(Math.floor(d.getMonth() / 3) + 1, loc);
        case 'MMMM': return data.months[d.getMonth()];
        case 'MMM': return data.monthsShort[d.getMonth()];
        case 'MM': return pad(d.getMonth() + 1);
        case 'Mo': return ordinal(d.getMonth() + 1, loc);
        case 'M': return String(d.getMonth() + 1);
        case 'DDDD': return pad(doy(), 3);
        case 'DDD': return String(doy());
        case 'Do': return ordinal(d.getDate(), loc);
        case 'DD': return pad(d.getDate());
        case 'D': return String(d.getDate());
        case 'dddd': return data.weekdays[d.getDay()];
        case 'ddd': return data.weekdaysShort[d.getDay()];
        case 'dd': return data.weekdaysMin[d.getDay()];
        case 'do': return ordinal(d.getDay(), loc);
        case 'd': return String(d.getDay());
        case 'E': return String(d.getDay() || 7);
        case 'e': return String((d.getDay() - data.dow + 7) % 7);
        case 'ww': return pad(week().week);
        case 'wo': return ordinal(week().week, loc);
        case 'w': return String(week().week);
        case 'WW': return pad(iso().week);
        case 'Wo': return ordinal(iso().week, loc);
        case 'W': return String(iso().week);
        case 'gggg': return String(week().year);
        case 'gg': return pad(week().year % 100);
        case 'GGGG': return String(iso().year);
        case 'GG': return pad(iso().year % 100);
        case 'HH': return pad(d.getHours());
        case 'H': return String(d.getHours());
        case 'hh': return pad(h12);
        case 'h': return String(h12);
        case 'kk': return pad(d.getHours() || 24);
        case 'k': return String(d.getHours() || 24);
        case 'mm': return pad(d.getMinutes());
        case 'm': return String(d.getMinutes());
        case 'ss': return pad(d.getSeconds());
        case 's': return String(d.getSeconds());
        case 'SSS': return pad(d.getMilliseconds(), 3);
        case 'SS': return pad(Math.floor(d.getMilliseconds() / 10));
        case 'S': return String(Math.floor(d.getMilliseconds() / 100));
        case 'A': return d.getHours() < 12 ? 'AM' : 'PM';
        case 'a': return d.getHours() < 12 ? 'am' : 'pm';
        case 'Z': return zone(':');
        case 'ZZ': return zone('');
        case 'X': return String(Math.floor(this._d.getTime() / 1000));
        case 'x': return String(this._d.getTime());
        default: return token;
      }
    });
  }
  daysInMonth() {
    const d = this._view();
    return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  }
  dayOfYear(value) {
    const d = this._view();
    const cur = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 1)) / 86400000) + 1;
    return value === undefined ? cur : this.add(value - cur, 'day');
  }
  weekday(value) {
    const cur = (this.get('day') - localeData(this._locale).dow + 7) % 7;
    return value === undefined ? cur : this.add(value - cur, 'day');
  }
  isoWeekday(value) {
    const cur = this.get('day') || 7;
    return value === undefined ? cur : this.add(value - cur, 'day');
  }
  weekYear() {
    return weekOf(this._view(), localeData(this._locale).dow, localeData(this._locale).doy).year;
  }
  isoWeekYear() {
    return weekOf(this._view(), 1, 4).year;
  }
  isLeapYear() {
    const y = this.get('year');
    return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  }
  from(other, withoutSuffix = false) {
    return new Duration(this.valueOf() - moment(other).valueOf()).humanize(!withoutSuffix, this._locale);
  }
  fromNow(withoutSuffix = false) {
    return this.from(Date.now(), withoutSuffix);
  }
  to(other, withoutSuffix = false) {
    return moment(other).locale(this._locale).from(this, withoutSuffix);
  }
  toNow(withoutSuffix = false) {
    return this.to(Date.now(), withoutSuffix);
  }
  calendar() {
    const days = this.clone().startOf('day').diff(moment().startOf('day'), 'day');
    const tr = /^tr/i.test(this._locale);
    const time = this.format('LT');
    if (days === 0) return (tr ? 'bugün saat ' : 'Today at ') + time;
    if (days === 1) return (tr ? 'yarın saat ' : 'Tomorrow at ') + time;
    if (days === -1) return (tr ? 'dün ' : 'Yesterday at ') + time;
    return this.format('L');
  }
  toObject() {
    const d = this._view();
    return { years: d.getFullYear(), months: d.getMonth(), date: d.getDate(), hours: d.getHours(), minutes: d.getMinutes(), seconds: d.getSeconds(), milliseconds: d.getMilliseconds() };
  }
  toArray() {
    const d = this._view();
    return [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()];
  }
}
// year(), month(), ... alıcı/ayarlayıcıları (tekil ve çoğul adlarla).
for (const [name, unit] of Object.entries({
  year: 'year', years: 'year', quarter: 'quarter', quarters: 'quarter', month: 'month', months: 'month',
  week: 'week', weeks: 'week', isoWeek: 'isoWeek', isoWeeks: 'isoWeek', date: 'date', dates: 'date', day: 'day', days: 'day',
  hour: 'hour', hours: 'hour', minute: 'minute', minutes: 'minute', second: 'second', seconds: 'second',
  millisecond: 'millisecond', milliseconds: 'millisecond',
})) {
  Moment.prototype[name] = function (value) {
    return value === undefined ? this.get(unit) : this.set(unit, value);
  };
}

const HUMAN = {
  en: { s: 'a few seconds', m: 'a minute', mm: '%d minutes', h: 'an hour', hh: '%d hours', d: 'a day', dd: '%d days', M: 'a month', MM: '%d months', y: 'a year', yy: '%d years', future: 'in %s', past: '%s ago' },
  tr: { s: 'birkaç saniye', m: 'bir dakika', mm: '%d dakika', h: 'bir saat', hh: '%d saat', d: 'bir gün', dd: '%d gün', M: 'bir ay', MM: '%d ay', y: 'bir yıl', yy: '%d yıl', future: '%s sonra', past: '%s önce' },
};

class Duration {
  constructor(ms) {
    this._ms = Number(ms) || 0;
  }
  asMilliseconds() { return this._ms; }
  asSeconds() { return this._ms / 1000; }
  asMinutes() { return this._ms / 60000; }
  asHours() { return this._ms / 3600000; }
  asDays() { return this._ms / 86400000; }
  asWeeks() { return this._ms / 604800000; }
  asMonths() { return this._ms / (86400000 * 30.436875); }
  asYears() { return this._ms / (86400000 * 365.2425); }
  as(unit) {
    const u = unitOf(unit);
    return u === 'year' ? this.asYears() : u === 'month' ? this.asMonths() : this._ms / (MS[u] ?? 1);
  }
  milliseconds() { return Math.trunc(this._ms % 1000); }
  seconds() { return Math.trunc(this._ms / 1000) % 60; }
  minutes() { return Math.trunc(this._ms / 60000) % 60; }
  hours() { return Math.trunc(this._ms / 3600000) % 24; }
  days() { return Math.trunc(this._ms / 86400000); }
  valueOf() { return this._ms; }
  add(n, unit) { this._ms += duration(n, unit)._ms; return this; }
  subtract(n, unit) { this._ms -= duration(n, unit)._ms; return this; }
  humanize(withSuffix = false, locale = globalLocale) {
    const t = /^tr/i.test(locale) ? HUMAN.tr : HUMAN.en;
    const abs = Math.abs(this._ms);
    const [s, m, h, d] = [abs / 1000, abs / 60000, abs / 3600000, abs / 86400000].map(Math.round);
    const text =
      s < 45 ? t.s : s < 90 ? t.m : m < 45 ? t.mm.replace('%d', m) : m < 90 ? t.h : h < 22 ? t.hh.replace('%d', h) : h < 36 ? t.d
      : d < 26 ? t.dd.replace('%d', d) : d < 46 ? t.M : d < 320 ? t.MM.replace('%d', Math.round(d / 30.4)) : d < 548 ? t.y : t.yy.replace('%d', Math.round(d / 365));
    return withSuffix ? (this._ms > 0 ? t.future : t.past).replace('%s', text) : text;
  }
  toISOString() {
    const s = Math.abs(this._ms) / 1000;
    return (this._ms < 0 ? '-' : '') + `P${Math.floor(s / 86400)}DT${Math.floor((s % 86400) / 3600)}H${Math.floor((s % 3600) / 60)}M${+(s % 60).toFixed(3)}S`;
  }
}

function duration(value, unit) {
  if (value instanceof Duration) return new Duration(value._ms);
  if (value && typeof value === 'object') {
    let ms = 0;
    for (const [k, v] of Object.entries(value)) ms += duration(v, k)._ms;
    return new Duration(ms);
  }
  const u = unitOf(unit ?? 'ms') ?? 'millisecond';
  const n = Number(value) || 0;
  const per = u === 'year' ? 86400000 * 365 : u === 'quarter' ? 86400000 * 91 : u === 'month' ? 86400000 * 30 : MS[u];
  return new Duration(n * per);
}

function localeApi(name) {
  const data = localeData(name);
  return {
    months: () => [...data.months],
    monthsShort: () => [...data.monthsShort],
    weekdays: () => [...data.weekdays],
    weekdaysShort: () => [...data.weekdaysShort],
    weekdaysMin: () => [...data.weekdaysMin],
    firstDayOfWeek: () => data.dow,
    longDateFormat: (key) => longFormat(key, name),
  };
}

/**
 * @param {any} [input] Date, sayı (ms), ISO metni, moment ya da [yıl, ay, gün...] dizisi; boşsa şimdi
 * @param {string | string[]} [format] biçimli metin için kalıp(lar)
 * @param {boolean | string} [strict] doğruysa metin kalıba tam uymalıdır
 */
export function moment(input, format, strict) {
  const isStrict = strict === true || (typeof format !== 'string' && !Array.isArray(format) && format === true);
  if (input instanceof Moment) return input.clone();
  if (input === undefined) return new Moment(new Date());
  if (input === null) return new Moment(new Date(NaN));
  if (input instanceof Date) return new Moment(new Date(input.getTime()));
  if (typeof input === 'number') return new Moment(new Date(input));
  if (Array.isArray(input)) return new Moment(new Date(input[0] ?? 1970, input[1] ?? 0, input[2] ?? 1, input[3] ?? 0, input[4] ?? 0, input[5] ?? 0, input[6] ?? 0));
  if (typeof input === 'object') {
    const o = input;
    const now = new Date();
    return new Moment(new Date(o.year ?? o.years ?? o.y ?? now.getFullYear(), o.month ?? o.months ?? o.M ?? 0, o.date ?? o.day ?? o.days ?? o.D ?? o.d ?? 1,
      o.hour ?? o.hours ?? o.h ?? 0, o.minute ?? o.minutes ?? o.m ?? 0, o.second ?? o.seconds ?? o.s ?? 0, o.millisecond ?? o.milliseconds ?? o.ms ?? 0));
  }
  const locale = typeof strict === 'string' ? strict : globalLocale;
  if (typeof format === 'string' || Array.isArray(format)) {
    for (const f of Array.isArray(format) ? format : [format]) {
      const d = f === moment.ISO_8601 ? parseIso(input) : parseWith(String(input), f, locale, isStrict);
      if (!Number.isNaN(d.getTime())) return new Moment(d, locale);
    }
    return new Moment(new Date(NaN), locale);
  }
  return new Moment(parseIso(input));
}
moment.ISO_8601 = '\u0000ISO_8601';
moment.isMoment = (value) => value instanceof Moment;
moment.isDuration = (value) => value instanceof Duration;
moment.isDate = (value) => value instanceof Date;
moment.unix = (seconds) => new Moment(new Date(Number(seconds) * 1000));
moment.utc = (...args) => moment(...args).utc();
moment.now = () => Date.now();
moment.duration = duration;
moment.locale = (name) => {
  if (typeof name === 'string' && name) globalLocale = name;
  return globalLocale;
};
moment.locales = () => [globalLocale];
moment.localeData = (name) => localeApi(name ?? globalLocale);
moment.months = () => localeApi(globalLocale).months();
moment.monthsShort = () => localeApi(globalLocale).monthsShort();
moment.weekdays = () => localeApi(globalLocale).weekdays();
moment.weekdaysShort = () => localeApi(globalLocale).weekdaysShort();
moment.weekdaysMin = () => localeApi(globalLocale).weekdaysMin();
moment.max = (...ms) => ms.flat().map((m) => moment(m)).reduce((a, b) => (b.valueOf() > a.valueOf() ? b : a));
moment.min = (...ms) => ms.flat().map((m) => moment(m)).reduce((a, b) => (b.valueOf() < a.valueOf() ? b : a));
moment.normalizeUnits = (u) => unitOf(u);
moment.fn = Moment.prototype;
moment.version = '2.29.4-defter-subset';
moment.defaultFormat = 'YYYY-MM-DDTHH:mm:ssZ';
