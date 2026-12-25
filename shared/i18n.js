// Arayüz dili. Kaynak metinler Türkçedir ve kodda durur; başka diller sözlükten gelir (shared/i18n/en/*.js).
//
//   L('Yeni not')                      düz metin
//   L`${n} not taşındı: ${ad}`         değişkenli metin; sözlük anahtarı '{0} not taşındı: {1}'
//   L('Kapat@@bölme')                  aynı Türkçe metin iki ayrı anlama geliyorsa @@ sonrası yalnız anahtarda görünür
//
// Sözlük değeri metin ya da (çoğul için) işlevdir: '{0} not': (n) => `${n} ${n === 1 ? 'note' : 'notes'}`.
// Sözlükte olmayan metin Türkçe görünür. Dil değişince pencere yeniden yüklenir; bu yüzden arayüzde modül
// düzeyindeki sabitler de L kullanabilir. Ana süreçte dil sonradan ayarlanır: orada L yalnız işlev içinde çağrılır.
import { en } from './i18n/en.js';

export const LANGUAGES = [
  ['en', 'English'],
  ['tr', 'Türkçe'],
];
export const LANG_KEY = 'language';
/** Dil seçilmemişse arayüz bu dilde açılır. */
export const DEFAULT_LANG = 'en';

const DICTS = { en };
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

/** @param {unknown} lang */
export const validLang = (lang) => (LANGUAGES.some(([id]) => id === lang) ? /** @type {'tr' | 'en'} */ (lang) : DEFAULT_LANG);

/** Sayfası olmayan süreçler (ana süreç, iş parçacıkları) dili setLang ile öğrenir; o ana dek kaynak dil geçerlidir. */
function initial() {
  if (typeof document === 'undefined') return 'tr';
  try {
    return validLang(document.defaultView?.localStorage.getItem(LANG_KEY));
  } catch {
    return DEFAULT_LANG;
  }
}
let current = initial();

export const lang = () => current;
/** @param {unknown} next */
export const setLang = (next) => (current = validLang(next));
/** Sayı, tarih ve sıralama için yerel ayar. */
export const locale = () => (current === 'en' ? 'en-GB' : 'tr-TR');

/**
 * @param {string | TemplateStringsArray} text
 * @param {...unknown} args
 * @returns {string}
 */
export function L(text, ...args) {
  const key = typeof text === 'string' ? text : text.reduce((out, part, i) => out + (i ? `{${i - 1}}` : '') + part, '');
  const hit = current === 'tr' ? undefined : own(DICTS[current], key);
  if (typeof hit === 'function') return hit(...args);
  const at = key.lastIndexOf('@@');
  return (hit ?? (at < 0 ? key : key.slice(0, at))).replace(/\{(\d+)\}/g, (m, i) => (i < args.length ? String(args[i]) : m));
}
