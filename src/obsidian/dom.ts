// Obsidian'ın DOM'a ve yerleşik nesnelere eklediği yardımcılar (createEl, addClass, empty, …).
// Eklentiler bunlara her yerde güvenir. Yalnız en az bir Obsidian eklentisi etkinken, bir kez kurulur;
// hepsi sayılamaz (non-enumerable) tanımlanır ve var olan bir üyenin üstüne yazılmaz.

export interface DomElementInfo {
  cls?: string | string[];
  text?: string | DocumentFragment;
  attr?: Record<string, string | number | boolean | null>;
  title?: string;
  parent?: Node;
  value?: string;
  type?: string;
  prepend?: boolean;
  placeholder?: string;
  href?: string;
}
type Info = DomElementInfo | string;

function apply(el: Element, o?: Info) {
  if (o == null) return;
  if (typeof o === 'string') return void (el.className = o);
  if (o.cls) el.classList.add(...(Array.isArray(o.cls) ? o.cls : String(o.cls).split(/\s+/)).filter(Boolean));
  if (o.text != null) el.append(o.text);
  if (o.attr) for (const [k, v] of Object.entries(o.attr)) v == null ? el.removeAttribute(k) : el.setAttribute(k, String(v));
  if (o.title != null) el.setAttribute('title', o.title);
  const any = el as any;
  if (o.type != null) any.type = o.type;
  if (o.value != null) any.value = o.value;
  if (o.placeholder != null) any.placeholder = o.placeholder;
  if (o.href != null) any.href = o.href;
  if (o.parent) o.prepend ? o.parent.insertBefore(el, o.parent.firstChild) : o.parent.appendChild(el);
}

export function createEl<K extends keyof HTMLElementTagNameMap>(tag: K, o?: Info, callback?: (el: HTMLElementTagNameMap[K]) => void): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  apply(el, o);
  callback?.(el);
  return el;
}
export const createDiv = (o?: Info, cb?: (el: HTMLDivElement) => void) => createEl('div', o, cb);
export const createSpan = (o?: Info, cb?: (el: HTMLSpanElement) => void) => createEl('span', o, cb);
export function createSvg(tag: string, o?: Info, callback?: (el: SVGElement) => void): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (typeof o === 'string') el.setAttribute('class', o);
  else apply(el, o);
  callback?.(el);
  return el;
}
export function createFragment(callback?: (el: DocumentFragment) => void) {
  const frag = document.createDocumentFragment();
  callback?.(frag);
  return frag;
}
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function define(target: object, members: Record<string, unknown>) {
  for (const [name, value] of Object.entries(members)) {
    if (name in target) continue; // Var olan (ya da ileride tarayıcıya eklenen) üyeye dokunma.
    Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false });
  }
}
function defineGetters(target: object, getters: Record<string, () => unknown>) {
  for (const [name, get] of Object.entries(getters)) {
    if (name in target) continue;
    Object.defineProperty(target, name, { get, configurable: true, enumerable: false });
  }
}

let installed = false;
export function installDomHelpers() {
  if (installed) return;
  installed = true;
  const child = (tag: string) =>
    function (this: Node, o?: Info, cb?: (el: any) => void) {
      const el = document.createElement(tag);
      apply(el, o);
      if (!(typeof o === 'object' && o?.parent)) typeof o === 'object' && o?.prepend ? this.insertBefore(el, this.firstChild) : this.appendChild(el);
      cb?.(el);
      return el;
    };
  define(Node.prototype, {
    empty(this: Node) {
      while (this.lastChild) this.removeChild(this.lastChild);
    },
    detach(this: Node) {
      this.parentNode?.removeChild(this);
    },
    appendText(this: Node, text: string) {
      this.appendChild(document.createTextNode(text));
    },
    createEl(this: Node, tag: string, o?: Info, cb?: (el: any) => void) {
      return child(tag).call(this, o, cb);
    },
    createDiv: child('div'),
    createSpan: child('span'),
    createSvg(this: Node, tag: string, o?: Info, cb?: (el: SVGElement) => void) {
      const el = createSvg(tag, o);
      this.appendChild(el);
      cb?.(el);
      return el;
    },
    insertAfter<T extends Node>(this: Node, node: T, ref: Node | null): T {
      return this.insertBefore(node, ref ? ref.nextSibling : this.firstChild);
    },
    instanceOf<T>(this: Node, type: { new (): T }) {
      return this instanceof type;
    },
  });
  defineGetters(Node.prototype, {
    doc(this: Node) {
      return this.ownerDocument ?? document;
    },
    win(this: Node) {
      return (this.ownerDocument ?? document).defaultView ?? window;
    },
    constructorWin(this: Node) {
      return (this.ownerDocument ?? document).defaultView ?? window;
    },
  });
  const classes = (list: string[]) => list.flatMap((c) => String(c ?? '').split(/\s+/)).filter(Boolean);
  define(Element.prototype, {
    getText(this: Element) {
      return this.textContent ?? '';
    },
    setText(this: Element, text: string | DocumentFragment) {
      this.replaceChildren(text ?? '');
    },
    addClass(this: Element, ...cls: string[]) {
      this.classList.add(...classes(cls));
    },
    addClasses(this: Element, cls: string[]) {
      this.classList.add(...classes(cls));
    },
    removeClass(this: Element, ...cls: string[]) {
      this.classList.remove(...classes(cls));
    },
    removeClasses(this: Element, cls: string[]) {
      this.classList.remove(...classes(cls));
    },
    toggleClass(this: Element, cls: string | string[], value: boolean) {
      for (const c of classes(Array.isArray(cls) ? cls : [cls])) this.classList.toggle(c, !!value);
    },
    hasClass(this: Element, cls: string) {
      return this.classList.contains(cls);
    },
    setAttr(this: Element, name: string, value: string | number | boolean | null) {
      value == null ? this.removeAttribute(name) : this.setAttribute(name, String(value));
    },
    setAttrs(this: Element, attrs: Record<string, string | number | boolean | null>) {
      for (const [k, v] of Object.entries(attrs)) v == null ? this.removeAttribute(k) : this.setAttribute(k, String(v));
    },
    getAttr(this: Element, name: string) {
      return this.getAttribute(name);
    },
    matchParent(this: Element, selector: string, lastParent?: Element) {
      for (let el: Element | null = this; el && el !== lastParent; el = el.parentElement) if (el.matches(selector)) return el;
      return null;
    },
    getCssPropertyValue(this: Element, property: string, pseudo?: string) {
      return getComputedStyle(this, pseudo).getPropertyValue(property).trim();
    },
    isActiveElement(this: Element) {
      return document.activeElement === this;
    },
    find(this: Element, selector: string) {
      return this.querySelector(selector);
    },
    findAll(this: Element, selector: string) {
      return [...this.querySelectorAll(selector)];
    },
    findAllSelf(this: Element, selector: string) {
      return [...(this.matches(selector) ? [this] : []), ...this.querySelectorAll(selector)];
    },
  });
  define(DocumentFragment.prototype, {
    find(this: DocumentFragment, selector: string) {
      return this.querySelector(selector);
    },
    findAll(this: DocumentFragment, selector: string) {
      return [...this.querySelectorAll(selector)];
    },
  });
  type Delegated = { type: string; selector: string; listener: Function; fn: EventListener; options?: boolean | AddEventListenerOptions };
  const delegated = new WeakMap<EventTarget, Delegated[]>();
  const delegate = {
    on(this: HTMLElement | Document, type: string, selector: string, listener: Function, options?: boolean | AddEventListenerOptions) {
      const fn = (e: Event) => {
        const hit = (e.target as Element | null)?.closest?.(selector);
        if (hit && (this as Node).contains(hit)) listener.call(this, e, hit);
      };
      const list = delegated.get(this) ?? [];
      list.push({ type, selector, listener, fn, options });
      delegated.set(this, list);
      this.addEventListener(type, fn, options);
    },
    off(this: HTMLElement | Document, type: string, selector: string, listener: Function, options?: boolean | AddEventListenerOptions) {
      const list = delegated.get(this) ?? [];
      const at = list.findIndex((d) => d.type === type && d.selector === selector && d.listener === listener);
      if (at < 0) return;
      this.removeEventListener(type, list[at].fn, options);
      list.splice(at, 1);
    },
  };
  define(HTMLElement.prototype, {
    ...delegate,
    show(this: HTMLElement) {
      this.style.display = '';
    },
    hide(this: HTMLElement) {
      this.style.display = 'none';
    },
    toggle(this: HTMLElement, show: boolean) {
      this.style.display = show ? '' : 'none';
    },
    toggleVisibility(this: HTMLElement, visible: boolean) {
      this.style.visibility = visible ? '' : 'hidden';
    },
    isShown(this: HTMLElement) {
      return !!this.offsetParent;
    },
    setCssStyles(this: HTMLElement, styles: Partial<CSSStyleDeclaration>) {
      Object.assign(this.style, styles);
    },
    setCssProps(this: HTMLElement, props: Record<string, string>) {
      for (const [k, v] of Object.entries(props)) this.style.setProperty(k, v);
    },
    onClickEvent(this: HTMLElement, listener: (e: MouseEvent) => unknown, options?: boolean | AddEventListenerOptions) {
      this.addEventListener('click', listener, options);
      this.addEventListener('auxclick', listener, options);
    },
    onNodeInserted(this: HTMLElement, listener: () => unknown, once?: boolean) {
      // Obsidian bunu bir CSS animasyonuyla yapar; burada öğe belgeye girene kadar kare başına bakılır.
      let stopped = false;
      const check = () => {
        if (stopped) return;
        if (this.isConnected) {
          listener();
          if (once !== false) return;
        }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
      return () => (stopped = true);
    },
    trigger(this: HTMLElement, type: string) {
      this.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
    },
  });
  define(Document.prototype, delegate);
  define(SVGElement.prototype, {
    setCssStyles(this: SVGElement, styles: Partial<CSSStyleDeclaration>) {
      Object.assign(this.style, styles);
    },
    setCssProps(this: SVGElement, props: Record<string, string>) {
      for (const [k, v] of Object.entries(props)) this.style.setProperty(k, v);
    },
  });
  define(Array.prototype, {
    first(this: unknown[]) {
      return this.length ? this[0] : undefined;
    },
    last(this: unknown[]) {
      return this.length ? this[this.length - 1] : undefined;
    },
    contains(this: unknown[], item: unknown) {
      return this.includes(item);
    },
    remove(this: unknown[], item: unknown) {
      for (let i = this.length - 1; i >= 0; i--) if (this[i] === item) this.splice(i, 1);
    },
    unique(this: unknown[]) {
      return [...new Set(this)];
    },
  });
  define(Array, { combine: (arrays: unknown[][]) => [...new Set(arrays.flat())] });
  define(String.prototype, {
    contains(this: string, target: string) {
      return this.includes(target);
    },
    format(this: string, ...args: string[]) {
      return this.replace(/\{(\d+)\}/g, (m, i) => (args[+i] !== undefined ? args[+i] : m));
    },
  });
  define(String, { isString: (obj: unknown) => typeof obj === 'string' });
  define(Number, { isNumber: (obj: unknown) => typeof obj === 'number' });
  define(Math, { clamp: (value: number, min: number, max: number) => Math.min(Math.max(value, min), max), square: (x: number) => x * x });
  define(Object, {
    isEmpty: (obj: object) => !obj || Object.keys(obj).length === 0,
    each(obj: Record<string, unknown>, cb: (value: unknown, key: string) => boolean | void, ctx?: unknown) {
      for (const key of Object.keys(obj)) if (cb.call(ctx, obj[key], key) === false) return false;
      return true;
    },
  });
  define(window, {
    createEl,
    createDiv,
    createSpan,
    createSvg,
    createFragment,
    sleep,
    fish: (selector: string) => document.querySelector(selector),
    fishAll: (selector: string) => [...document.querySelectorAll(selector)],
    isBoolean: (obj: unknown) => typeof obj === 'boolean',
    nextFrame: (cb: () => void) => requestAnimationFrame(() => cb()),
    activeWindow: window,
    activeDocument: document,
  });
}
