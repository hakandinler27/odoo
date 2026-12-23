// Eklenti yöneticisi: kasadaki eklentileri yükler, onlara `defter` API'sini verir ve
// kaydettikleri her şeyi (komut, işleyici, öğe, stil) eklenti kapatılınca geri alır.
import { L } from './i18n';
import { comboOf, normalizeKeys } from '../shared/hotkeys.js';
import type { PluginInfo } from './types';
import { pluginModuleUrl } from './vault-url';

type Fn = (...args: any[]) => unknown;
export type PluginEvent = 'note-open' | 'note-change' | 'note-save' | 'vault-change';
export interface PluginCommand {
  plugin: string;
  id: string;
  name: string;
  keys?: string;
  run: Fn;
  /** Verilmişse ve false dönerse komut palette gösterilmez (Obsidian checkCallback). */
  available?: () => boolean;
}
interface BlockContext {
  path: string;
}

/** Eklentilerin uygulamaya dokunabildiği yerler; main.ts sağlar. */
export interface PluginHost {
  notes(): { path: string; tags: string[]; aliases: string[] }[];
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  create(path: string, text: string): Promise<string>;
  activePath(): string | null;
  open(path: string): Promise<unknown>;
  editorText(): string;
  editorSelection(): string;
  editorInsert(text: string): void;
  notice(text: string, kind?: 'error'): void;
  statusBar(): HTMLElement;
  sidebar(): HTMLElement;
  /** Komut ya da kod bloğu kayıtları değişti: işlenmiş içerik yenilensin. */
  changed(): void;
}

// Kısayol yardımcıları ortak modülde; ayarlar ekranı da aynılarını kullanır.
export { comboOf, normalizeKeys };

export function createPlugins(host: PluginHost) {
  const loaded = new Map<string, { info: PluginInfo; dispose: (() => void)[]; external?: boolean }>();
  const errors = new Map<string, string>();
  let commands: PluginCommand[] = [];
  let processors: { plugin: string; fn: (el: HTMLElement, ctx: BlockContext) => unknown }[] = [];
  const codeBlocks = new Map<string, { plugin: string; fn: (source: string, el: HTMLElement, ctx: BlockContext) => unknown }>();
  let listeners: { plugin: string; event: PluginEvent; fn: Fn }[] = [];

  const message = (err: unknown) => String((err as Error)?.message ?? err);
  /** Eklenti kodunu çağırır; hata uygulamayı düşürmez, bildirim olarak gösterilir. */
  function guard(plugin: string, what: string, fn: () => unknown) {
    const fail = (err: unknown) => host.notice(L`Eklenti hatası (${loaded.get(plugin)?.info.name ?? plugin}, ${what}): ${message(err)}`, 'error');
    try {
      const res = fn();
      if (res instanceof Promise) res.catch(fail);
      return res;
    } catch (err) {
      fail(err);
    }
  }

  function apiFor(info: PluginInfo, dispose: (() => void)[]) {
    const id = info.id;
    const storageKey = `plugin-data:${id}`;
    const data = (): Record<string, unknown> => {
      try {
        return JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {};
      } catch {
        return {};
      }
    };
    const element = (parent: HTMLElement, el: HTMLElement) => {
      parent.append(el);
      dispose.push(() => el.remove());
      return el;
    };
    return {
      id,
      addCommand(cmd: { id: string; name: string; keys?: string; run: Fn; available?: () => boolean }) {
        if (!cmd?.id || !cmd.name || typeof cmd.run !== 'function') throw new Error(L('addCommand: id, name ve run gerekli'));
        const full = { plugin: id, id: `${id}:${cmd.id}`, name: String(cmd.name), keys: cmd.keys ? normalizeKeys(cmd.keys) : undefined, run: cmd.run, available: cmd.available };
        commands = [...commands.filter((c) => c.id !== full.id), full];
      },
      addStatusItem(text = '') {
        const el = document.createElement('span');
        el.className = 'plugin-status';
        el.textContent = text;
        return element(host.statusBar(), el);
      },
      /** Sağ panele başlıklı bir bölüm ekler; içini doldurman için gövde öğesini döndürür. */
      addPanel(title: string) {
        const section = document.createElement('section');
        section.className = 'plugin-panel';
        section.appendChild(document.createElement('h3')).textContent = title;
        const body = section.appendChild(document.createElement('div'));
        element(host.sidebar(), section);
        return body;
      },
      addStyle(css: string) {
        const el = document.createElement('style');
        el.textContent = css;
        element(document.head, el);
      },
      /** ```dil kod bloklarını kendi çizdiğin içerikle değiştirir (okuma görünümü ve canlı önizleme). */
      registerCodeBlock(lang: string, fn: (source: string, el: HTMLElement, ctx: BlockContext) => unknown) {
        const key = String(lang).toLowerCase();
        if (!/^[\p{L}\p{N}_-]+$/u.test(key) || key === 'mermaid') throw new Error(L`registerCodeBlock: geçersiz dil "${lang}"`);
        codeBlocks.set(key, { plugin: id, fn });
        host.changed();
      },
      /** Okuma görünümünde işlenen her içerik (not ve gömülü notlar) için çağrılır. */
      registerPostProcessor(fn: (el: HTMLElement, ctx: BlockContext) => unknown) {
        processors.push({ plugin: id, fn });
        host.changed();
      },
      on(event: PluginEvent, fn: Fn) {
        listeners.push({ plugin: id, event, fn });
      },
      onUnload(fn: () => void) {
        dispose.push(() => guard(id, 'onUnload', fn));
      },
      notice: (text: string) => host.notice(String(text)),
      vault: {
        notes: () => host.notes().map((n) => ({ ...n, tags: [...n.tags], aliases: [...n.aliases] })),
        read: (path: string) => host.read(path),
        write: (path: string, text: string) => host.write(path, String(text)),
        create: (path: string, text = '') => host.create(path, String(text)),
      },
      workspace: {
        activePath: () => host.activePath(),
        open: (path: string) => host.open(path),
      },
      editor: {
        getText: () => host.editorText(),
        getSelection: () => host.editorSelection(),
        insert: (text: string) => host.editorInsert(String(text)),
      },
      storage: {
        get: <T>(key: string, fallback?: T) => (data()[key] as T) ?? fallback,
        set(key: string, value: unknown) {
          localStorage.setItem(storageKey, JSON.stringify({ ...data(), [key]: value }));
        },
      },
    };
  }

  function unload(id: string) {
    const plugin = loaded.get(id);
    if (!plugin) return;
    for (const fn of plugin.dispose.reverse()) fn();
    commands = commands.filter((c) => c.plugin !== id);
    processors = processors.filter((p) => p.plugin !== id);
    listeners = listeners.filter((l) => l.plugin !== id);
    for (const [lang, block] of codeBlocks) if (block.plugin === id) codeBlocks.delete(lang);
    loaded.delete(id);
    host.changed();
  }

  async function load(info: PluginInfo) {
    unload(info.id);
    errors.delete(info.id);
    const dispose: (() => void)[] = [];
    loaded.set(info.id, { info, dispose });
    try {
      // Her yüklemede farklı adres: dosya değiştiyse yeni sürüm alınır.
      const url = await pluginModuleUrl(info.entry);
      const mod = await import(/* @vite-ignore */ url);
      const activate = mod.activate ?? mod.default;
      if (typeof activate !== 'function') throw new Error(L('"activate" adlı bir işlev dışa aktarılmalı'));
      const api = apiFor(info, dispose);
      if (info.css) api.addStyle(info.css);
      await activate(api);
    } catch (err) {
      errors.set(info.id, message(err));
      unload(info.id);
      host.notice(L`Eklenti yüklenemedi (${info.name}): ${message(err)}`, 'error');
    }
  }

  return {
    /**
     * Dosyadan yüklenmeyen bir kayıt sahibi (Obsidian uyumluluk katmanı) için aynı API'yi verir;
     * `unloadAll` bunlara dokunmaz, sahibi `dispose` ile kendisi kapatır.
     */
    external(id: string, name: string) {
      unload(id);
      const info: PluginInfo = { id, entry: '', name, description: '', version: '', css: '' };
      const dispose: (() => void)[] = [];
      loaded.set(id, { info, dispose, external: true });
      return { api: apiFor(info, dispose), dispose: () => unload(id) };
    },
    load,
    unload,
    unloadAll: () => [...loaded].filter(([, p]) => !p.external).forEach(([id]) => unload(id)),
    isLoaded: (id: string) => loaded.has(id),
    error: (id: string) => errors.get(id) ?? null,
    commands: () => commands,
    run: (cmd: PluginCommand) => guard(cmd.plugin, cmd.name, () => cmd.run()),
    /** Bir eklenti komutunun kısayoluysa çalıştırır. */
    handleKey(e: KeyboardEvent): boolean {
      if (!(e.ctrlKey || e.metaKey || e.altKey) || ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return false;
      const combo = comboOf(e);
      const cmd = commands.find((c) => c.keys === combo);
      if (!cmd) return false;
      guard(cmd.plugin, cmd.name, () => cmd.run());
      return true;
    },
    emit(event: PluginEvent, ...args: unknown[]) {
      for (const l of listeners) if (l.event === event) guard(l.plugin, event, () => l.fn(...args));
    },
    hasCodeBlock: (lang: string) => codeBlocks.has(lang.toLowerCase()),
    /** Canlı önizleme için: bu dilde kod bloğunu çizecek işlev (yoksa null). */
    codeBlock(lang: string, path: string) {
      const block = codeBlocks.get(lang.toLowerCase());
      if (!block) return null;
      return (el: HTMLElement, source: string) => guard(block.plugin, L`kod bloğu ${lang}`, () => block.fn(source, el, { path }));
    },
    /** İşlenmiş Markdown'daki eklenti kod bloklarını doldurur ve son işleyicileri çalıştırır. */
    process(root: HTMLElement, path: string) {
      for (const el of root.querySelectorAll<HTMLElement>('.plugin-block[data-lang]:not([data-done])')) {
        el.dataset.done = '1';
        const block = codeBlocks.get(el.dataset.lang!);
        if (block) guard(block.plugin, L`kod bloğu ${el.dataset.lang}`, () => block.fn(el.dataset.source ?? '', el, { path }));
      }
      for (const p of processors) guard(p.plugin, L('son işleyici'), () => p.fn(root, { path }));
    },
  };
}
