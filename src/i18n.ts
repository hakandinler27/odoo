// Arayüz dilini sayfaya uygular: index.html'deki durağan metinleri çevirir, dil değiştirmeyi yürütür.
// main.ts'nin ilk içe aktarımıdır; böylece öteki modüller sayfayı çevrilmiş bulur.
import { L, lang, LANG_KEY, validLang } from '../shared/i18n.js';
import { en } from '../shared/i18n/en.js';

export { L, lang, LANGUAGES, locale } from '../shared/i18n.js';

const ATTRS = ['title', 'placeholder', 'aria-label'];

/** Metin düğümlerini ve ipuçlarını çevirir; sözlükte olmayanlara dokunmaz. */
function translateDom(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(n.nodeValue!)!;
    if (text) n.nodeValue = before + L(text.replace(/\s+/g, ' ')) + after;
  }
  for (const attr of ATTRS) for (const el of root.querySelectorAll(`[${attr}]`)) el.setAttribute(attr, L(el.getAttribute(attr)!));
}

let sources: Map<string, string> | null = null;
/** Çevrilmiş metnin Türkçesi (aramada ikinci ad olarak); Türkçe arayüzde ya da karşılığı yoksa undefined. */
export function sourceOf(text: string): string | undefined {
  if (lang() === 'tr') return undefined;
  sources ??= new Map(Object.entries(en).flatMap(([key, value]) => (typeof value === 'string' ? [[value, key.replace(/@@[^@]*$/, '')]] : [])));
  return sources.get(text);
}

document.documentElement.lang = lang();
if (lang() !== 'tr') translateDom(document.body);
void window.api?.setLanguage(lang()).catch(() => {}); // Ana sürecin menü ve iletileri de aynı dilde olsun.

/** Dili kaydeder ve pencereyi yeniler; bekleyen değişiklikler önce kaydedilir. */
export async function changeLanguage(next: string, save: () => Promise<void>) {
  if (validLang(next) === lang()) return;
  await save();
  localStorage.setItem(LANG_KEY, validLang(next));
  await window.api.setLanguage(validLang(next)).catch(() => {});
  location.reload();
}
/** Dil başka bir pencerede değişince bu pencere de yenilenir. */
export function followLanguage(save: () => Promise<void>) {
  window.addEventListener('storage', (e) => {
    if (e.key === LANG_KEY && validLang(e.newValue) !== lang()) void save().then(() => location.reload());
  });
}
