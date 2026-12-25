// Obsidian'ın arayüz sınıfları: Notice, Modal, SuggestModal, FuzzySuggestModal, Menu, Setting ve bileşenleri.
// Pencereler ve menüler Onedaisy Note'un kendi pencere/menü altyapısıyla açılır; sınıf adları Obsidian'ınkilerle aynıdır
// ki eklentilerin styles.css'i ve obsidian.css'teki eşlemeler tutsun.
import { moment } from '../../shared/obsidian/moment.js';
import { L } from '../i18n';
import { contextMenu, openModal } from '../ui';
import { Component, safely } from './events';
import { setIcon } from './icons';
import { rt } from './runtime';

type Fn = (...args: any[]) => any;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', parent?: Node, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  parent?.appendChild(e);
  return e;
};

export class Notice {
  noticeEl: HTMLElement;
  messageEl: HTMLElement;
  /** containerEl: Obsidian 1.8+ adı. */
  containerEl: HTMLElement;
  private timer: number | undefined;
  /** duration: ms; 0 ise tıklanana (ya da hide çağrılana) kadar kalır. */
  constructor(message: string | DocumentFragment, duration = 5000) {
    this.noticeEl = this.containerEl = el('div', 'toast info notice');
    this.messageEl = el('div', 'notice-message', this.noticeEl);
    this.setMessage(message);
    this.noticeEl.addEventListener('click', () => this.hide());
    document.getElementById('toasts')?.append(this.noticeEl);
    if (duration > 0) this.timer = window.setTimeout(() => this.hide(), duration);
  }
  setMessage(message: string | DocumentFragment) {
    this.messageEl.replaceChildren(message ?? '');
    return this;
  }
  hide() {
    window.clearTimeout(this.timer);
    this.noticeEl.remove();
  }
}

// ---------- kısayol kapsamı ----------

interface KeyHandler {
  scope: Scope;
  modifiers: string[] | null;
  key: string | null;
  func: (evt: KeyboardEvent, ctx: unknown) => unknown;
}
const modsOf = (e: KeyboardEvent) => [e.ctrlKey || e.metaKey ? 'Mod' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : ''].filter(Boolean).sort().join('+');
const normMods = (mods: string[] | null) => (mods ?? []).map((m) => (/^(ctrl|meta|mod)$/i.test(m) ? 'Mod' : m[0].toUpperCase() + m.slice(1).toLowerCase())).sort().join('+');

/** Bir pencereye bağlı tuş işleyicileri (yalnız Modal ve türevlerinde etkindir). */
export class Scope {
  private handlers: KeyHandler[] = [];
  constructor(readonly parent?: Scope) {}
  register(modifiers: string[] | null, key: string | null, func: (evt: KeyboardEvent, ctx: unknown) => unknown): KeyHandler {
    const handler = { scope: this, modifiers, key, func };
    this.handlers.push(handler);
    return handler;
  }
  unregister(handler: KeyHandler) {
    this.handlers = this.handlers.filter((h) => h !== handler);
  }
  /** İşlendiyse (işleyici false döndürdüyse) true. */
  handle(e: KeyboardEvent): boolean {
    for (const h of this.handlers) {
      if (h.key != null && h.key.toLowerCase() !== e.key.toLowerCase()) continue;
      if (h.modifiers != null && normMods(h.modifiers) !== modsOf(e)) continue;
      if (safely(L('kısayol'), () => h.func(e, { modifiers: modsOf(e), key: e.key })) === false) {
        e.preventDefault();
        return true;
      }
    }
    return this.parent?.handle(e) ?? false;
  }
}

export const Keymap = {
  isModifier(evt: MouseEvent | KeyboardEvent | TouchEvent, modifier: string) {
    const m = modifier.toLowerCase();
    return m === 'mod' || m === 'ctrl' || m === 'meta' ? evt.ctrlKey || evt.metaKey : m === 'shift' ? evt.shiftKey : m === 'alt' ? evt.altKey : false;
  },
  /** Bağlantı nerede açılsın: Ctrl/orta tık -> yeni sekme. */
  isModEvent(evt?: MouseEvent | KeyboardEvent | null): boolean | 'tab' | 'split' | 'window' {
    if (!evt) return false;
    const mod = evt.ctrlKey || evt.metaKey || (evt instanceof MouseEvent && evt.button === 1);
    if (!mod) return false;
    return evt.altKey ? (evt.shiftKey ? 'window' : 'split') : 'tab';
  },
};

// ---------- pencereler ----------

export class Modal {
  app: any;
  scope = new Scope();
  containerEl: HTMLElement;
  modalEl: HTMLElement;
  titleEl: HTMLElement;
  contentEl: HTMLElement;
  shouldRestoreSelection = true;
  private closer: (() => void) | null = null;
  private closeCallback: (() => unknown) | null = null;
  constructor(app: any) {
    this.app = app ?? rt.app;
    this.containerEl = el('div', 'modal-container ob-scope');
    this.modalEl = el('div', 'modal ob-modal', this.containerEl);
    this.modalEl.tabIndex = -1;
    const x = el('div', 'modal-close-button', this.modalEl, '×');
    x.onclick = () => this.close();
    this.titleEl = el('div', 'modal-title', this.modalEl);
    this.contentEl = el('div', 'modal-content', this.modalEl);
    this.containerEl.addEventListener('keydown', (e) => {
      if (this.scope.handle(e)) e.stopPropagation();
    });
  }
  open() {
    if (this.closer) return;
    this.closer = openModal(
      () => this.containerEl,
      () => this.finish(),
    );
    // Odak pencerenin dışına düşse de (ör. içerik yeniden çizilince) Esc en üstteki pencereyi kapatır.
    window.addEventListener('keydown', this.onEscape, true);
    safely('onOpen', () => this.onOpen());
    queueMicrotask(() => {
      if (!this.containerEl.contains(document.activeElement)) (this.modalEl.querySelector<HTMLElement>('input, textarea, select, button') ?? this.modalEl).focus?.();
    });
  }
  private onEscape = (e: KeyboardEvent) => {
    const overlay = this.containerEl.parentElement;
    if (e.key !== 'Escape' || !overlay || overlay.parentElement?.lastElementChild !== overlay) return;
    if (this.scope.handle(e)) return;
    e.preventDefault();
    e.stopPropagation();
    this.close();
  };
  private finish() {
    window.removeEventListener('keydown', this.onEscape, true);
    if (!this.closer) return;
    this.closer = null;
    safely('onClose', () => this.onClose());
    safely('onClose', () => this.closeCallback?.());
  }
  close() {
    const close = this.closer;
    if (!close) return;
    close();
    this.finish();
  }
  onOpen(): void | Promise<void> {}
  onClose(): void {}
  setTitle(title: string) {
    this.titleEl.textContent = title;
    return this;
  }
  setContent(content: string | DocumentFragment) {
    this.contentEl.replaceChildren(content);
    return this;
  }
  setCloseCallback(cb: () => unknown) {
    this.closeCallback = cb;
    return this;
  }
}

export interface FuzzyMatch<T> {
  item: T;
  match: { score: number; matches: [number, number][] };
}

/** Bulanık arama: sorgunun harfleri sırayla geçiyorsa eşleşir; bitişik ve baştaki eşleşmeler daha iyi puan alır. */
export function prepareFuzzySearch(query: string) {
  const q = String(query ?? '').toLocaleLowerCase().trim();
  return (text: string): { score: number; matches: [number, number][] } | null => {
    if (!q) return { score: 0, matches: [] };
    const s = String(text ?? '').toLocaleLowerCase();
    const at = s.indexOf(q);
    if (at >= 0) return { score: -at * 0.1 - s.length * 0.001, matches: [[at, at + q.length]] };
    const matches: [number, number][] = [];
    let pos = 0;
    let score = -1;
    for (const ch of q.replace(/\s+/g, '')) {
      const found = s.indexOf(ch, pos);
      if (found < 0) return null;
      score -= (found - pos) * 0.1;
      const last = matches[matches.length - 1];
      if (last && last[1] === found) last[1] = found + 1;
      else matches.push([found, found + 1]);
      pos = found + 1;
    }
    return { score: score - matches.length * 0.5, matches };
  };
}
/** Basit arama: boşlukla ayrılmış her kelime metinde geçmelidir. */
export function prepareSimpleSearch(query: string) {
  const words = String(query ?? '').toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return (text: string): { score: number; matches: [number, number][] } | null => {
    const s = String(text ?? '').toLocaleLowerCase();
    const matches: [number, number][] = [];
    for (const w of words) {
      const at = s.indexOf(w);
      if (at < 0) return null;
      matches.push([at, at + w.length]);
    }
    return { score: -matches.length, matches: matches.sort((a, b) => a[0] - b[0]) };
  };
}
export const fuzzySearch = (q: { query: string }, text: string) => prepareFuzzySearch(q.query)(text);
export const prepareQuery = (query: string) => ({ query, tokens: query.split(/\s+/), fuzzy: query.split('') });
export function sortSearchResults(results: { match: { score: number } }[]) {
  results.sort((a, b) => b.match.score - a.match.score);
}
/** Metni, eşleşen aralıkları vurgulayarak öğeye yazar. */
export function renderMatches(target: HTMLElement | DocumentFragment, text: string, matches: [number, number][] | null, offset = 0) {
  let at = 0;
  for (const [from, to] of matches ?? []) {
    const a = Math.max(from + offset, at);
    const b = Math.min(to + offset, text.length);
    if (b <= a) continue;
    target.append(text.slice(at, a));
    el('span', 'suggestion-highlight', target, text.slice(a, b));
    at = b;
  }
  target.append(text.slice(at));
}
export const renderResults = (target: HTMLElement, text: string, result: { matches: [number, number][] }, offset?: number) => renderMatches(target, text, result?.matches, offset);

export abstract class SuggestModal<T> extends Modal {
  inputEl: HTMLInputElement;
  resultContainerEl: HTMLElement;
  emptyStateText = L('Eşleşme yok');
  limit = 100;
  private instructionsEl: HTMLElement;
  private items: T[] = [];
  private selected = 0;
  private serial = 0;
  constructor(app: any) {
    super(app);
    this.modalEl.classList.add('prompt');
    this.modalEl.replaceChildren();
    const box = el('div', 'prompt-input-container', this.modalEl);
    this.inputEl = el('input', 'prompt-input', box);
    this.inputEl.type = 'text';
    this.inputEl.spellcheck = false;
    this.resultContainerEl = el('div', 'prompt-results', this.modalEl);
    this.instructionsEl = el('div', 'prompt-instructions', this.modalEl);
    this.instructionsEl.hidden = true;
    this.inputEl.addEventListener('input', () => void this.update());
    this.scope.register([], 'ArrowDown', () => (this.move(1), false));
    this.scope.register([], 'ArrowUp', () => (this.move(-1), false));
    this.scope.register(null, 'Enter', (e) => {
      if (e.isComposing) return;
      if (this.items[this.selected] !== undefined) this.selectSuggestion(this.items[this.selected], e);
      return false;
    });
  }
  setPlaceholder(placeholder: string) {
    this.inputEl.placeholder = placeholder;
  }
  setInstructions(instructions: { command: string; purpose: string }[]) {
    this.instructionsEl.replaceChildren();
    this.instructionsEl.hidden = !instructions?.length;
    for (const i of instructions ?? []) {
      const row = el('div', 'prompt-instruction', this.instructionsEl);
      el('span', 'prompt-instruction-command', row, i.command);
      el('span', '', row, i.purpose);
    }
  }
  open() {
    super.open();
    this.inputEl.focus();
    void this.update();
  }
  private move(delta: number) {
    if (!this.items.length) return;
    this.selected = (this.selected + delta + this.items.length) % this.items.length;
    this.mark();
  }
  private mark() {
    [...this.resultContainerEl.children].forEach((c, i) => c.classList.toggle('is-selected', i === this.selected));
    this.resultContainerEl.children[this.selected]?.scrollIntoView({ block: 'nearest' });
  }
  private async update() {
    const serial = ++this.serial;
    let items: T[] = [];
    try {
      items = (await this.getSuggestions(this.inputEl.value)) ?? [];
    } catch (err) {
      console.error('[obsidian] getSuggestions', err);
    }
    if (serial !== this.serial) return; // Daha yeni bir sorgu var.
    this.items = items.slice(0, this.limit);
    this.selected = 0;
    this.resultContainerEl.replaceChildren();
    if (!this.items.length) {
      el('div', 'suggestion-empty', this.resultContainerEl, this.emptyStateText);
      return;
    }
    this.items.forEach((item, i) => {
      const row = el('div', 'suggestion-item', this.resultContainerEl);
      safely('renderSuggestion', () => this.renderSuggestion(item, row));
      row.addEventListener('click', (e) => this.selectSuggestion(item, e));
      row.addEventListener('mousemove', () => {
        if (this.selected !== i) {
          this.selected = i;
          this.mark();
        }
      });
    });
    this.mark();
  }
  selectSuggestion(value: T, evt: MouseEvent | KeyboardEvent) {
    this.close();
    safely('onChooseSuggestion', () => this.onChooseSuggestion(value, evt));
  }
  onNoSuggestion() {}
  abstract getSuggestions(query: string): T[] | Promise<T[]>;
  abstract renderSuggestion(value: T, el: HTMLElement): unknown;
  abstract onChooseSuggestion(item: T, evt: MouseEvent | KeyboardEvent): unknown;
}

export abstract class FuzzySuggestModal<T> extends SuggestModal<FuzzyMatch<T>> {
  abstract getItems(): T[];
  abstract getItemText(item: T): string;
  abstract onChooseItem(item: T, evt: MouseEvent | KeyboardEvent): unknown;
  getSuggestions(query: string): FuzzyMatch<T>[] {
    const search = prepareFuzzySearch(query);
    const out: FuzzyMatch<T>[] = [];
    for (const item of this.getItems()) {
      const match = search(this.getItemText(item));
      if (match) out.push({ item, match });
    }
    return query.trim() ? out.sort((a, b) => b.match.score - a.match.score) : out;
  }
  renderSuggestion(value: FuzzyMatch<T>, target: HTMLElement) {
    renderMatches(target, this.getItemText(value.item), value.match.matches);
  }
  onChooseSuggestion(value: FuzzyMatch<T>, evt: MouseEvent | KeyboardEvent) {
    return this.onChooseItem(value.item, evt);
  }
}

// ---------- menü ----------

export class MenuItem {
  title = '';
  icon = '';
  callback: Fn | null = null;
  checked: boolean | null = null;
  disabled = false;
  warning = false;
  section = '';
  isLabel = false;
  setTitle(title: string | DocumentFragment) {
    this.title = typeof title === 'string' ? title : (title.textContent ?? '');
    return this;
  }
  setIcon(icon: string | null) {
    this.icon = icon ?? '';
    return this;
  }
  setChecked(checked: boolean | null) {
    this.checked = checked;
    return this;
  }
  setDisabled(disabled: boolean) {
    this.disabled = disabled;
    return this;
  }
  setIsLabel(isLabel: boolean) {
    this.isLabel = isLabel;
    return this;
  }
  setWarning(warning: boolean) {
    this.warning = warning;
    return this;
  }
  setSection(section: string) {
    this.section = section;
    return this;
  }
  onClick(callback: Fn) {
    this.callback = callback;
    return this;
  }
  /** Alt menüler desteklenmez: boş bir menü döner (öğeleri gösterilmez). */
  setSubmenu() {
    return new Menu();
  }
}

/** Onedaisy Note'un bağlam menüsüyle gösterilir (ikonlar ve alt menüler çizilmez). */
export class Menu extends Component {
  items: (MenuItem | null)[] = [];
  private hideCallback: (() => unknown) | null = null;
  static forEvent(evt: MouseEvent) {
    const menu = new Menu();
    queueMicrotask(() => menu.showAtMouseEvent(evt));
    return menu;
  }
  addItem(cb: (item: MenuItem) => unknown) {
    const item = new MenuItem();
    safely(L('menü öğesi'), () => cb(item));
    this.items.push(item);
    return this;
  }
  addSeparator() {
    this.items.push(null);
    return this;
  }
  setNoIcon() {
    return this;
  }
  setUseNativeMenu(_native: boolean) {
    return this;
  }
  showAtMouseEvent(evt: MouseEvent) {
    return this.showAtPosition({ x: evt.clientX, y: evt.clientY }, evt);
  }
  showAtPosition(position: { x: number; y: number }, evt?: MouseEvent) {
    const visible = this.items.filter((it) => !it || it.title);
    if (!visible.some(Boolean)) return this;
    const fake = { preventDefault: () => evt?.preventDefault(), clientX: position.x, clientY: position.y } as MouseEvent;
    contextMenu(
      fake,
      visible.map((it) =>
        it
          ? {
              label: (it.checked ? '✓ ' : '') + it.title,
              danger: it.warning,
              run: () => {
                if (!it.disabled && !it.isLabel) safely(L('menü'), () => it.callback?.(evt ?? fake));
                safely(L('menü'), () => this.hideCallback?.());
              },
            }
          : null,
      ),
    );
    return this;
  }
  hide() {
    document.querySelector('.ctx-menu')?.remove();
    return this;
  }
  close() {
    this.hide();
  }
  onHide(callback: () => unknown) {
    this.hideCallback = callback;
  }
}

// ---------- ayar bileşenleri ----------

export class BaseComponent {
  disabled = false;
  then(cb: (component: this) => unknown) {
    cb(this);
    return this;
  }
  setDisabled(disabled: boolean) {
    this.disabled = disabled;
    return this;
  }
}

export abstract class ValueComponent<T> extends BaseComponent {
  registerOptionListener(listeners: Record<string, (value?: T) => T>, key: string) {
    this.onChange?.((value: T) => listeners[key]?.(value));
    return this;
  }
  onChange?(cb: (value: T) => unknown): this;
  abstract getValue(): T;
  abstract setValue(value: T): this;
}

export class AbstractTextComponent<E extends HTMLInputElement | HTMLTextAreaElement> extends ValueComponent<string> {
  private changeCallback: ((value: string) => unknown) | null = null;
  constructor(public inputEl: E) {
    super();
    inputEl.addEventListener('input', () => this.onChanged());
  }
  setDisabled(disabled: boolean) {
    super.setDisabled(disabled);
    this.inputEl.disabled = disabled;
    return this;
  }
  getValue() {
    return this.inputEl.value;
  }
  setValue(value: string) {
    this.inputEl.value = value ?? '';
    return this;
  }
  setPlaceholder(placeholder: string) {
    this.inputEl.placeholder = placeholder;
    return this;
  }
  onChanged() {
    safely(L('ayar değişikliği'), () => this.changeCallback?.(this.getValue()));
  }
  onChange(callback: (value: string) => unknown) {
    this.changeCallback = callback;
    return this;
  }
}
export class TextComponent extends AbstractTextComponent<HTMLInputElement> {
  constructor(containerEl: HTMLElement) {
    const input = el('input', '', containerEl);
    input.type = 'text';
    input.spellcheck = false;
    super(input);
  }
}
export class TextAreaComponent extends AbstractTextComponent<HTMLTextAreaElement> {
  constructor(containerEl: HTMLElement) {
    const area = el('textarea', '', containerEl);
    area.spellcheck = false;
    super(area);
  }
}
export class SearchComponent extends AbstractTextComponent<HTMLInputElement> {
  clearButtonEl: HTMLElement;
  constructor(containerEl: HTMLElement) {
    const box = el('div', 'search-input-container', containerEl);
    const input = el('input', '', box);
    input.type = 'search';
    input.spellcheck = false;
    super(input);
    this.clearButtonEl = el('div', 'search-input-clear-button', box);
    this.clearButtonEl.onclick = () => {
      this.setValue('');
      this.onChanged();
    };
  }
}
/** Tarih biçimi girişi: yazılan biçimin örneği sampleEl'de gösterilir. */
export class MomentFormatComponent extends TextComponent {
  sampleEl: HTMLElement | null = null;
  private defaultFormat = 'YYYY-MM-DD';
  setDefaultFormat(format: string) {
    this.defaultFormat = format;
    this.setPlaceholder(format);
    return this;
  }
  setSampleEl(sampleEl: HTMLElement) {
    this.sampleEl = sampleEl;
    this.updateSample();
    return this;
  }
  setValue(value: string) {
    super.setValue(value);
    this.updateSample();
    return this;
  }
  onChanged() {
    super.onChanged();
    this.updateSample();
  }
  updateSample() {
    if (this.sampleEl) this.sampleEl.textContent = moment().format(this.getValue() || this.defaultFormat);
  }
}

export class ToggleComponent extends ValueComponent<boolean> {
  toggleEl: HTMLElement;
  private input: HTMLInputElement;
  private changeCallback: ((value: boolean) => unknown) | null = null;
  constructor(containerEl: HTMLElement) {
    super();
    this.toggleEl = el('div', 'checkbox-container', containerEl);
    this.input = el('input', '', this.toggleEl);
    this.input.type = 'checkbox';
    this.input.tabIndex = 0;
    this.toggleEl.addEventListener('click', (e) => {
      if (this.disabled) return;
      if (e.target !== this.input) this.input.checked = !this.input.checked;
      this.onClick();
    });
  }
  setDisabled(disabled: boolean) {
    super.setDisabled(disabled);
    this.input.disabled = disabled;
    this.toggleEl.classList.toggle('is-disabled', disabled);
    return this;
  }
  getValue() {
    return this.input.checked;
  }
  setValue(on: boolean) {
    this.input.checked = !!on;
    this.toggleEl.classList.toggle('is-enabled', !!on);
    return this;
  }
  setTooltip(tooltip: string) {
    this.toggleEl.title = tooltip;
    return this;
  }
  onClick() {
    this.toggleEl.classList.toggle('is-enabled', this.input.checked);
    safely(L('ayar değişikliği'), () => this.changeCallback?.(this.input.checked));
  }
  onChange(callback: (value: boolean) => unknown) {
    this.changeCallback = callback;
    return this;
  }
}

export class DropdownComponent extends ValueComponent<string> {
  selectEl: HTMLSelectElement;
  private changeCallback: ((value: string) => unknown) | null = null;
  constructor(containerEl: HTMLElement) {
    super();
    this.selectEl = el('select', 'dropdown', containerEl);
    this.selectEl.addEventListener('change', () => safely(L('ayar değişikliği'), () => this.changeCallback?.(this.selectEl.value)));
  }
  setDisabled(disabled: boolean) {
    super.setDisabled(disabled);
    this.selectEl.disabled = disabled;
    return this;
  }
  addOption(value: string, display: string) {
    const opt = el('option', '', this.selectEl, display);
    opt.value = value;
    return this;
  }
  addOptions(options: Record<string, string>) {
    for (const [value, display] of Object.entries(options)) this.addOption(value, display);
    return this;
  }
  getValue() {
    return this.selectEl.value;
  }
  setValue(value: string) {
    this.selectEl.value = value;
    return this;
  }
  onChange(callback: (value: string) => unknown) {
    this.changeCallback = callback;
    return this;
  }
}

export class SliderComponent extends ValueComponent<number> {
  sliderEl: HTMLInputElement;
  private changeCallback: ((value: number) => unknown) | null = null;
  private instant = false;
  private dynamic = false;
  constructor(containerEl: HTMLElement) {
    super();
    this.sliderEl = el('input', 'slider', containerEl);
    this.sliderEl.type = 'range';
    const fire = () => safely(L('ayar değişikliği'), () => this.changeCallback?.(this.getValue()));
    this.sliderEl.addEventListener('input', () => {
      this.showTooltip();
      if (this.instant) fire();
    });
    this.sliderEl.addEventListener('change', () => !this.instant && fire());
  }
  setDisabled(disabled: boolean) {
    super.setDisabled(disabled);
    this.sliderEl.disabled = disabled;
    return this;
  }
  setInstant(instant: boolean) {
    this.instant = instant;
    return this;
  }
  setLimits(min: number | null, max: number | null, step: number | 'any') {
    if (min != null) this.sliderEl.min = String(min);
    if (max != null) this.sliderEl.max = String(max);
    this.sliderEl.step = String(step);
    return this;
  }
  getValue() {
    return Number(this.sliderEl.value);
  }
  setValue(value: number) {
    this.sliderEl.value = String(value);
    this.showTooltip();
    return this;
  }
  getValuePretty() {
    return this.sliderEl.value;
  }
  setDynamicTooltip() {
    this.dynamic = true;
    this.showTooltip();
    return this;
  }
  showTooltip() {
    if (this.dynamic) this.sliderEl.title = this.sliderEl.value;
  }
  onChange(callback: (value: number) => unknown) {
    this.changeCallback = callback;
    return this;
  }
}

export class ButtonComponent extends BaseComponent {
  buttonEl: HTMLButtonElement;
  constructor(containerEl: HTMLElement) {
    super();
    this.buttonEl = el('button', '', containerEl);
    this.buttonEl.type = 'button';
  }
  setDisabled(disabled: boolean) {
    super.setDisabled(disabled);
    this.buttonEl.disabled = disabled;
    return this;
  }
  setCta() {
    this.buttonEl.classList.add('mod-cta');
    return this;
  }
  removeCta() {
    this.buttonEl.classList.remove('mod-cta');
    return this;
  }
  setWarning() {
    this.buttonEl.classList.add('mod-warning');
    return this;
  }
  setTooltip(tooltip: string) {
    this.buttonEl.title = tooltip;
    return this;
  }
  setButtonText(name: string) {
    this.buttonEl.textContent = name;
    return this;
  }
  setIcon(icon: string) {
    setIcon(this.buttonEl, icon);
    return this;
  }
  setClass(cls: string) {
    this.buttonEl.classList.add(...cls.split(/\s+/).filter(Boolean));
    return this;
  }
  onClick(callback: (evt: MouseEvent) => unknown) {
    this.buttonEl.addEventListener('click', (e) => safely(L('düğme'), () => callback(e)));
    return this;
  }
}

export class ExtraButtonComponent extends BaseComponent {
  extraSettingsEl: HTMLElement;
  constructor(containerEl: HTMLElement) {
    super();
    this.extraSettingsEl = el('div', 'clickable-icon extra-setting-button', containerEl);
    this.extraSettingsEl.tabIndex = 0;
    setIcon(this.extraSettingsEl, 'settings');
  }
  setDisabled(disabled: boolean) {
    super.setDisabled(disabled);
    this.extraSettingsEl.classList.toggle('is-disabled', disabled);
    return this;
  }
  setTooltip(tooltip: string) {
    this.extraSettingsEl.title = tooltip;
    this.extraSettingsEl.setAttribute('aria-label', tooltip);
    return this;
  }
  setIcon(icon: string) {
    setIcon(this.extraSettingsEl, icon);
    return this;
  }
  onClick(callback: () => unknown) {
    this.extraSettingsEl.addEventListener('click', () => !this.disabled && safely(L('düğme'), callback));
    return this;
  }
}

const hex2 = (n: number) => Math.round(Math.min(Math.max(n, 0), 255)).toString(16).padStart(2, '0');
export class ColorComponent extends ValueComponent<string> {
  colorPickerEl: HTMLInputElement;
  private changeCallback: ((value: string) => unknown) | null = null;
  constructor(containerEl: HTMLElement) {
    super();
    this.colorPickerEl = el('input', '', containerEl);
    this.colorPickerEl.type = 'color';
    this.colorPickerEl.addEventListener('input', () => safely(L('ayar değişikliği'), () => this.changeCallback?.(this.getValue())));
  }
  setDisabled(disabled: boolean) {
    super.setDisabled(disabled);
    this.colorPickerEl.disabled = disabled;
    return this;
  }
  getValue() {
    return this.colorPickerEl.value;
  }
  getValueRgb() {
    const v = this.colorPickerEl.value;
    return { r: parseInt(v.slice(1, 3), 16), g: parseInt(v.slice(3, 5), 16), b: parseInt(v.slice(5, 7), 16) };
  }
  setValue(value: string) {
    this.colorPickerEl.value = value;
    return this;
  }
  setValueRgb(rgb: { r: number; g: number; b: number }) {
    return this.setValue('#' + hex2(rgb.r) + hex2(rgb.g) + hex2(rgb.b));
  }
  onChange(callback: (value: string) => unknown) {
    this.changeCallback = callback;
    return this;
  }
}

export class ProgressBarComponent extends ValueComponent<number> {
  progressBar: HTMLProgressElement;
  constructor(containerEl: HTMLElement) {
    super();
    this.progressBar = el('progress', 'setting-progress-bar', containerEl);
    this.progressBar.max = 100;
  }
  getValue() {
    return this.progressBar.value;
  }
  setValue(value: number) {
    this.progressBar.value = value;
    return this;
  }
}

export class Setting {
  settingEl: HTMLElement;
  infoEl: HTMLElement;
  nameEl: HTMLElement;
  descEl: HTMLElement;
  controlEl: HTMLElement;
  components: BaseComponent[] = [];
  constructor(containerEl: HTMLElement) {
    this.settingEl = el('div', 'setting-item', containerEl);
    this.infoEl = el('div', 'setting-item-info', this.settingEl);
    this.nameEl = el('div', 'setting-item-name', this.infoEl);
    this.descEl = el('div', 'setting-item-description', this.infoEl);
    this.controlEl = el('div', 'setting-item-control', this.settingEl);
  }
  setName(name: string | DocumentFragment) {
    this.nameEl.replaceChildren(name ?? '');
    return this;
  }
  setDesc(desc: string | DocumentFragment) {
    this.descEl.replaceChildren(desc ?? '');
    return this;
  }
  setClass(cls: string) {
    this.settingEl.classList.add(...String(cls).split(/\s+/).filter(Boolean));
    return this;
  }
  setTooltip(tooltip: string) {
    this.nameEl.title = tooltip;
    return this;
  }
  setHeading() {
    this.settingEl.classList.add('setting-item-heading');
    return this;
  }
  setDisabled(disabled: boolean) {
    this.settingEl.classList.toggle('is-disabled', disabled);
    for (const c of this.components) c.setDisabled(disabled);
    return this;
  }
  private add<C extends BaseComponent>(component: C, cb?: (component: C) => unknown) {
    this.components.push(component);
    if (cb) safely(L('ayar bileşeni'), () => cb(component));
    return this;
  }
  addButton(cb: (c: ButtonComponent) => unknown) {
    return this.add(new ButtonComponent(this.controlEl), cb);
  }
  addExtraButton(cb: (c: ExtraButtonComponent) => unknown) {
    return this.add(new ExtraButtonComponent(this.controlEl), cb);
  }
  addToggle(cb: (c: ToggleComponent) => unknown) {
    return this.add(new ToggleComponent(this.controlEl), cb);
  }
  addText(cb: (c: TextComponent) => unknown) {
    return this.add(new TextComponent(this.controlEl), cb);
  }
  addSearch(cb: (c: SearchComponent) => unknown) {
    return this.add(new SearchComponent(this.controlEl), cb);
  }
  addTextArea(cb: (c: TextAreaComponent) => unknown) {
    return this.add(new TextAreaComponent(this.controlEl), cb);
  }
  addMomentFormat(cb: (c: MomentFormatComponent) => unknown) {
    return this.add(new MomentFormatComponent(this.controlEl), cb);
  }
  addDropdown(cb: (c: DropdownComponent) => unknown) {
    return this.add(new DropdownComponent(this.controlEl), cb);
  }
  addColorPicker(cb: (c: ColorComponent) => unknown) {
    return this.add(new ColorComponent(this.controlEl), cb);
  }
  addProgressBar(cb: (c: ProgressBarComponent) => unknown) {
    return this.add(new ProgressBarComponent(this.controlEl), cb);
  }
  addSlider(cb: (c: SliderComponent) => unknown) {
    return this.add(new SliderComponent(this.controlEl), cb);
  }
  then(cb: (setting: this) => unknown) {
    cb(this);
    return this;
  }
  clear() {
    this.controlEl.replaceChildren();
    this.components = [];
    return this;
  }
}

export abstract class SettingTab {
  app: any;
  containerEl: HTMLElement;
  constructor() {
    this.app = rt.app;
    this.containerEl = el('div', 'vertical-tab-content ob-scope');
  }
  abstract display(): unknown;
  hide(): unknown {
    this.containerEl.replaceChildren();
    return undefined;
  }
}
export abstract class PluginSettingTab extends SettingTab {
  constructor(app: any, public plugin: any) {
    super();
    this.app = app ?? rt.app;
  }
}

/** Ayar sekmesini bir pencerede gösterir (eklenti penceresindeki "Ayarlar" düğmesi). */
export function openSettingTab(tab: SettingTab, title: string) {
  const modal = new Modal(rt.app);
  modal.modalEl.classList.add('mod-settings');
  modal.setTitle(title);
  modal.contentEl.append(tab.containerEl);
  modal.onClose = () => void safely(L('ayar sekmesi'), () => tab.hide());
  modal.open();
  safely(L('ayar sekmesi'), () => tab.display());
  return modal;
}
