// Günlük notlar ve takvim: not adından tarihi bulma, ay ızgarası, ISO hafta numarası, ay ve gün adları.
import { L, lang } from './i18n.js';

/** Arayüz dilindeki değeri bir kez hesaplar; dil (ana süreçte sonradan) değişince yeniler. @template T @param {() => T} make @returns {() => T} */
export function perLang(make) {
  let of = '';
  let value;
  return () => (of === lang() ? value : ((of = lang()), (value = make())));
}
export const monthNames = perLang(() => [L('Ocak'), L('Şubat'), L('Mart'), L('Nisan'), L('Mayıs'), L('Haziran'), L('Temmuz'), L('Ağustos'), L('Eylül'), L('Ekim'), L('Kasım'), L('Aralık')]);
export const shortMonths = perLang(() => monthNames().map((m) => m.slice(0, 3)));
/** Pazartesiden başlar. */
export const weekdayNames = perLang(() => [L('Pzt'), L('Sal'), L('Çar'), L('Per'), L('Cum'), L('Cmt'), L('Paz')]);

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
const PATTERNS = { YYYY: '(\\d{4})', YY: '(\\d{2})', MM: '(\\d{2})', M: '(\\d{1,2})', DD: '(\\d{2})', D: '(\\d{1,2})' };

/** Biçim tek bir günü belirtiyor mu (yıl, ay ve gün var)? */
export const isDayFormat = (format) => /YY/.test(format) && /M/.test(format) && /D/.test(format);

/**
 * Günlük not adı biçiminin (ör. YYYY/MM/DD) tersi: addan "YYYY-AA-GG". Uymuyorsa null.
 * @param {string} format
 * @returns {(name: string) => string | null}
 */
export function dailyParser(format) {
  if (!isDayFormat(format)) return () => null;
  const keys = [];
  const source = format
    .split(/(YYYY|YY|MM|DD|M|D)/)
    .map((part, i) => (i % 2 ? (keys.push(part[0]), PATTERNS[part]) : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  const re = new RegExp(`^${source}$`);
  return (name) => {
    const m = re.exec(name);
    if (!m) return null;
    const got = {};
    for (const [i, key] of keys.entries()) {
      const value = Number(m[i + 1]);
      if (got[key] != null && got[key] !== value && !(key === 'Y' && got[key] % 100 === value % 100)) return null;
      got[key] = key === 'Y' ? Math.max(value < 100 ? 2000 + value : value, 0) : value;
    }
    const d = new Date(Date.UTC(got.Y, got.M - 1, got.D));
    return d.getUTCMonth() === got.M - 1 && d.getUTCDate() === got.D ? iso(got.Y, got.M, got.D) : null;
  };
}

/**
 * Var olan günlük notlar: tarih -> yol.
 * @param {string[]} paths kasadaki notlar
 */
export function dailyNotes(paths, dir, format) {
  const parse = dailyParser(format);
  const out = new Map();
  const prefix = dir ? dir + '/' : '';
  for (const p of paths) {
    if (!p.startsWith(prefix) || !p.toLowerCase().endsWith('.md')) continue;
    const date = parse(p.slice(prefix.length, -3));
    if (date) out.set(date, p);
  }
  return out;
}

/** Verilen güne göre önceki (step -1) / sonraki (step 1) günlük notun tarihi. */
export function neighborDaily(dates, from, step) {
  let best = null;
  for (const d of dates) if (step < 0 ? d < from && (!best || d > best) : d > from && (!best || d < best)) best = d;
  return best;
}

/** ISO 8601 hafta numarası (pazartesi başlar; yılın ilk perşembesinin haftası 1'dir). */
export function isoWeek(date) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  return Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}

/**
 * Pazartesiyle başlayan ay ızgarası; komşu ayların günleriyle tam haftalara tamamlanır.
 * @param {number} year @param {number} month 1-12
 * @returns {{week: number, days: {date: string, day: number, inMonth: boolean}[]}[]}
 */
export function monthGrid(year, month) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: Math.ceil((lead + length) / 7) }, (_, w) => {
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.UTC(year, month - 1, 1 - lead + w * 7 + i));
      return { date: iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), day: d.getUTCDate(), inMonth: d.getUTCMonth() === month - 1 };
    });
    return { week: isoWeek(days[0].date), days };
  });
}
