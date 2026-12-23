// Klavye kısayolları için yan etkisiz mantık: tuş bileşimlerini tek biçime getirme,
// varsayılanları kullanıcı atamalarıyla birleştirme ve çakışma bulma.
//
// Bileşimin standart yazımı "Ctrl+Alt+Shift+Tuş" sırasındadır; Cmd (Meta) Ctrl sayılır.
// Tuş adı tek karakterse büyük harfle, değilse KeyboardEvent.key adıyla yazılır (Tab, ArrowLeft, F5…).
import { L } from './i18n.js';

/**
 * @typedef {{ key: string, code?: string, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, shiftKey?: boolean, getModifierState?: (name: string) => boolean }} KeyLike
 * @typedef {{ id: string, keys?: string | string[] | null }} HotkeyCommand
 * @typedef {{ id: string, keys: string[], defaults: string[], custom: boolean }} HotkeyBinding
 */

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'OS', 'CapsLock', 'Dead', 'Unidentified', 'Process']);

/** @type {Record<string, string>} */
const KEY_NAMES = {
  '←': 'ArrowLeft',
  '→': 'ArrowRight',
  '↑': 'ArrowUp',
  '↓': 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  esc: 'Escape',
  escape: 'Escape',
  ' ': 'Space',
  space: 'Space',
  spacebar: 'Space',
  plus: 'Plus',
  '+': 'Plus',
  tab: 'Tab',
  enter: 'Enter',
  return: 'Enter',
  backspace: 'Backspace',
  del: 'Delete',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
};

/** @type {Record<string, string>} */
const DISPLAY = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Plus: '+', Space: L('Boşluk') };

/** @param {string} key */
function keyName(key) {
  const known = KEY_NAMES[key.toLowerCase()];
  if (known) return known;
  if (/^f\d{1,2}$/i.test(key)) return key.toUpperCase();
  if ([...key].length === 1) {
    const upper = key.toUpperCase();
    return [...upper].length === 1 ? upper : key; // "ß" büyütülünce iki harf olur
  }
  return key;
}

/**
 * @param {boolean} ctrl
 * @param {boolean} alt
 * @param {boolean} shift
 * @param {string} key
 */
const join = (ctrl, alt, shift, key) => [ctrl && 'Ctrl', alt && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');

/**
 * "ctrl + shift + p", "Cmd+P", "Alt+←" gibi yazımları standart biçime çevirir. Tuş yoksa '' döner.
 * @param {string | null | undefined} keys
 */
export function normalizeKeys(keys) {
  let text = String(keys ?? '').trim();
  if (!text) return '';
  let key = '';
  // Tuşun kendisi "+" ise ("Ctrl++") ayırıcıyla karışmasın.
  if (text === '+' || /\+\s*\+$/.test(text)) {
    key = 'Plus';
    text = text.replace(/\+\s*$/, '');
  }
  const parts = text.split('+').map((p) => p.trim()).filter(Boolean);
  if (!key) key = keyName(parts.pop() ?? '');
  if (!key || MODIFIER_KEYS.has(key)) return '';
  const has = (/** @type {string[]} */ ...names) => parts.some((p) => names.includes(p.toLowerCase()));
  return join(has('ctrl', 'control', 'cmd', 'command', 'meta', 'mod'), has('alt', 'option'), has('shift'), key);
}

/**
 * Klavye olayını standart bileşime çevirir. Yalnız değiştirici tuşa (Ctrl, Shift…) basılmışsa '' döner.
 * @param {KeyLike} e
 */
export function comboOf(e) {
  if (!e.key || MODIFIER_KEYS.has(e.key)) return '';
  const ctrl = !!(e.ctrlKey || e.metaKey);
  const alt = !!e.altKey;
  // Ctrl+Shift+1 düzenine göre "!" ya da "'" üretir; rakam tuşları yerlerine göre adlandırılır.
  const digit = (ctrl || alt) && /^Digit(\d)$/.exec(e.code ?? '');
  return join(ctrl, alt, !!e.shiftKey, digit ? digit[1] : keyName(e.key));
}

/**
 * Olay AltGr ile bir karakter yazıyor olabilir mi? Windows'ta AltGr, Ctrl+Alt olarak bildirilir
 * (Türkçe klavyede AltGr+Q "@", AltGr+T "₺" yazar); böyle basışlar varsayılan kısayolları tetiklememelidir.
 * @param {KeyLike} e
 */
export function isAltGr(e) {
  if (e.key === 'AltGraph' || e.getModifierState?.('AltGraph')) return true;
  return !!(e.ctrlKey && e.altKey && !e.metaKey && [...(e.key ?? '')].length === 1 && !/^[a-z0-9]$/i.test(e.key));
}

/** Arayüzde gösterilecek yazım: "Alt+ArrowLeft" -> "Alt+←". @param {string} combo */
export function formatKeys(combo) {
  return combo ? splitCombo(combo).map((p) => DISPLAY[p] ?? p).join('+') : '';
}

/** @param {string} combo */
function splitCombo(combo) {
  const parts = combo.split('+');
  return [...parts.slice(0, -1), parts[parts.length - 1]];
}

/** Değiştirilemeyen kısayollar: pano ve geri alma her yerde aynı kalmalı. @type {Record<string, string>} */
export const RESERVED_KEYS = {
  'Ctrl+C': L('Kopyala'),
  'Ctrl+X': L('Kes'),
  'Ctrl+V': L('Yapıştır'),
  'Ctrl+Shift+V': L('Düz metin olarak yapıştır'),
  'Ctrl+A': L('Tümünü seç'),
  'Ctrl+Z': L('Geri al'),
  'Ctrl+Y': L('Yinele@@geri al'),
  'Ctrl+Shift+Z': L('Yinele@@geri al'),
};

/** Editörün ve uygulama menüsünün kendi kısayolları: atanabilir ama o işlev kısayolsuz kalır. @type {Record<string, string>} */
export const EDITOR_KEYS = {
  'Ctrl+F': L('Notta bul'),
  'Ctrl+G': L('Sonraki eşleşme'),
  'Ctrl+Shift+G': L('Önceki eşleşme'),
  'Ctrl+Alt+G': L('Satıra git'),
  'Ctrl+D': L('Sonraki eşleşmeyi seç'),
  'Ctrl+Shift+L': L('Tüm eşleşmeleri seç'),
  'Ctrl+Enter': L('Bağlantıyı aç / alta satır ekle'),
  'Ctrl+Shift+Enter': L('Üste satır ekle@@editör'),
  'Ctrl+Space': L('Tamamlama önerileri'),
  'Ctrl+/': L('Yorum satırı'),
  'Ctrl+[': L('Girintiyi azalt'),
  'Ctrl+]': L('Girintiyi artır'),
  'Ctrl+I': L('Üst öğeyi seç'),
  'Ctrl+U': L('Seçimi geri al'),
  'Ctrl+Shift+K': L('Satırı sil@@editör'),
  'Ctrl+Shift+\\': L('Eşleşen ayraca git'),
  'Alt+ArrowUp': L('Satırı / liste öğesini yukarı taşı'),
  'Alt+ArrowDown': L('Satırı / liste öğesini aşağı taşı'),
  'Alt+Shift+ArrowUp': L('Satırı yukarı kopyala'),
  'Alt+Shift+ArrowDown': L('Satırı aşağı kopyala'),
  'Alt+Shift+ArrowLeft': L('Seçimi sola genişlet'),
  'Alt+Shift+ArrowRight': L('Seçimi sağa genişlet'),
  'Ctrl+ArrowLeft': L('Önceki kelime'),
  'Ctrl+ArrowRight': L('Sonraki kelime'),
  'Ctrl+Shift+ArrowLeft': L('Önceki kelimeye kadar seç'),
  'Ctrl+Shift+ArrowRight': L('Sonraki kelimeye kadar seç'),
  'Ctrl+Home': L('Notun başı'),
  'Ctrl+End': L('Notun sonu'),
  'Ctrl+Shift+Home': L('Notun başına kadar seç'),
  'Ctrl+Shift+End': L('Notun sonuna kadar seç'),
  'Ctrl+Backspace': L('Önceki kelimeyi sil'),
  'Ctrl+Delete': L('Sonraki kelimeyi sil'),
  'Ctrl+R': L('Pencereyi yeniden yükle'),
  'Ctrl+Shift+I': L('Geliştirici araçları'),
  'Ctrl+0': L('Yakınlaştırmayı sıfırla'),
  'Ctrl+Plus': L('Yakınlaştır'),
  'Ctrl+=': L('Yakınlaştır'),
  'Ctrl+-': L('Uzaklaştır'),
  'Ctrl+M': L('Pencereyi küçült'),
  'Ctrl+Q': L('Uygulamadan çık'),
  F11: L('Tam ekran'),
  F3: L('Sonraki eşleşme'),
  'Shift+F3': L('Önceki eşleşme'),
};

/**
 * Bileşim kısayol olarak atanabilir mi? Atanamazsa nedenini döndürür:
 * 'empty' (tuş yok), 'modifier' (Ctrl/Alt yok ve F tuşu değil), 'reserved' (pano, geri alma).
 * @param {string} combo
 * @returns {null | 'empty' | 'modifier' | 'reserved'}
 */
export function validateCombo(combo) {
  const keys = normalizeKeys(combo);
  if (!keys) return 'empty';
  if (keys in RESERVED_KEYS) return 'reserved';
  const parts = splitCombo(keys);
  const key = parts[parts.length - 1];
  if (!parts.includes('Ctrl') && !parts.includes('Alt') && !/^F\d{1,2}$/.test(key)) return 'modifier';
  return null;
}

/** Editörün ya da menünün bu bileşimle yaptığı iş (yoksa null). @param {string} combo */
export const editorUse = (combo) => EDITOR_KEYS[normalizeKeys(combo)] ?? null;

/** @param {string | string[] | null | undefined} keys */
const list = (keys) => [...new Set((Array.isArray(keys) ? keys : [keys]).map(normalizeKeys).filter(Boolean))];

/**
 * Varsayılanları kullanıcı atamalarıyla birleştirir. overrides[id] bir bileşimse varsayılanın
 * yerine geçer; boş metin ya da null ise komutun kısayolu kaldırılmıştır. Varsayılanla aynı olan
 * ya da atanamayan (ayrılmış) bir atama yok sayılır.
 * @param {HotkeyCommand[]} commands
 * @param {Record<string, string | null | undefined>} [overrides]
 * @returns {HotkeyBinding[]}
 */
export function buildTable(commands, overrides = {}) {
  return commands.map((cmd) => {
    const defaults = list(cmd.keys);
    if (!Object.hasOwn(overrides, cmd.id)) return { id: cmd.id, keys: defaults, defaults, custom: false };
    const keys = normalizeKeys(overrides[cmd.id]);
    if (keys && validateCombo(keys)) return { id: cmd.id, keys: defaults, defaults, custom: false };
    const same = keys ? defaults.length === 1 && defaults[0] === keys : !defaults.length;
    return { id: cmd.id, keys: keys ? [keys] : [], defaults, custom: !same };
  });
}

/**
 * Bileşime bağlı komutun kimliği. Kullanıcının atadığı kısayol, aynı bileşimi kullanan varsayılanlardan
 * önce gelir; eşitlikte listede önce olan kazanır. altGr doğruysa (basış bir AltGr karakteri olabilir)
 * yalnız kullanıcının bilerek atadığı kısayollar eşleşir.
 * @param {HotkeyBinding[]} table
 * @param {string} combo
 * @param {boolean} [altGr]
 * @returns {string | null}
 */
export function findCommand(table, combo, altGr = false) {
  if (!combo) return null;
  const hit =
    table.find((b) => b.custom && b.keys.includes(combo)) ?? (altGr ? null : table.find((b) => !b.custom && b.keys.includes(combo)));
  return hit?.id ?? null;
}

/**
 * Aynı bileşimi kullanan diğer komutların kimlikleri.
 * @param {HotkeyBinding[]} table
 * @param {string} id
 * @param {string} combo
 */
export function conflictsFor(table, id, combo) {
  const keys = normalizeKeys(combo);
  return keys ? table.filter((b) => b.id !== id && b.keys.includes(keys)).map((b) => b.id) : [];
}

/**
 * Bir komuta yeni kısayol atanmış (ya da kısayolu kaldırılmış / sıfırlanmış) atama tablosunu döndürür.
 * keys: bileşim; '' kısayolu kaldırır; null varsayılana döndürür.
 * @param {HotkeyCommand[]} commands
 * @param {Record<string, string | null | undefined>} overrides
 * @param {string} id
 * @param {string | null} keys
 * @returns {Record<string, string>}
 */
export function assign(commands, overrides, id, keys) {
  /** @type {Record<string, string>} */
  const next = {};
  for (const [k, v] of Object.entries(overrides)) if (k !== id) next[k] = v ?? '';
  if (keys == null) return next;
  const combo = normalizeKeys(keys);
  const defaults = list(commands.find((c) => c.id === id)?.keys);
  const same = combo ? defaults.length === 1 && defaults[0] === combo : !defaults.length;
  if (!same) next[id] = combo;
  return next;
}
