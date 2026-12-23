// Aralıklı tekrar zamanlaması: FSRS-6 (Free Spaced Repetition Scheduler), yan etkisiz.
// Bellek modeli iki sayı tutar: kararlılık (S: hatırlama olasılığının %90'a indiği gün sayısı) ve zorluk (D: 1-10).
// Notlar: 1 tekrar, 2 zor, 3 iyi, 4 kolay.
import { L, lang } from './i18n.js';

export const AGAIN = 1;
export const HARD = 2;
export const GOOD = 3;
export const EASY = 4;

/** FSRS-6'nın yayımlanmış varsayılan ağırlıkları. */
export const WEIGHTS = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014,
  1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];
const W = WEIGHTS;
const DECAY = -W[20];
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1;
const MIN_S = 0.001;
const MAX_DAYS = 36500;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const round = (v) => Math.round(v * 1e4) / 1e4;

/** `days` gün sonra hatırlama olasılığı (0-1). */
export const retrievability = (s, days) => Math.pow(1 + (FACTOR * Math.max(days, 0)) / s, DECAY);

/** Hatırlama olasılığı `retention`a ineceği gün sayısı (en az 1). */
export const intervalFor = (s, retention = 0.9) =>
  clamp(Math.round((s / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1)), 1, MAX_DAYS);

const initialDifficulty = (g) => W[4] - Math.exp((g - 1) * W[5]) + 1;

/**
 * Bir yanıttan sonraki bellek durumu.
 * @param {{s: number, d: number} | null} prev ilk yanıtta null
 * @param {number} grade 1-4
 * @param {number} days önceki yanıttan bu yana geçen gün (aynı gün: 0)
 * @returns {{s: number, d: number}}
 */
export function nextMemory(prev, grade, days) {
  if (!prev) return { s: Math.max(W[grade - 1], MIN_S), d: clamp(initialDifficulty(grade), 1, 10) };
  const { s, d } = prev;
  // Zorluk: not kadar kayar (10'a yaklaştıkça yavaşlar), sonra "kolay"ın başlangıç zorluğuna hafifçe çekilir.
  const moved = d + (-W[6] * (grade - 3) * (10 - d)) / 9;
  const nd = clamp(W[7] * initialDifficulty(EASY) + (1 - W[7]) * moved, 1, 10);
  let ns;
  if (days < 1) {
    let inc = Math.exp(W[17] * (grade - 3 + W[18])) * Math.pow(s, -W[19]);
    if (grade >= HARD) inc = Math.max(inc, 1);
    ns = s * inc;
  } else {
    const r = retrievability(s, days);
    if (grade === AGAIN) {
      const lapse = W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]);
      ns = Math.min(lapse, s / Math.exp(W[17] * W[18]));
    } else {
      const bonus = grade === HARD ? W[15] : grade === EASY ? W[16] : 1;
      ns = s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * bonus);
    }
  }
  return { s: clamp(ns, MIN_S, MAX_DAYS), d: nd };
}

// ---------- Kart durumu ----------

/** Gün gece 4'te döner: gece yarısından sonra çalışılan kartlar önceki güne sayılır. */
export const DAY_START_HOUR = 4;
const MINUTE = 60_000;
/** Öğrenme adımları (dakika): yeni kart 1 dk, sonra 10 dk; unutulan kart 10 dk. */
const LEARN_STEPS = [1, 10];
const RELEARN_STEPS = [10];
const two = (n) => String(n).padStart(2, '0');

/** Anın ait olduğu gün, yerel saate göre: "2026-12-22". */
export function dayOf(ms) {
  const d = new Date(ms);
  d.setHours(d.getHours() - DAY_START_HOUR);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
const dayNumber = (day) => Math.round(Date.parse(day + 'T00:00:00Z') / 86_400_000);
/** İki gün arasındaki fark (b - a). */
export const dayDiff = (a, b) => dayNumber(b) - dayNumber(a);
export const addDays = (day, n) => new Date((dayNumber(day) + n) * 86_400_000).toISOString().slice(0, 10);

/**
 * Kartın kayıtlı durumu. `due`: tekrar aşamasında gün ("2026-12-30"), öğrenme aşamasında an (ISO).
 * @typedef {{ st: 'learn' | 'review' | 'relearn', step: number, s: number, d: number, due: string, last: string,
 *   first: string, n: number, lapses: number }} CardState
 */

/** @param {CardState | undefined | null} c */
export const isLearning = (c) => !!c && c.st !== 'review';

/** Kart şimdi sorulabilir mi? (yeni kart: evet) */
export const isDue = (c, now) => !c || (isLearning(c) ? Date.parse(c.due) <= now : c.due <= dayOf(now));

/**
 * Aynı gün eklenen kartlar hep aynı güne yığılmasın diye aralığa en çok ±%5, `seed`e bağlı (yinelenebilir) oynama.
 * Oran bütün notlar için aynıdır; böylece aralıkların sırası (zor ≤ iyi < kolay) bozulmaz.
 */
function fuzz(days, seed) {
  if (!seed) return days;
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return Math.min(MAX_DAYS, Math.round(days * (1 + 0.05 * (((h >>> 0) / 0xffffffff) * 2 - 1))));
}

/**
 * Yanıtı uygular ve kartın yeni durumunu döndürür (girdiyi değiştirmez).
 * @param {CardState | null | undefined} card yeni kartta null
 * @param {number} grade 1-4
 * @param {number} now epoch ms
 * @param {{retention?: number, seed?: string}} [opts] seed: kart anahtarı (aralık oynaması için)
 * @returns {CardState}
 */
export function schedule(card, grade, now, { retention = 0.9, seed = '' } = {}) {
  if (![AGAIN, HARD, GOOD, EASY].includes(grade)) throw new Error(L`Geçersiz not: ${grade}`);
  const today = dayOf(now);
  const days = card ? Math.max(0, dayDiff(dayOf(Date.parse(card.last)), today)) : 0;
  const prev = card ? { s: card.s, d: card.d } : null;
  const mem = nextMemory(prev, grade, days);
  const reviewing = card?.st === 'review';
  const base = {
    s: round(mem.s),
    d: round(mem.d),
    last: new Date(now).toISOString(),
    first: card?.first ?? today,
    n: (card?.n ?? 0) + 1,
    lapses: (card?.lapses ?? 0) + (reviewing && grade === AGAIN ? 1 : 0),
  };
  const learn = (st, step, minutes) => ({ st, step, ...base, due: new Date(now + minutes * MINUTE).toISOString() });
  const review = () => {
    // Aralıklar notla birlikte artar: zor ≤ iyi < kolay.
    const raw = (g) => intervalFor(nextMemory(prev, g, days).s, retention);
    const mix = (n) => fuzz(n, seed && `${seed}|${base.n}`);
    let n;
    if (reviewing) {
      const good = Math.max(raw(GOOD), raw(HARD) + 1);
      const easy = Math.max(raw(EASY), good + 1);
      n = grade === HARD ? Math.min(raw(HARD), good) : grade === GOOD ? good : easy;
    } else n = grade === EASY ? Math.max(raw(EASY), raw(GOOD) + 1) : raw(grade);
    return { st: 'review', step: 0, ...base, due: addDays(today, mix(n)) };
  };
  if (reviewing) return grade === AGAIN ? learn('relearn', 0, RELEARN_STEPS[0]) : review();

  const st = card?.st ?? 'learn';
  const steps = st === 'relearn' ? RELEARN_STEPS : LEARN_STEPS;
  const step = Math.min(card?.step ?? 0, steps.length - 1);
  if (grade === AGAIN) return learn(st, 0, steps[0]);
  if (grade === HARD) return learn(st, step, step === 0 && steps.length > 1 ? Math.round((steps[0] + steps[1]) / 2) : Math.round(steps[step] * 1.5));
  if (grade === GOOD && step + 1 < steps.length) return learn(st, step + 1, steps[step + 1]);
  return review();
}

/** Yanıttan sonra kartın ne zaman geleceği, arayüz dilinde kısa metin: "10 dk", "4 gün", "2,5 ay". */
export function describeDue(card, now) {
  if (isLearning(card)) {
    const min = Math.max(1, Math.round((Date.parse(card.due) - now) / MINUTE));
    return min < 60 ? L`${min} dk@@kart` : L`${Math.round(min / 60)} sa@@kart`;
  }
  const n = Math.max(1, dayDiff(dayOf(now), card.due));
  const dec = (v) => String(Math.round(v * 10) / 10).replace('.', lang() === 'tr' ? ',' : '.');
  return n < 31 ? L`${n} gün@@kart` : n < 365 ? L`${dec(n / 30.4)} ay@@kart` : L`${dec(n / 365)} yıl@@kart`;
}
