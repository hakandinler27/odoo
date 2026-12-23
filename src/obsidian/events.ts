// Obsidian'ın Events ve Component sınıfları.
import { L } from '../i18n';

type Fn = (...args: any[]) => any;
export interface EventRef {
  e: Events;
  name: string;
  fn: Fn;
  ctx?: unknown;
}

/** Dinleyici hataları buraya bildirilir (yönetici bir bildirim gösterir). */
export const hooks = { error: (what: string, err: unknown) => console.error('[obsidian]', what, err) };

export class Events {
  private _events: Record<string, EventRef[]> = Object.create(null);
  on(name: string, callback: Fn, ctx?: unknown): EventRef {
    const ref: EventRef = { e: this, name, fn: callback, ctx };
    (this._events[name] ??= []).push(ref);
    return ref;
  }
  off(name: string, callback: Fn) {
    const list = this._events[name];
    if (list) this._events[name] = list.filter((r) => r.fn !== callback);
  }
  offref(ref: EventRef) {
    const list = ref && this._events[ref.name];
    if (list) this._events[ref.name] = list.filter((r) => r !== ref);
  }
  trigger(name: string, ...data: unknown[]) {
    for (const ref of [...(this._events[name] ?? [])]) this.tryTrigger(ref, data);
  }
  tryTrigger(ref: EventRef, args: unknown[]) {
    try {
      const res = ref.fn.apply(ref.ctx, args);
      if (res instanceof Promise) res.catch((err) => hooks.error(L`olay ${ref.name}`, err));
    } catch (err) {
      hooks.error(L`olay ${ref.name}`, err);
    }
  }
}

export class Component {
  _loaded = false;
  private _children: Component[] = [];
  private _cleanup: (() => void)[] = [];
  load() {
    if (this._loaded) return;
    this._loaded = true;
    const res = this.onload() as unknown;
    for (const c of [...this._children]) c.load();
    return res;
  }
  onload(): void | Promise<void> {}
  unload() {
    if (!this._loaded) return;
    this._loaded = false;
    for (const c of this._children.splice(0)) safely('unload', () => c.unload());
    for (const fn of this._cleanup.splice(0).reverse()) safely('unload', fn);
    safely('onunload', () => this.onunload());
  }
  onunload(): void {}
  addChild<T extends Component>(component: T): T {
    this._children.push(component);
    if (this._loaded) safely('onload', () => component.load());
    return component;
  }
  removeChild<T extends Component>(component: T): T {
    const at = this._children.indexOf(component);
    if (at >= 0) {
      this._children.splice(at, 1);
      safely('unload', () => component.unload());
    }
    return component;
  }
  register(cb: () => unknown) {
    this._cleanup.push(cb);
  }
  registerEvent(ref: EventRef) {
    if (ref?.e && typeof ref.e.offref === 'function') this.register(() => ref.e.offref(ref));
  }
  registerDomEvent(el: EventTarget, type: string, callback: Fn, options?: boolean | AddEventListenerOptions) {
    const fn = (e: Event) => safely(L`DOM olayı ${type}`, () => callback.call(el, e));
    el.addEventListener(type, fn, options);
    this.register(() => el.removeEventListener(type, fn, options));
  }
  registerInterval(id: number) {
    this.register(() => window.clearInterval(id));
    return id;
  }
}

export function safely<T>(what: string, fn: () => T): T | undefined {
  try {
    const res = fn();
    if (res instanceof Promise) res.catch((err) => hooks.error(what, err));
    return res;
  } catch (err) {
    hooks.error(what, err);
    return undefined;
  }
}
