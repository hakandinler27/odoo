// `require('obsidian')` ile verilen modül: Plugin, App ve yardımcı işlevler. Her eklenti bu modülün kendine
// özel bir yüzünü alır (ağ istekleri ve desteklenmeyen API kayıtları eklentiye bağlanabilsin diye).
import { StateField, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import { frontmatterBlock } from '../../shared/props.js';
import { getAllTags, parseFrontMatterAliases, parseFrontMatterEntry, parseFrontMatterTags } from '../../shared/obsidian/metadata.js';
import { moment } from '../../shared/obsidian/moment.js';
import { compareVersions, debounce, getLinkpath, hotkeyToKeys, normalizePath, parseLinktext, stripHeadingForLink } from '../../shared/obsidian/util.js';
import { parseYaml, stringifyYaml } from '../../shared/obsidian/yaml.js';
import { L, lang } from '../i18n';
import { mathHtml } from '../rich';
import * as dom from './dom';
import { Editor, editorFor } from './editor';
import { Component, Events, safely } from './events';
import { DataAdapter, TAbstractFile, TFile, TFolder, Vault } from './files';
import * as icons from './icons';
import { FileManager, MetadataCache } from './metadata';
import { rt, type PluginContext } from './runtime';
import { facade, inert } from './soft';
import * as ui from './ui';
import { ItemView, MarkdownView, View, Workspace, WorkspaceLeaf } from './workspace';

/** Katmanın karşıladığını söylediği Obsidian API sürümü (requireApiVersion için). */
export const API_VERSION = '1.7.2';

/** Eklentiye verilen manifest nesnesi -> çalışma bağlamı. */
export const CONTEXTS = new WeakMap<object, PluginContext & Internals>();
export interface Internals {
  settingTabs: ui.SettingTab[];
  extensions: Extension[];
  commands: Map<string, { id: string; name: string; run: () => unknown }>;
  folder: string;
}

export class App {
  vault = new Vault();
  workspace = new Workspace();
  metadataCache = new MetadataCache(this.vault);
  fileManager = new FileManager(this.vault);
  lastEvent: Event | null = null;
  scope = new ui.Scope();
  /** Yüklü Obsidian eklentileri (belgelenmemiş ama eklentilerin birbirini bulmak için sık kullandığı alan). */
  plugins = {
    plugins: {} as Record<string, unknown>,
    manifests: {} as Record<string, unknown>,
    enabledPlugins: new Set<string>(),
    getPlugin: (id: string) => this.plugins.plugins[id] ?? null,
  };
  commands = {
    commands: {} as Record<string, { id: string; name: string; run: () => unknown }>,
    listCommands: () => Object.values(this.commands.commands),
    findCommand: (id: string) => this.commands.commands[id],
    /** Yalnız Obsidian eklentilerinin kaydettiği komutlar çalıştırılabilir. */
    executeCommandById: (id: string) => {
      const cmd = this.commands.commands[id];
      if (!cmd) return false;
      safely(L`komut ${id}`, () => cmd.run());
      return true;
    },
  };
  private prefix() {
    return `obsidian-ls:${rt.host.vaultRoot() ?? ''}:`;
  }
  loadLocalStorage(key: string): any {
    try {
      return JSON.parse(localStorage.getItem(this.prefix() + key) ?? 'null');
    } catch {
      return null;
    }
  }
  saveLocalStorage(key: string, data: unknown) {
    if (data == null) localStorage.removeItem(this.prefix() + key);
    else localStorage.setItem(this.prefix() + key, JSON.stringify(data));
  }
  isDarkMode() {
    return document.documentElement.dataset.theme !== 'light';
  }
}

/** Eklentiye özel `app`: bilinmeyen üyeler kaydedilir; adapter eklentinin kendi klasörüne de erişebilir. */
export function appFor(app: App, id: string, record: (path: string) => void) {
  return facade(app, 'app', record, {
    vault: facade(app.vault, 'app.vault', record, { adapter: facade(new DataAdapter(id), 'app.vault.adapter', record) }),
    workspace: facade(app.workspace, 'app.workspace', record),
    metadataCache: facade(app.metadataCache, 'app.metadataCache', record),
    fileManager: facade(app.fileManager, 'app.fileManager', record),
  });
}

export class MarkdownRenderChild extends Component {
  constructor(public containerEl: HTMLElement) {
    super();
  }
}

/** Bağlantı tıklamaları için dinleyici takılmış kaplar. */
const clickable = new WeakSet<HTMLElement>();
async function renderInto(markdown: string, el: HTMLElement, sourcePath: string, _component?: Component) {
  const temp = document.createElement('div');
  await rt.host.renderMarkdown(temp, String(markdown ?? ''), sourcePath ?? '');
  el.append(...temp.childNodes);
  if (!clickable.has(el)) {
    clickable.add(el);
    // Bağlantılar hangi nota göre çözülecek: en yakın data-path.
    if (!el.closest('[data-path]')) el.dataset.path = sourcePath ?? '';
    el.addEventListener('click', (e) => rt.host.renderedClick(e));
  }
}
export class MarkdownRenderer extends MarkdownRenderChild {
  static render(_app: unknown, markdown: string, el: HTMLElement, sourcePath: string, component: Component) {
    return renderInto(markdown, el, sourcePath, component);
  }
  static renderMarkdown(markdown: string, el: HTMLElement, sourcePath: string, component: Component) {
    return renderInto(markdown, el, sourcePath, component);
  }
}

/** İşlenen içerik hakkında eklentiye verilen bağlam (MarkdownPostProcessorContext). */
function postContext(owner: Component, path: string, el: HTMLElement, source?: string) {
  return {
    docId: 'defter-' + path,
    sourcePath: path,
    get frontmatter() {
      return rt.app.metadataCache.getCache(path)?.frontmatter ?? null;
    },
    addChild(child: Component) {
      owner.addChild(child);
    },
    /** Satır konumları bilinmez (Onedaisy Note işlenmiş içerikte bölüm-satır eşlemesi tutmaz). */
    getSectionInfo: (_el: HTMLElement) => null,
    /** Kod bloklarında bloğun kaynağı (Obsidian'da yoktur; hata ayıklamaya yardımcı). */
    source,
  };
}

export class Plugin extends Component {
  app: any;
  manifest: any;
  private _ctx: PluginContext & Internals;
  constructor(app: any, manifest: any) {
    super();
    const ctx = CONTEXTS.get(manifest);
    if (!ctx) throw new Error(L('Plugin yalnız Onedaisy Note tarafından oluşturulabilir'));
    this._ctx = ctx;
    this.app = app;
    this.manifest = manifest;
  }
  addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => unknown): HTMLElement {
    const btn = document.createElement('button');
    btn.className = 'icon-btn side-dock-ribbon-action clickable-icon ob-ribbon';
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.dataset.plugin = this._ctx.id;
    icons.setIcon(btn, icon);
    btn.addEventListener('click', (e) => safely(L`şerit düğmesi ${title}`, () => callback(e)));
    const bar = rt.host.ribbon();
    bar.insertBefore(btn, bar.querySelector('.spacer'));
    this.register(() => btn.remove());
    return btn;
  }
  addStatusBarItem(): HTMLElement {
    const item = this._ctx.defter.addStatusItem('');
    item.classList.add('status-bar-item', 'plugin-' + this._ctx.id);
    return item;
  }
  addCommand(command: any) {
    const ws = rt.app.workspace as Workspace;
    const view = () => ws.getActiveViewOfType(MarkdownView);
    const noEditor = () => rt.host.notice(L('Bu komut açık bir not ister.'));
    const run = () => {
      if (command.editorCheckCallback) {
        const v = view();
        return v ? command.editorCheckCallback(false, v.editor, v) : noEditor();
      }
      if (command.editorCallback) {
        const v = view();
        return v ? command.editorCallback(v.editor, v) : noEditor();
      }
      if (command.checkCallback) return command.checkCallback(false);
      return command.callback?.();
    };
    const available = () => {
      try {
        if (command.editorCheckCallback) {
          const v = view();
          return !!v && command.editorCheckCallback(true, v.editor, v) !== false;
        }
        if (command.editorCallback) return !!view();
        if (command.checkCallback) return !!command.checkCallback(true);
      } catch {
        return false;
      }
      return true;
    };
    const localId = String(command.id);
    command.id = `${this.manifest.id}:${localId}`;
    const keys = (command.hotkeys ?? []).map(hotkeyToKeys).find(Boolean);
    this._ctx.defter.addCommand({ id: localId, name: `${this.manifest.name}: ${command.name}`, keys, run, available });
    const entry = { id: command.id, name: command.name, run };
    this._ctx.commands.set(command.id, entry);
    rt.app.commands.commands[command.id] = entry;
    return command;
  }
  addSettingTab(tab: ui.SettingTab) {
    this._ctx.settingTabs.push(tab);
  }
  registerView(type: string, viewCreator: (leaf: WorkspaceLeaf) => View) {
    (rt.app.workspace as Workspace).registerView(this._ctx.id, type, viewCreator);
  }
  registerMarkdownPostProcessor(postProcessor: (el: HTMLElement, ctx: any) => unknown, _sortOrder?: number) {
    this._ctx.defter.registerPostProcessor((el, { path }) => {
      el.classList.add('markdown-rendered');
      return postProcessor(el, postContext(this, path, el));
    });
    return postProcessor;
  }
  registerMarkdownCodeBlockProcessor(language: string, handler: (source: string, el: HTMLElement, ctx: any) => unknown, _sortOrder?: number) {
    try {
      this._ctx.defter.registerCodeBlock(language, (source, el, { path }) => {
        el.classList.add('block-language-' + language);
        return handler(source, el, postContext(this, path, el, source));
      });
    } catch {
      this._ctx.unsupported(`registerMarkdownCodeBlockProcessor('${language}')`);
    }
    return handler;
  }
  /** Uzantı (ya da sonradan değiştirilebilen bir uzantı dizisi) bütün editörlere eklenir. */
  registerEditorExtension(extension: Extension) {
    this._ctx.extensions.push(extension);
    (rt.app.workspace as Workspace).updateOptions();
  }
  async loadData(): Promise<any> {
    const raw: string | null = await rt.call('readData', this._ctx.folder);
    if (raw == null || !raw.trim()) return null;
    return JSON.parse(raw);
  }
  async saveData(data: unknown): Promise<void> {
    await rt.call('writeData', this._ctx.folder, JSON.stringify(data ?? null, null, 2));
  }
  // ---- Onedaisy Note'ta karşılığı olmayan kayıtlar: çağrı kaydedilir, eklenti çalışmaya devam eder ----
  removeCommand(_id: string) {
    this._ctx.unsupported('Plugin.removeCommand');
  }
  registerEditorSuggest(_suggest: unknown) {
    this._ctx.unsupported('Plugin.registerEditorSuggest');
  }
  registerHoverLinkSource(_id: string, _info: unknown) {
    this._ctx.unsupported('Plugin.registerHoverLinkSource');
  }
  registerObsidianProtocolHandler(_action: string, _handler: unknown) {
    this._ctx.unsupported('Plugin.registerObsidianProtocolHandler');
  }
  registerExtensions(_extensions: string[], _viewType: string) {
    this._ctx.unsupported('Plugin.registerExtensions');
  }
  registerBasesView(_id: string, _factory: unknown) {
    this._ctx.unsupported('Plugin.registerBasesView');
    return false;
  }
  registerCliHandler() {
    this._ctx.unsupported('Plugin.registerCliHandler');
  }
}

// ---------- editör durum alanları ----------

/** `state.field(editorLivePreviewField)`: canlı önizleme açık mı (uygulamanın genel görünüm kipine göre). */
export const editorLivePreviewField = StateField.define<boolean>({
  create: () => rt.host?.mode() === 'live',
  update: () => rt.host?.mode() === 'live',
});
interface EditorInfo {
  app: unknown;
  hoverPopover: null;
  _view: EditorView | null;
  readonly editor: Editor | undefined;
  readonly file: TFile | null;
}
/** `state.field(editorInfoField)`: { app, editor, file }. Dosya, etkin bölmedeki nottur. */
export const editorInfoField = StateField.define<EditorInfo>({
  create: () => ({
    app: rt.app,
    hoverPopover: null,
    _view: null,
    get editor() {
      const v = this._view ?? rt.host.activeView();
      return v ? editorFor(v) : undefined;
    },
    get file() {
      return rt.app?.workspace.getActiveFile() ?? null;
    },
  }),
  update: (value) => value,
});
/** Katmanın kendi editör uzantıları: alanlar ve 'editor-change' olayı. */
export const coreExtensions: Extension[] = [
  editorLivePreviewField,
  editorInfoField,
  ViewPlugin.define((view) => {
    view.state.field(editorInfoField)._view = view;
    return {
      update(u) {
        u.state.field(editorInfoField)._view = u.view;
      },
    };
  }),
  EditorView.updateListener.of((u) => {
    if (u.docChanged) (rt.app?.workspace as Workspace | undefined)?.editorChanged(u.view);
  }),
];

// ---------- yardımcı işlevler ----------

const isMac = /Mac/i.test(navigator.platform);
export const Platform = {
  isDesktop: true,
  isDesktopApp: true,
  isMobile: false,
  isMobileApp: false,
  isIosApp: false,
  isAndroidApp: false,
  isPhone: false,
  isTablet: false,
  isMacOS: isMac,
  isWin: /Win/i.test(navigator.platform),
  isLinux: /Linux/i.test(navigator.platform),
  isSafari: false,
  resourcePathPrefix: 'vault-file://v/',
};

/** Basit HTML -> Markdown (başlık, paragraf, vurgu, kod, bağlantı, görsel, liste, alıntı, yatay çizgi). */
export function htmlToMarkdown(html: string | HTMLElement | Document | DocumentFragment): string {
  let root: Node;
  if (typeof html === 'string') root = new DOMParser().parseFromString(html, 'text/html').body;
  else root = html;
  const inline = (node: Node): string => [...node.childNodes].map(walk).join('');
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\s+/g, ' ');
    if (!(node instanceof Element)) return node.nodeType === Node.DOCUMENT_FRAGMENT_NODE || node.nodeType === Node.DOCUMENT_NODE ? inline(node) : '';
    const tag = node.tagName.toLowerCase();
    const body = () => inline(node).trim();
    switch (tag) {
      case 'script': case 'style': case 'head': case 'template': return '';
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return `\n\n${'#'.repeat(+tag[1])} ${body()}\n\n`;
      case 'p': case 'div': case 'section': case 'article': return `\n\n${body()}\n\n`;
      case 'br': return '\n';
      case 'hr': return '\n\n---\n\n';
      case 'strong': case 'b': return body() ? `**${body()}**` : '';
      case 'em': case 'i': return body() ? `*${body()}*` : '';
      case 'del': case 's': return body() ? `~~${body()}~~` : '';
      case 'mark': return body() ? `==${body()}==` : '';
      case 'code': return node.parentElement?.tagName === 'PRE' ? (node.textContent ?? '') : '`' + (node.textContent ?? '') + '`';
      case 'pre': return `\n\n\`\`\`\n${(node.textContent ?? '').replace(/\n$/, '')}\n\`\`\`\n\n`;
      case 'a': {
        const href = node.getAttribute('href');
        return href ? `[${body()}](${href})` : body();
      }
      case 'img': return `![${node.getAttribute('alt') ?? ''}](${node.getAttribute('src') ?? ''})`;
      case 'blockquote': return '\n\n' + body().split('\n').map((l) => '> ' + l).join('\n') + '\n\n';
      case 'ul': case 'ol': {
        const items = [...node.children].filter((c) => c.tagName === 'LI');
        return '\n\n' + items.map((li, i) => (tag === 'ol' ? `${i + 1}. ` : '- ') + inline(li).trim().replace(/\n+/g, '\n').replace(/\n/g, '\n  ')).join('\n') + '\n\n';
      }
      default: return inline(node);
    }
  };
  return walk(root).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function b64(buffer: ArrayBuffer) {
  let s = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(base64: string) {
  const s = atob(base64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

/** requestUrl: ana süreçteki ağ yığınından geçer (CORS yok); yalnız https ve yalnız etkin eklentiler. */
function requestUrlFor(folder: string) {
  return (request: string | Record<string, any>) => {
    const opts: Record<string, any> = typeof request === 'string' ? { url: request } : { ...request };
    const body = opts.body;
    const job = rt.call('request', folder, { url: opts.url, method: opts.method, headers: opts.headers, contentType: opts.contentType, body }).then((res) => {
      const text = new TextDecoder().decode(res.body);
      const out = {
        status: res.status as number,
        headers: res.headers as Record<string, string>,
        arrayBuffer: res.body as ArrayBuffer,
        text,
        get json() {
          return JSON.parse(text);
        },
      };
      if (opts.throw !== false && out.status >= 400) throw Object.assign(new Error(`Request failed, status ${out.status}`), { status: out.status, headers: out.headers });
      return out;
    });
    // Obsidian'daki gibi sözün kendisinde de .json / .text / .arrayBuffer bulunur (erişilince türetilir).
    return Object.defineProperties(job, {
      arrayBuffer: { get: () => job.then((r) => r.arrayBuffer) },
      json: { get: () => job.then((r) => r.json) },
      text: { get: () => job.then((r) => r.text) },
    }) as typeof job & { arrayBuffer: Promise<ArrayBuffer>; json: Promise<any>; text: Promise<string> };
  };
}

function resolveSubpath(cache: any, subpath: string) {
  const sub = String(subpath ?? '').replace(/^#/, '');
  if (!cache || !sub) return null;
  if (sub.startsWith('^')) {
    const block = cache.blocks?.[sub.slice(1)];
    return block ? { type: 'block', block, start: block.position.start, end: block.position.end } : null;
  }
  const want = stripHeadingForLink(sub.split('#').pop() ?? '').toLowerCase();
  const list: any[] = cache.headings ?? [];
  const at = list.findIndex((h) => stripHeadingForLink(h.heading).toLowerCase() === want);
  if (at < 0) return null;
  const next = list.slice(at + 1).find((h) => h.level <= list[at].level) ?? null;
  return { type: 'heading', current: list[at], next, start: list[at].position.start, end: next ? next.position.start : null };
}

function getFrontMatterInfo(content: string) {
  const b = frontmatterBlock(content);
  return b ? { exists: true, frontmatter: b.yaml, from: b.from, to: b.to, contentStart: b.end } : { exists: false, frontmatter: '', from: 0, to: 0, contentStart: 0 };
}

/** Gerçek karşılığı olan dışa aktarımlar. */
const BASE: Record<string, unknown> = {
  // sınıflar
  App, Plugin, Component, Events, Vault, Workspace, WorkspaceLeaf, MetadataCache, FileManager, DataAdapter,
  TAbstractFile, TFile, TFolder, Editor, View, ItemView, MarkdownView, MarkdownRenderer, MarkdownRenderChild,
  Notice: ui.Notice, Modal: ui.Modal, SuggestModal: ui.SuggestModal, FuzzySuggestModal: ui.FuzzySuggestModal, Menu: ui.Menu, MenuItem: ui.MenuItem,
  Setting: ui.Setting, SettingTab: ui.SettingTab, PluginSettingTab: ui.PluginSettingTab, Scope: ui.Scope, Keymap: ui.Keymap,
  BaseComponent: ui.BaseComponent, ValueComponent: ui.ValueComponent, AbstractTextComponent: ui.AbstractTextComponent,
  TextComponent: ui.TextComponent, TextAreaComponent: ui.TextAreaComponent, SearchComponent: ui.SearchComponent,
  MomentFormatComponent: ui.MomentFormatComponent, ToggleComponent: ui.ToggleComponent, DropdownComponent: ui.DropdownComponent,
  SliderComponent: ui.SliderComponent, ButtonComponent: ui.ButtonComponent, ExtraButtonComponent: ui.ExtraButtonComponent,
  ColorComponent: ui.ColorComponent, ProgressBarComponent: ui.ProgressBarComponent,
  // değerler ve işlevler
  Platform, apiVersion: API_VERSION, moment,
  requireApiVersion: (version: string) => compareVersions(API_VERSION, version) >= 0,
  normalizePath, getLinkpath, parseLinktext, stripHeadingForLink,
  stripHeading: (heading: string) => stripHeadingForLink(heading),
  parseYaml, stringifyYaml, parseFrontMatterTags, parseFrontMatterAliases, parseFrontMatterEntry,
  parseFrontMatterStringArray: (fm: unknown, key: string | RegExp) => {
    const v = parseFrontMatterEntry(fm, key);
    return v == null ? null : (Array.isArray(v) ? v : String(v).split(/[,\n]/)).map((x: unknown) => String(x).trim()).filter(Boolean);
  },
  getAllTags, getFrontMatterInfo, resolveSubpath, debounce, htmlToMarkdown,
  setIcon: icons.setIcon, addIcon: icons.addIcon, getIcon: icons.getIcon, getIconIds: icons.getIconIds, removeIcon: icons.removeIcon,
  prepareFuzzySearch: ui.prepareFuzzySearch, prepareSimpleSearch: ui.prepareSimpleSearch, prepareQuery: ui.prepareQuery, fuzzySearch: ui.fuzzySearch,
  sortSearchResults: ui.sortSearchResults, renderMatches: ui.renderMatches, renderResults: ui.renderResults,
  arrayBufferToBase64: b64, base64ToArrayBuffer: unb64,
  arrayBufferToHex: (data: ArrayBuffer) => [...new Uint8Array(data)].map((x) => x.toString(16).padStart(2, '0')).join(''),
  hexToArrayBuffer: (hex: string) => new Uint8Array((hex.match(/../g) ?? []).map((h) => parseInt(h, 16))).buffer,
  getBlobArrayBuffer: (blob: Blob) => blob.arrayBuffer(),
  sanitizeHTMLToDom: (html: string) => {
    // Betikler ve olay öznitelikleri atılır.
    const doc = new DOMParser().parseFromString(String(html), 'text/html');
    for (const bad of doc.querySelectorAll('script, iframe, object, embed, link, meta, style')) bad.remove();
    for (const node of doc.querySelectorAll('*')) {
      for (const attr of [...node.attributes]) if (/^on/i.test(attr.name) || /^\s*javascript:/i.test(attr.value)) node.removeAttribute(attr.name);
    }
    const frag = document.createDocumentFragment();
    frag.append(...doc.body.childNodes);
    return frag;
  },
  setTooltip: (el: HTMLElement, tooltip: string) => {
    el.title = tooltip;
    el.setAttribute('aria-label', tooltip);
  },
  displayTooltip: (el: HTMLElement, content: string | DocumentFragment) => {
    el.title = typeof content === 'string' ? content : (content.textContent ?? '');
  },
  /** KaTeX ile çizer (Obsidian MathJax kullanır; çıktı öğeleri farklıdır). */
  renderMath: (source: string, display: boolean) => {
    const span = document.createElement('span');
    span.className = display ? 'math math-block' : 'math math-inline';
    span.innerHTML = mathHtml(source, display);
    return span;
  },
  finishRenderMath: () => Promise.resolve(),
  loadMathJax: () => Promise.resolve(),
  getLanguage: () => lang(),
  iterateRefs: (refs: unknown[], cb: (ref: unknown) => boolean | void) => (refs ?? []).some((r) => cb(r) === true),
  iterateCacheRefs: (cache: any, cb: (ref: unknown) => boolean | void) => [...(cache?.links ?? []), ...(cache?.embeds ?? [])].some((r) => cb(r) === true),
  editorLivePreviewField, editorInfoField,
  createEl: dom.createEl, createDiv: dom.createDiv, createSpan: dom.createSpan, createFragment: dom.createFragment, sleep: dom.sleep,
};

/**
 * Obsidian'ın dışa aktardığı ama bu katmanda karşılığı olmayan adlar. Erişildiklerinde eklenti adına
 * kaydedilir ve etkisiz bir vekil döner (sınıf olarak genişletilebilir, işlev olarak çağrılabilir).
 */
export const UNSUPPORTED_EXPORTS = [
  'AbstractInputSuggest', 'PopoverSuggest', 'EditorSuggest', 'FileSystemAdapter', 'CapacitorAdapter', 'FileView', 'TextFileView', 'EditableFileView',
  'HoverPopover', 'MarkdownPreviewView', 'MarkdownPreviewRenderer', 'MarkdownEditView', 'MarkdownSourceView', 'PopoverState', 'Tasks',
  'WorkspaceSplit', 'WorkspaceTabs', 'WorkspaceItem', 'WorkspaceParent', 'WorkspaceRoot', 'WorkspaceWindow', 'WorkspaceSidedock',
  'WorkspaceMobileDrawer', 'WorkspaceFloating', 'WorkspaceContainer', 'WorkspaceRibbon', 'BasesView', 'SecretComponent', 'SettingGroup',
  'loadMermaid', 'loadPdfJs', 'loadPrism', 'livePreviewState', 'editorEditorField', 'editorViewField', 'requestUrlStream',
];

/** Eklentiye verilecek `obsidian` modülü. */
export function moduleFor(ctx: PluginContext & Internals): Record<string, unknown> {
  const target: Record<string, unknown> = { ...BASE };
  const requestUrl = requestUrlFor(ctx.folder);
  target.requestUrl = requestUrl;
  target.request = (request: string | Record<string, any>) => requestUrl(request).then((r) => r.text);
  const stubs = new Map<string, unknown>();
  const stub = (name: string) => {
    if (!stubs.has(name)) stubs.set(name, inert(name, ctx.unsupported, 1));
    ctx.unsupported(name);
    return stubs.get(name);
  };
  for (const name of UNSUPPORTED_EXPORTS) {
    if (name in target) continue;
    Object.defineProperty(target, name, { enumerable: true, configurable: true, get: () => stub(name) });
  }
  return new Proxy(target, {
    get(t, prop, receiver) {
      if (typeof prop === 'symbol' || prop in t) return Reflect.get(t, prop, receiver);
      if (prop === '__esModule' || prop === 'default' || prop === 'then') return undefined;
      return stub(prop);
    },
  });
}
