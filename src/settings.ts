// Ayarlar: uygulama genelindeki tercihler (localStorage), özelleştirilebilir kısayollar,
// kasadaki CSS parçacıkları ve bunların düzenlendiği pencere.
import { changeLanguage, L, lang, LANGUAGES, locale } from './i18n';
import {
  assign,
  buildTable,
  comboOf,
  conflictsFor,
  editorUse,
  findCommand,
  formatKeys,
  isAltGr,
  RESERVED_KEYS,
  validateCombo,
} from '../shared/hotkeys.js';
import { syncSection } from './gitsync';
import { icon } from './icons';
import { reminderSettings } from './reminders';
import './styles/settings.css';
import type { SnippetInfo } from './types';
import { h, openModal, toast } from './ui';
import { updateSection } from './update';

type Theme = 'system' | 'light' | 'dark';
type ViewMode = 'live' | 'edit' | 'split' | 'preview';

export interface Prefs {
  /** Vurgu rengi (#rrggbb); boşsa temanın kendi moru. */
  accent: string;
  uiFontSize: number;
  /** Editör ve okuma görünümü yazı boyutu. */
  fontSize: number;
  fontFamily: 'system' | 'serif' | 'mono' | 'custom';
  fontCustom: string;
  /** Satırlar okunabilir bir genişlikte tutulsun mu (kapalıysa bölmenin tamamı kullanılır). */
  readable: boolean;
  lineWidth: number;
  /** Oturum başında açılacak görünüm; 'last' en son kullanılanı sürdürür. */
  defaultMode: 'last' | ViewMode;
  spellcheck: boolean;
  pasteMarkdown: boolean;
  lineNumbers: boolean;
  /** Blok araçları: `/` menüsü, blok tutamacı, seçim çubuğu; odak modu ve daktilo kaydırması. */
  slashMenu: boolean;
  blockHandle: boolean;
  selectionToolbar: boolean;
  focusMode: boolean;
  typewriter: boolean;
  autosaveDelay: number;
  /** Şifreli notlar bu kadar dakika boşta kalınca kilitlenir. */
  lockMinutes: number;
  attachmentDir: string;
  templateDir: string;
  dailyDir: string;
  dailyFormat: string;
  /** Görev hatırlatmaları (⏰) bildirilsin mi. */
  reminders: boolean;
  /** Masaüstü: pencere kapanınca hatırlatmalar için arka planda çalışsın; oturum açılınca gizli başlasın. */
  background: boolean;
  startup: boolean;
  /** Takvimde hafta numaraları. */
  weekNumbers: boolean;
  /** Komut kimliği -> kısayol; boş metin "kısayol kaldırıldı" demektir. */
  hotkeys: Record<string, string>;
}

/** Her varsayılan, ayarlar ekranı gelmeden önceki davranışla aynıdır. */
export const DEFAULTS: Prefs = {
  accent: '',
  uiFontSize: 13.5,
  fontSize: 15.5,
  fontFamily: 'system',
  fontCustom: '',
  readable: true,
  lineWidth: 720,
  defaultMode: 'last',
  spellcheck: false,
  pasteMarkdown: true,
  lineNumbers: false,
  slashMenu: true,
  blockHandle: true,
  selectionToolbar: true,
  focusMode: false,
  typewriter: false,
  autosaveDelay: 400,
  lockMinutes: 5,
  attachmentDir: 'Ekler',
  // Klasör adları kasada saklanır, dille değişmez.
  templateDir: 'Şablonlar', // i18n-ignore
  dailyDir: 'Günlük', // i18n-ignore
  dailyFormat: 'YYYY-MM-DD',
  reminders: true,
  background: true,
  startup: false,
  weekNumbers: false,
  hotkeys: {},
};

export interface SettingsCommand {
  id: string;
  label: string;
  keys?: string | string[];
  /** Eklentiden gelen komut (listede rozetle gösterilir). */
  plugin?: boolean;
}

export interface SettingsHost {
  /** Kısayol atanabilen bütün komutlar, varsayılan kısayollarıyla. Çözümlemede öndeki kazanır. */
  commands(): SettingsCommand[];
  vaultRoot(): string | null;
  /** Tema değişti: düğme ikonu ve temaya bağlı çizimler yenilensin. */
  themeChanged(): void;
  /** Tercihler değişti: editör seçenekleri ve klasör adları yeniden okunsun. */
  changed(): void;
  /** Dil değişince pencere yenilenmeden önce bekleyen değişiklikler kaydedilir. */
  save(): Promise<void>;
}

const KEY = 'settings';
const INVALID_NAME = /[\\:*?"<>|#^[\]]/;
const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;

/** Klasör adını düzeltir ("/Ekler/" -> "Ekler"); kasada kullanılamayacaksa null döner. */
function cleanDir(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const parts = value.replace(/\\/g, '/').split('/').map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts.some((p) => p.startsWith('.') || INVALID_NAME.test(p))) return null;
  return parts.join('/');
}

const DATE_TOKENS = /YYYY|YY|MM|DD|M|D/g;
export function formatDate(format: string, d = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0');
  const values: Record<string, string> = {
    YYYY: String(d.getFullYear()),
    YY: String(d.getFullYear()).slice(-2),
    MM: pad(d.getMonth() + 1),
    M: String(d.getMonth() + 1),
    DD: pad(d.getDate()),
    D: String(d.getDate()),
  };
  return format.replace(DATE_TOKENS, (token) => values[token]);
}
/** Günlük not adı biçimi geçerli mi: tarih içermeli ve dosya adı (ya da alt klasör/ad) olabilmeli. */
function cleanDateFormat(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || !/YYYY|YY|MM|DD|M|D/.test(value)) return null;
  return cleanDir(formatDate(value.trim())) ? value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : null;
}

function sanitize(raw: Partial<Record<keyof Prefs, unknown>>): Prefs {
  const d = DEFAULTS;
  const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T) =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const hotkeys: Record<string, string> = {};
  if (raw.hotkeys && typeof raw.hotkeys === 'object') {
    for (const [id, keys] of Object.entries(raw.hotkeys as object)) if (typeof keys === 'string') hotkeys[id] = keys;
  }
  return {
    accent: typeof raw.accent === 'string' && /^#[0-9a-f]{6}$/i.test(raw.accent) ? raw.accent.toLowerCase() : '',
    uiFontSize: clamp(raw.uiFontSize, 11, 20, d.uiFontSize),
    fontSize: clamp(raw.fontSize, 11, 28, d.fontSize),
    fontFamily: oneOf(raw.fontFamily, ['system', 'serif', 'mono', 'custom'] as const, d.fontFamily),
    fontCustom: typeof raw.fontCustom === 'string' ? raw.fontCustom.replace(/["'`;{}<>\\]/g, '').trim().slice(0, 120) : '',
    readable: typeof raw.readable === 'boolean' ? raw.readable : d.readable,
    lineWidth: Math.round(clamp(raw.lineWidth, 400, 1600, d.lineWidth)),
    defaultMode: oneOf(raw.defaultMode, ['last', 'live', 'edit', 'split', 'preview'] as const, d.defaultMode),
    pasteMarkdown: typeof raw.pasteMarkdown === 'boolean' ? raw.pasteMarkdown : d.pasteMarkdown,
    spellcheck: typeof raw.spellcheck === 'boolean' ? raw.spellcheck : d.spellcheck,
    lineNumbers: typeof raw.lineNumbers === 'boolean' ? raw.lineNumbers : d.lineNumbers,
    slashMenu: typeof raw.slashMenu === 'boolean' ? raw.slashMenu : d.slashMenu,
    blockHandle: typeof raw.blockHandle === 'boolean' ? raw.blockHandle : d.blockHandle,
    selectionToolbar: typeof raw.selectionToolbar === 'boolean' ? raw.selectionToolbar : d.selectionToolbar,
    focusMode: typeof raw.focusMode === 'boolean' ? raw.focusMode : d.focusMode,
    typewriter: typeof raw.typewriter === 'boolean' ? raw.typewriter : d.typewriter,
    autosaveDelay: Math.round(clamp(raw.autosaveDelay, 100, 60000, d.autosaveDelay)),
    lockMinutes: Math.round(clamp(raw.lockMinutes, 1, 120, d.lockMinutes)),
    attachmentDir: cleanDir(raw.attachmentDir) ?? d.attachmentDir,
    templateDir: cleanDir(raw.templateDir) ?? d.templateDir,
    dailyDir: cleanDir(raw.dailyDir) ?? d.dailyDir,
    dailyFormat: cleanDateFormat(raw.dailyFormat) ?? d.dailyFormat,
    reminders: typeof raw.reminders === 'boolean' ? raw.reminders : d.reminders,
    background: typeof raw.background === 'boolean' ? raw.background : d.background,
    startup: typeof raw.startup === 'boolean' ? raw.startup : d.startup,
    weekNumbers: typeof raw.weekNumbers === 'boolean' ? raw.weekNumbers : d.weekNumbers,
    hotkeys,
  };
}

function load(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return sanitize(raw && typeof raw === 'object' ? raw : {});
  } catch {
    return sanitize({});
  }
}

let current = load();
let host: SettingsHost | null = null;

/** Geçerli tercihler. */
export const prefs = (): Readonly<Prefs> => current;

function update(patch: Partial<Prefs>) {
  current = sanitize({ ...current, ...patch });
  localStorage.setItem(KEY, JSON.stringify(current));
  applyAppearance();
  host?.changed();
}

/** Komutlardan aç/kapa (odak modu, daktilo kaydırması). */
export const setPrefs = (patch: Partial<Prefs>) => update(patch);

/** Bugünün (ya da verilen günün) günlük not adı. */
export const dailyName = (d = new Date()) => formatDate(current.dailyFormat, d);

/** Otomatik kaydetme için gecikmeli çağrı; gecikme her seferinde ayarlardan okunur. */
export function autosave(fn: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, current.autosaveDelay);
  };
}

// ---------- Görünüm ----------

// Tema, alt köşedeki ay/güneş düğmesiyle aynı anahtarda durur: kayıt yoksa sistem teması izlenir.
function getTheme(): Theme {
  try {
    const value = JSON.parse(localStorage.getItem('theme') ?? 'null');
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}
function setTheme(theme: Theme) {
  if (theme === 'system') localStorage.removeItem('theme');
  else localStorage.setItem('theme', JSON.stringify(theme));
  host?.themeChanged();
}

const ACCENTS: [string, string][] = [
  ['', L('Mor (varsayılan)')],
  ['#3b82f6', L('Mavi')],
  ['#0d9488', L('Turkuaz')],
  ['#16a34a', L('Yeşil')],
  ['#d97706', L('Kehribar')],
  ['#ea580c', L('Turuncu')],
  ['#dc2626', L('Kırmızı')],
  ['#db2777', L('Pembe')],
];
const DEFAULT_ACCENT = '#6a56e8';
const FONTS: Record<Prefs['fontFamily'], string> = {
  system: '',
  serif: "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', serif",
  mono: 'var(--mono)',
  custom: '',
};

type Rgb = [number, number, number];
const toRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => Math.round(v + (b[i] - v) * t)) as Rgb;
const toHex = (c: Rgb) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

/** Görünüm tercihlerini CSS değişkenleri olarak kök öğeye yazar. */
function applyAppearance() {
  const root = document.documentElement;
  const set = (name: string, value: string | null) => (value ? root.style.setProperty(name, value) : root.style.removeProperty(name));
  set('--ui-size', current.uiFontSize + 'px');
  set('--editor-size', current.fontSize + 'px');
  const custom = current.fontCustom
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => `'${f}'`)
    .join(', ');
  set('--editor-font', current.fontFamily === 'custom' ? (custom ? `${custom}, var(--font)` : null) : FONTS[current.fontFamily] || null);
  // Kapalıyken sınır görüş alanından geniş olur, yani satırlar bölmeyi doldurur.
  set('--line-width', current.readable ? current.lineWidth + 'px' : '100vw');
  // Vurgu rengi temaya göre türetilir: koyu temada biraz açılır, açık temada düğmeler için koyulaştırılır.
  if (current.accent) {
    const light = root.dataset.theme === 'light';
    const base = toRgb(current.accent);
    const accent = light ? base : mix(base, [255, 255, 255], 0.25);
    set('--accent', toHex(accent));
    set('--accent-strong', toHex(light ? mix(base, [0, 0, 0], 0.12) : base));
    set('--accent-soft', `rgba(${accent.join(', ')}, ${light ? 0.11 : 0.15})`);
  } else {
    for (const name of ['--accent', '--accent-strong', '--accent-soft']) set(name, null);
  }
}
applyAppearance();
new MutationObserver(applyAppearance).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// ---------- Kısayollar ----------

const commands = () => host?.commands() ?? [];
const table = () => buildTable(commands(), current.hotkeys);

/** Klavye olayına bağlı komutun kimliği (yoksa null). */
export function commandForKey(e: KeyboardEvent): string | null {
  const combo = comboOf(e);
  if (!combo || validateCombo(combo)) return null;
  return findCommand(table(), combo, isAltGr(e));
}

/** Komutun geçerli kısayolları, gösterilecek biçimde ("Ctrl+P"). */
export function keysOf(id: string): string[] {
  return (table().find((b) => b.id === id)?.keys ?? []).map(formatKeys);
}
/** İpuçlarında kullanılacak tek kısayol ('' olabilir). */
export const keyHint = (id: string) => keysOf(id)[0] ?? '';

/** Düğme ipuçlarındaki ve boş ekrandaki kısayol yazılarını geçerli atamalara göre yeniler. */
const HINTED: [string, string, string][] = [
  ['new-note', 'new', L('Yeni not')],
  ['daily', 'daily', L('Bugünün notu')],
  ['graph-btn', 'graph', L('Graf görünümü')],
  ['switch-btn', 'switch', L('Hızlı geçiş')],
  ['tab-new', 'tab', L('Yeni sekme')],
  ['nav-back', 'back', L('Geri')],
  ['nav-fwd', 'forward', L('İleri')],
  ['settings-btn', 'settings', L('Ayarlar')],
];
function refreshHints() {
  for (const [elId, cmd, title] of HINTED) {
    const el = document.getElementById(elId);
    const keys = keyHint(cmd);
    if (el) el.title = keys ? `${title} (${keys})` : title;
  }
  for (const btn of document.querySelectorAll<HTMLElement>('.empty-actions [data-cmd]')) {
    for (const old of btn.querySelectorAll('kbd')) old.remove();
    const keys = (table().find((b) => b.id === btn.dataset.cmd)?.keys ?? [])[0];
    if (keys) btn.append(...kbds(keys));
  }
}

/** "Ctrl+Shift+P" -> <kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>P</kbd> */
function kbds(combo: string): HTMLElement[] {
  const parts = combo.split('+');
  return parts.map((p) => h('kbd', {}, formatKeys(p)));
}

// ---------- CSS parçacıkları ----------

const snippetKey = (root: string) => 'snippets:' + root;
function enabledSnippets(root: string): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(snippetKey(root)) ?? '[]');
    return Array.isArray(list) ? list.filter((n) => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

/** Kasadaki parçacıkları okur ve etkin olanları sayfaya uygular (öncekiler kaldırılır). */
export async function loadSnippets(): Promise<SnippetInfo[]> {
  const root = host?.vaultRoot() ?? null;
  const list = root ? await window.api.listSnippets().catch(() => [] as SnippetInfo[]) : [];
  if ((host?.vaultRoot() ?? null) !== root) return []; // Bu arada kasa değişti; yeni yükleme uygular.
  for (const el of document.head.querySelectorAll('style[data-snippet]')) el.remove();
  const enabled = root ? enabledSnippets(root) : [];
  for (const snippet of list) {
    if (!enabled.includes(snippet.name)) continue;
    const el = h('style', { dataset: { snippet: snippet.name } });
    el.textContent = snippet.css;
    document.head.append(el);
  }
  return list;
}

// ---------- Kurulum ----------

export function initSettings(appHost: SettingsHost) {
  host = appHost;
  refreshHints();
}

// ---------- Ayarlar penceresi ----------

type SectionId = 'appearance' | 'editor' | 'hotkeys' | 'snippets' | 'sync' | 'about';
const SECTIONS: [SectionId, string][] = [
  ['appearance', L('Görünüm@@ayarlar')],
  ['editor', L('Editör')],
  ['hotkeys', L('Kısayollar')],
  ['snippets', L('CSS parçacıkları')],
  ['sync', L('Eşitleme')],
  ['about', L('Hakkında / Güncelleme')],
];
let lastSection: SectionId = 'appearance';

function setting(name: string, desc: string | null, ...control: (Node | null | false)[]) {
  return h(
    'div',
    { className: 'setting' },
    h('div', { className: 'info' }, h('div', { className: 'name' }, name), desc ? h('div', { className: 'desc' }, desc) : null),
    h('div', { className: 'control' }, ...control),
  );
}

type BoolKey = { [K in keyof Prefs]: Prefs[K] extends boolean ? K : never }[keyof Prefs];
type NumKey = { [K in keyof Prefs]: Prefs[K] extends number ? K : never }[keyof Prefs];
type TextKey = 'attachmentDir' | 'templateDir' | 'dailyDir' | 'dailyFormat';

function toggle(key: BoolKey, label: string, after?: () => void) {
  const box = h('input', { type: 'checkbox', className: 'switch', checked: current[key], ariaLabel: label });
  box.onchange = () => {
    update({ [key]: box.checked });
    after?.();
  };
  return box;
}

function segmented<T extends string>(value: T, options: [T, string][], pick: (value: T) => void) {
  const el = h('div', { className: 'segmented' });
  for (const [id, label] of options) {
    const btn = h('button', { className: id === value ? 'active' : '', dataset: { value: id } }, label);
    btn.onclick = () => {
      for (const b of el.children) b.classList.toggle('active', b === btn);
      pick(id);
    };
    el.append(btn);
  }
  return el;
}

function select<T extends string>(value: T, options: [T, string][], pick: (value: T) => void, label: string) {
  const el = h('select', { ariaLabel: label });
  for (const [id, text] of options) el.append(h('option', { value: id, selected: id === value }, text));
  el.onchange = () => pick(el.value as T);
  return el;
}

function slider(key: NumKey, min: number, max: number, step: number, label: string, disabled = false) {
  const out = h('span', { className: 'value' }, `${current[key]} px`);
  const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(current[key]), disabled, ariaLabel: label });
  input.oninput = () => {
    update({ [key]: Number(input.value) });
    out.textContent = `${current[key]} px`;
  };
  return [input, out] as const;
}

/** Metin ayarı: Enter ya da odaktan çıkınca uygulanır; geçersizse eski değer kalır ve neden yazılır. */
function textSetting(name: string, desc: string, key: TextKey, clean: (value: string) => string | null, problem: string, note?: () => string) {
  const input = h('input', { value: current[key], spellcheck: false, placeholder: DEFAULTS[key], ariaLabel: name });
  const hint = h('div', { className: 'desc' }, note?.() ?? '');
  input.onchange = () => {
    const value = input.value.trim() ? clean(input.value) : DEFAULTS[key];
    hint.classList.toggle('bad', value == null);
    if (value == null) return void (hint.textContent = problem);
    update({ [key]: value });
    input.value = current[key];
    hint.textContent = note?.() ?? '';
  };
  input.onkeydown = (e) => e.key === 'Enter' && input.blur();
  const el = setting(name, desc, input);
  el.querySelector('.info')!.append(hint);
  return el;
}

const resetButton = (label: string, run: () => void) => {
  const btn = h('button', { className: 'subtle', onclick: run }, label);
  btn.prepend(icon('reset', 13));
  return h('div', { className: 'settings-foot' }, btn);
};

function appearanceSection(redraw: () => void): HTMLElement[] {
  const swatches = h('div', { className: 'swatches' });
  for (const [color, label] of ACCENTS) {
    const btn = h('button', { className: 'swatch' + (color === current.accent ? ' active' : ''), title: label, ariaLabel: label });
    btn.style.setProperty('--swatch', color || DEFAULT_ACCENT);
    btn.onclick = () => (update({ accent: color }), redraw());
    swatches.append(btn);
  }
  const isCustom = !!current.accent && !ACCENTS.some(([c]) => c === current.accent);
  const picker = h('input', { type: 'color', value: current.accent || DEFAULT_ACCENT, title: L('Özel renk'), ariaLabel: L('Özel vurgu rengi') });
  picker.classList.toggle('active', isCustom);
  picker.oninput = () => {
    update({ accent: picker.value });
    for (const b of swatches.querySelectorAll('.swatch')) b.classList.remove('active');
    picker.classList.add('active');
  };
  swatches.append(picker);

  const fontName = h('input', { value: current.fontCustom, spellcheck: false, placeholder: L('Yazı tipi adı, ör. Inter'), ariaLabel: L('Özel yazı tipi adı') });
  fontName.onchange = () => update({ fontCustom: fontName.value });
  fontName.onkeydown = (e) => e.key === 'Enter' && fontName.blur();

  const width = slider('lineWidth', 480, 1400, 20, L('Satır genişliği'), !current.readable);

  return [
    // Adlar bilerek iki dilde: yanlış dili seçen de satırı bulabilsin.
    setting('Dil / Language', L('Menüler, ayarlar ve iletiler. Notların ve klasör adların değişmez.'), select(lang(), LANGUAGES as [string, string][], (next) => void changeLanguage(next, () => host!.save()), 'Dil / Language')),
    setting(
      L('Tema'),
      L('Sistem seçiliyken işletim sisteminin açık / koyu ayarı izlenir.'),
      segmented<Theme>(getTheme(), [['system', L('Sistem')], ['light', L('Açık@@tema')], ['dark', L('Koyu@@tema')]], setTheme),
    ),
    setting(L('Vurgu rengi'), L('Bağlantılar, etiketler, seçili öğeler ve düğmeler bu rengi kullanır.'), swatches),
    setting(L('Arayüz yazı boyutu'), L('Paneller, sekmeler ve menüler.'), ...slider('uiFontSize', 12, 18, 0.5, L('Arayüz yazı boyutu'))),
    setting(L('Not yazı boyutu'), L('Editör ve okuma görünümü.'), ...slider('fontSize', 12, 24, 0.5, L('Not yazı boyutu'))),
    setting(
      L('Not yazı tipi'),
      current.fontFamily === 'custom' ? L('Bilgisayarında kurulu bir yazı tipinin adını yaz; birden fazlaysa virgülle ayır.') : L('Editör ve okuma görünümünde kullanılır.'),
      select(
        current.fontFamily,
        [['system', L('Sistem varsayılanı')], ['serif', 'Serif'], ['mono', L('Eş aralıklı')], ['custom', L('Özel…')]],
        (fontFamily) => (update({ fontFamily }), redraw()),
        L('Not yazı tipi'),
      ),
      current.fontFamily === 'custom' && fontName,
    ),
    setting(
      L('Okunabilir satır genişliği'),
      L('Geniş pencerede satırlar ortalanır ve aşağıdaki genişliği geçmez. Kapalıyken metin bölmeyi doldurur.'),
      toggle('readable', L('Okunabilir satır genişliği'), () => (width[0].disabled = !current.readable)),
    ),
    setting(L('Satır genişliği'), L('Editör ve okuma görünümü için en fazla metin genişliği.'), ...width),
    resetButton(L('Görünümü varsayılana döndür'), () => {
      const { accent, uiFontSize, fontSize, fontFamily, fontCustom, readable, lineWidth } = DEFAULTS;
      update({ accent, uiFontSize, fontSize, fontFamily, fontCustom, readable, lineWidth });
      setTheme('system');
      redraw();
    }),
  ];
}

function editorSection(redraw: () => void): HTMLElement[] {
  const delay = h('input', { type: 'number', min: '100', max: '60000', step: '100', value: String(current.autosaveDelay), ariaLabel: L('Otomatik kaydetme gecikmesi') });
  delay.onchange = () => {
    update({ autosaveDelay: Number(delay.value) || DEFAULTS.autosaveDelay });
    delay.value = String(current.autosaveDelay);
  };
  const invalid = L('Geçersiz klasör adı: nokta ile başlayamaz ve \\ : * ? " < > | # ^ [ ] içeremez.');
  const moved = L('Var olan dosyalar taşınmaz; yalnız bundan sonrası için geçerlidir.');
  return [
    setting(
      L('Başlangıç görünümü'),
      L('Uygulama açıldığında kullanılacak görünüm.'),
      select(
        current.defaultMode,
        [['last', L('Son kullanılan')], ['live', L('Canlı önizleme')], ['edit', L('Kaynak')], ['split', L('Bölünmüş')], ['preview', L('Oku@@görünüm')]],
        (defaultMode) => update({ defaultMode }),
        L('Başlangıç görünümü'),
      ),
    ),
    setting(L('Yazım denetimi'), L('Türkçe ve İngilizce: yanlış yazılan kelimelerin altı çizilir, sağ tık öneri gösterir. Sözlükler gerekirse internetten bir kez iner.'), toggle('spellcheck', L('Yazım denetimi'))),
    setting(L('Yapıştırılan web içeriğini Markdown yap'), L('Tarayıcıdan kopyalanan biçimli metin Markdown olarak yapıştırılır. Ctrl+Shift+V her zaman düz metin yapıştırır.'), toggle('pasteMarkdown', L('Yapıştırılan web içeriğini Markdown yap'))),
    setting(L('Satır numaraları'), L('Kaynak ve Bölünmüş görünümde satır numaralarını gösterir.'), toggle('lineNumbers', L('Satır numaraları'))),
    setting(L('Eğik çizgi menüsü'), L('Satır başında ya da boşluktan sonra / yazınca blok ekleme menüsü açılır.'), toggle('slashMenu', L('Eğik çizgi menüsü'))),
    ...(document.documentElement.classList.contains('mobile')
      ? []
      : [
          setting(L('Blok tutamacı'), L('Bloğun soluna gelince beliren tutamak: sürükleyerek taşı, tıklayarak menüsünü aç.'), toggle('blockHandle', L('Blok tutamacı'))),
          setting(L('Seçim çubuğu'), L('Canlı önizlemede metin seçince biçim düğmeleri gösterilir.'), toggle('selectionToolbar', L('Seçim çubuğu'))),
        ]),
    setting(L('Odak modu'), L('Yalnız imlecin olduğu paragraf parlak kalır, paneller gizlenir.'), toggle('focusMode', L('Odak modu'))),
    setting(L('Daktilo kaydırması'), L('Yazarken imlecin satırı ekranın ortasında tutulur.'), toggle('typewriter', L('Daktilo kaydırması'))),
    setting('Otomatik kaydetme gecikmesi', L('Yazmayı bıraktıktan kaç milisaniye sonra kaydedilsin (100–60000).'), delay, h('span', { className: 'value' }, 'ms')),
    setting(
      L('Şifreli notları kilitle'),
      L('Bu süre boyunca hiçbir şey yapılmazsa açık şifreli notlar kaydedilip kilitlenir.'),
      select(String(current.lockMinutes), [['1', L('1 dakika')], ['5', L('5 dakika')], ['15', L('15 dakika')], ['60', L('1 saat')]], (v) => update({ lockMinutes: Number(v) }), L('Şifreli notları kilitleme süresi')),
    ),
    textSetting(L('Ekler klasörü'), L('Yapıştırılan ve bırakılan görseller ile PDF\'ler buraya kaydedilir.') + ' ' + moved, 'attachmentDir', cleanDir, invalid),
    textSetting(L('Şablonlar klasörü'), L('“Şablon ekle” ve “Şablondan yeni not” bu klasördeki notları listeler.'), 'templateDir', cleanDir, invalid),
    textSetting(L('Günlük notlar klasörü'), L('Bugünün notu burada oluşturulur.') + ' ' + moved, 'dailyDir', cleanDir, invalid),
    textSetting(
      L('Günlük not adı biçimi'),
      L('YYYY yıl, MM ay, DD gün (YY, M, D kısa yazımlar). Alt klasör için / kullanılabilir: YYYY/MM/DD.'),
      'dailyFormat',
      cleanDateFormat,
      L('Biçim en az bir tarih parçası içermeli ve geçerli bir dosya adı üretmeli.'),
      () => L`Bugün: ${current.dailyDir}/${dailyName()}.md`,
    ),
    setting(L('Takvimde hafta numaraları'), L('Sağ paneldeki takvimin soluna ISO hafta numaralarını ekler.'), toggle('weekNumbers', L('Takvimde hafta numaraları'))),
    ...reminderSettings(setting, toggle),
    resetButton(L('Editör ayarlarını varsayılana döndür'), () => {
      const { defaultMode, spellcheck, pasteMarkdown, lineNumbers, slashMenu, blockHandle, selectionToolbar, focusMode, typewriter, autosaveDelay, lockMinutes, attachmentDir, templateDir, dailyDir, dailyFormat, reminders, background, startup, weekNumbers } = DEFAULTS;
      update({ defaultMode, spellcheck, pasteMarkdown, lineNumbers, slashMenu, blockHandle, selectionToolbar, focusMode, typewriter, autosaveDelay, lockMinutes, attachmentDir, templateDir, dailyDir, dailyFormat, reminders, background, startup, weekNumbers });
      redraw();
    }),
  ];
}

function hotkeySection(): HTMLElement[] {
  let recording: string | null = null;
  const filter = h('input', { type: 'search', placeholder: L('Komut ya da kısayol ara…'), spellcheck: false, ariaLabel: L('Kısayollarda ara') });
  const list = h('div', { className: 'hotkey-list' });
  const count = h('span', { className: 'desc' });
  const resetAll = h('button', { className: 'subtle' }, L('Tümünü sıfırla'));
  resetAll.prepend(icon('reset', 13));
  resetAll.onclick = () => save({});

  function save(hotkeys: Record<string, string>) {
    recording = null;
    update({ hotkeys });
    refreshHints();
    draw();
  }
  const set = (id: string, keys: string | null) => save(assign(commands(), current.hotkeys, id, keys));

  function draw() {
    const all = commands();
    const bindings = table();
    const label = (id: string) => all.find((c) => c.id === id)?.label ?? id;
    const custom = bindings.filter((b) => b.custom).length;
    count.textContent = custom ? L`${custom} özel atama` : L('Tümü varsayılan');
    resetAll.disabled = !Object.keys(current.hotkeys).length;
    const q = filter.value.trim().toLocaleLowerCase(locale());
    const rows = all
      .map((cmd) => ({ cmd, binding: bindings.find((b) => b.id === cmd.id)! }))
      .filter(({ cmd, binding }) => !q || cmd.label.toLocaleLowerCase(locale()).includes(q) || binding.keys.some((k) => formatKeys(k).toLowerCase().includes(q)))
      .map(({ cmd, binding }) => {
        const message = h('div', { className: 'hotkey-msg' });
        // Çakışmalar her zaman gösterilir; editör tuşu uyarısı yalnız kullanıcının kendi atamaları için.
        const notes = binding.keys
          .flatMap((k) => [
            ...conflictsFor(bindings, cmd.id, k).map((other) => L`${formatKeys(k)}: “${label(other)}” ile çakışıyor`),
            binding.custom && editorUse(k) ? L`${formatKeys(k)}: “${editorUse(k)}” kısayolunun yerine geçer` : null,
          ])
          .filter(Boolean)
          .join(' · ');

        const keyBtn = h('button', { className: 'hotkey', dataset: { id: cmd.id } });
        // Kayıt durumu yerinde değiştirilir; liste baştan çizilmez ki o sırada başka bir düğmeye yapılan tıklama kaybolmasın.
        const fill = () => {
          const active = recording === cmd.id;
          keyBtn.classList.toggle('recording', active);
          keyBtn.title = active ? '' : L('Değiştirmek için tıkla');
          message.classList.remove('bad');
          message.textContent = notes;
          if (active) keyBtn.replaceChildren(L('Tuşlara bas…'));
          else if (!binding.keys.length) keyBtn.replaceChildren(h('span', { className: 'none' }, L('Atanmamış')));
          else keyBtn.replaceChildren(...binding.keys.flatMap((k, i) => [i ? h('span', { className: 'or' }, L('ya da')) : '', h('span', { className: 'combo' }, ...kbds(k))]));
        };
        fill();
        const finish = (keys: string | null) => {
          set(cmd.id, keys);
          list.querySelector<HTMLElement>(`.hotkey[data-id="${CSS.escape(cmd.id)}"]`)?.focus();
        };
        keyBtn.onclick = () => {
          if (recording === cmd.id) return;
          recording = cmd.id;
          fill();
          keyBtn.focus();
        };
        keyBtn.onblur = () => {
          if (recording !== cmd.id) return;
          recording = null;
          fill();
        };
        keyBtn.onkeydown = (e) => {
          if (recording !== cmd.id) return;
          const bare = !e.ctrlKey && !e.metaKey && !e.altKey;
          if (bare && e.key === 'Tab') return; // Odak ilerler, kayıt biter.
          e.preventDefault();
          e.stopPropagation(); // Esc pencereyi kapatmasın.
          if (bare && e.key === 'Escape') {
            recording = null;
            return fill();
          }
          if (bare && !e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete')) return finish('');
          const combo = comboOf(e);
          if (!combo) return;
          const problem = validateCombo(combo);
          if (problem) {
            message.classList.add('bad');
            message.textContent =
              problem === 'reserved'
                ? L`${formatKeys(combo)} “${RESERVED_KEYS[combo]}” için ayrılmış; başka bir kısayol dene.`
                : L('Kısayol Ctrl ya da Alt içermeli (ya da bir F tuşu olmalı).');
            return;
          }
          finish(combo);
        };

        const clear = h('button', { className: 'icon-btn', title: L('Kısayolu kaldır'), disabled: !binding.keys.length, onclick: () => set(cmd.id, '') });
        clear.append(icon('x', 13));
        const reset = h('button', { className: 'icon-btn', title: L('Varsayılana döndür'), disabled: !binding.custom, onclick: () => set(cmd.id, null) });
        reset.append(icon('reset', 13));
        return h(
          'div',
          { className: 'hotkey-row' + (binding.custom ? ' custom' : '') + (notes ? ' conflict' : '') },
          h('div', { className: 'info' }, h('div', { className: 'name' }, cmd.label, cmd.plugin ? h('span', { className: 'badge' }, L('eklenti')) : null), message),
          keyBtn,
          clear,
          reset,
        );
      });
    list.replaceChildren(...(rows.length ? rows : [h('div', { className: 'tree-empty' }, L('Eşleşen komut yok.'))]));
  }
  filter.oninput = draw;
  draw();
  return [
    h(
      'div',
      { className: 'settings-note' },
      L('Kısayola tıkla ve yeni tuşlara bas. Esc vazgeçer, Backspace kısayolu kaldırır. Kopyala, yapıştır ve geri al gibi temel kısayollar değiştirilemez.'),
    ),
    h('div', { className: 'hotkey-tools' }, filter, count, resetAll),
    list,
  ];
}

function snippetSection(): HTMLElement[] {
  const rows = h('div', { className: 'snippet-list' });
  const root = host?.vaultRoot() ?? null;
  let list: SnippetInfo[] = [];
  const draw = () => {
    const enabled = root ? enabledSnippets(root) : [];
    rows.replaceChildren(
      ...(list.length
        ? list.map((snippet) => {
            const box = h('input', { type: 'checkbox', className: 'switch', checked: enabled.includes(snippet.name) });
            box.onchange = async () => {
              if (!root) return;
              // Dosyası silinmiş parçacıklar listeden düşer.
              const next = enabledSnippets(root).filter((n) => n !== snippet.name && list.some((s) => s.name === n));
              if (box.checked) next.push(snippet.name);
              localStorage.setItem(snippetKey(root), JSON.stringify(next));
              await loadSnippets();
            };
            const lines = snippet.css.split('\n').length;
            return h(
              'label',
              { className: 'snippet-row', dataset: { snippet: snippet.name } },
              h('div', { className: 'info' }, h('div', { className: 'name' }, snippet.name), h('div', { className: 'desc' }, L`${snippet.name}.css · ${lines} satır`)),
              box,
            );
          })
        : [h('div', { className: 'tree-empty' }, L('Bu kasada CSS parçacığı yok. Klasörü açıp içine bir .css dosyası koy, sonra “Yeniden yükle” de.'))]),
    );
  };
  const reload = async (notify: boolean) => {
    list = await loadSnippets();
    draw();
    if (notify) toast(L('CSS parçacıkları yeniden yüklendi'));
  };
  void reload(false);
  return [
    h(
      'div',
      { className: 'settings-note' },
      L('Parçacıklar bu kasadaki .defter/snippets klasöründe duran .css dosyalarıdır ve uygulamanın görünümünü değiştirir. Etkinleştirdiklerin bu kasa için hatırlanır. Yalnızca içeriğini bildiğin dosyaları etkinleştir.'),
    ),
    rows,
    h(
      'div',
      { className: 'actions' },
      h('button', { onclick: () => void window.api.openSnippetFolder() }, L('Klasörü aç')),
      h('button', { onclick: () => void reload(true) }, L('Yeniden yükle')),
    ),
  ];
}

/** Ayarlar penceresini açar (verilmezse en son bakılan bölümle). */
export function openSettings(section: SectionId = lastSection) {
  openModal(
    (close) => {
      const title = h('h3');
      const body = h('div', { className: 'settings-body' });
      const nav = h('nav', { className: 'settings-nav' }, h('h4', {}, L('Ayarlar')));
      const show = (id: SectionId) => {
        lastSection = id;
        for (const b of nav.querySelectorAll('button')) b.classList.toggle('active', b.dataset.section === id);
        title.textContent = SECTIONS.find(([s]) => s === id)![1];
        body.dataset.section = id;
        const redraw = () => {
          const top = body.scrollTop;
          show(id);
          body.scrollTop = top;
        };
        body.replaceChildren(
          ...(id === 'appearance' ? appearanceSection(redraw) : id === 'editor' ? editorSection(redraw) : id === 'hotkeys' ? hotkeySection() : id === 'sync' ? syncSection() : id === 'about' ? updateSection() : snippetSection()),
        );
      };
      for (const [id, label] of SECTIONS) nav.append(h('button', { dataset: { section: id }, onclick: () => show(id) }, label));
      const closeBtn = h('button', { className: 'icon-btn', title: L('Kapat (Esc)'), onclick: close });
      closeBtn.append(icon('x', 15));
      show(section);
      queueMicrotask(() => nav.querySelector<HTMLElement>('button.active')?.focus());
      return h(
        'div',
        { className: 'modal settings' },
        nav,
        h('div', { className: 'settings-main' }, h('header', {}, title, closeBtn), body),
      );
    },
    () => {},
  );
}
