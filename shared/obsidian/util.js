// Obsidian uyumluluk katmanının yan etkisiz yardımcıları (ana süreç, arayüz ve testler ortak kullanır).
import { L } from '../i18n.js';

/**
 * Obsidian'ın normalizePath'i: ters bölüleri çevirir, yinelenen ve baş/son bölüleri atar,
 * bölünemez boşlukları düzeltir. Boş yol kasanın kökü ('/') sayılır.
 * @param {string} path
 */
export function normalizePath(path) {
  const out = String(path ?? '')
    .replace(/[\\/]+/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\u00A0|\u202F/g, ' ')
    .normalize('NFC');
  return out === '' ? '/' : out;
}

/** Kasa köküne göre yol ('' = kök); '.' ve '..' parçaları kabul edilmez. @param {string} path */
export function vaultPath(path) {
  const p = normalizePath(path);
  if (p === '/') return '';
  if (p.split('/').some((part) => part === '.' || part === '..')) throw new Error(L`Geçersiz yol: ${path}`);
  return p;
}

/** `Not#Başlık|görünen` -> `Not` @param {string} linktext */
export function getLinkpath(linktext) {
  return parseLinktext(linktext).path;
}

/** `Not#Başlık` -> { path: 'Not', subpath: '#Başlık' } @param {string} linktext */
export function parseLinktext(linktext) {
  let text = String(linktext ?? '').replace(/\u00A0/g, ' ');
  const bar = text.indexOf('|');
  if (bar >= 0) text = text.slice(0, bar);
  const hash = text.indexOf('#');
  return hash < 0 ? { path: text.trim(), subpath: '' } : { path: text.slice(0, hash).trim(), subpath: text.slice(hash).trim() };
}

/** `#Bir  başlık!` -> bağlantıda kullanılabilir başlık metni. @param {string} heading */
export function stripHeadingForLink(heading) {
  return String(heading).replace(/[!"#$%&()*+,.:;<=>?@^`{|}~\/\[\]\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Eklenti kimliği klasör adıdır: bölü, baştaki nokta ve denetim karakteri içeremez.
 * @param {unknown} id
 * @returns {id is string}
 */
export function validPluginId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 120 && /^[A-Za-z0-9_][A-Za-z0-9_.\- ]*$/.test(id) && !id.includes('..');
}

const MODS = { mod: 'Ctrl', ctrl: 'Ctrl', meta: 'Ctrl', shift: 'Shift', alt: 'Alt' };
/**
 * Obsidian kısayolu ({ modifiers: ['Mod', 'Shift'], key: 'k' }) -> Onedaisy Note bileşimi ("Ctrl+Shift+K").
 * Değiştiricisiz kısayollar (yazmayı engeller) boş döner.
 * @param {{ modifiers?: string[], key?: string } | null | undefined} hotkey
 */
export function hotkeyToKeys(hotkey) {
  if (!hotkey || typeof hotkey.key !== 'string' || !hotkey.key) return '';
  const mods = [...new Set((hotkey.modifiers ?? []).map((m) => MODS[String(m).toLowerCase()]).filter(Boolean))];
  if (!mods.some((m) => m === 'Ctrl' || m === 'Alt')) return '';
  const order = ['Ctrl', 'Alt', 'Shift'].filter((m) => mods.includes(m));
  const key = hotkey.key.length === 1 ? hotkey.key.toUpperCase() : hotkey.key;
  return [...order, key].join('+');
}

/**
 * Obsidian'ın debounce'u: resetTimer doğruysa her çağrı süreyi baştan başlatır.
 * @template {unknown[]} A
 * @param {(...args: A) => unknown} cb
 * @param {number} [timeout]
 * @param {boolean} [resetTimer]
 */
export function debounce(cb, timeout = 0, resetTimer = false) {
  let timer = null;
  let last = null;
  const fire = () => {
    timer = null;
    const args = last;
    last = null;
    if (args) cb(...args);
  };
  const fn = (...args) => {
    last = args;
    if (timer != null) {
      if (!resetTimer) return fn;
      clearTimeout(timer);
    }
    timer = setTimeout(fire, timeout);
    return fn;
  };
  fn.cancel = () => {
    if (timer != null) clearTimeout(timer);
    timer = null;
    last = null;
    return fn;
  };
  fn.run = () => {
    if (timer != null) {
      clearTimeout(timer);
      fire();
    }
  };
  return fn;
}

/** Sürüm karşılaştırma ("1.4.0" ile "1.10"): -1, 0, 1. */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}
