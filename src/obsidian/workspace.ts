// Workspace, yapraklar ve görünümler. Onedaisy Note'un bölme düzeni Obsidian'ınkinden farklıdır; burada yalnız
// "etkin not" kavramı ve sağ panele çizilen basit özel görünümler (ItemView) karşılanır.
import type { EditorView } from '@codemirror/view';
import { getLinkpath } from '../../shared/obsidian/util.js';
import { L } from '../i18n';
import { type Editor, editorFor } from './editor';
import { Component, Events, safely } from './events';
import { TFile } from './files';
import { rt } from './runtime';

export class View extends Component {
  app: any;
  icon = 'lucide-file';
  navigation = false;
  containerEl: HTMLElement;
  scope = null;
  constructor(public leaf: WorkspaceLeaf) {
    super();
    this.app = rt.app;
    this.containerEl = document.createElement('div');
    this.containerEl.className = 'workspace-leaf-content';
  }
  getViewType(): string {
    return '';
  }
  getDisplayText(): string {
    return '';
  }
  getIcon(): string {
    return this.icon;
  }
  getState(): Record<string, unknown> {
    return {};
  }
  setState(_state: unknown, _result: unknown): Promise<void> {
    return Promise.resolve();
  }
  getEphemeralState(): Record<string, unknown> {
    return {};
  }
  setEphemeralState(_state: unknown) {}
  onOpen(): Promise<void> {
    return Promise.resolve();
  }
  onClose(): Promise<void> {
    return Promise.resolve();
  }
  onResize() {}
  onPaneMenu() {}
}

export class ItemView extends View {
  contentEl: HTMLElement;
  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
    const header = this.containerEl.appendChild(document.createElement('div'));
    header.className = 'view-header';
    this.contentEl = this.containerEl.appendChild(document.createElement('div'));
    this.contentEl.className = 'view-content';
  }
  addAction(_icon: string, title: string, callback: (e: MouseEvent) => unknown) {
    const btn = this.containerEl.children[0].appendChild(document.createElement('button'));
    btn.className = 'view-action clickable-icon';
    btn.textContent = title;
    btn.onclick = (e) => safely(L('görünüm eylemi'), () => callback(e));
    return btn;
  }
}

/** Etkin bölmedeki Markdown notu. Her CodeMirror görünümü için tek bir nesne tutulur. */
export class MarkdownView extends ItemView {
  editor!: Editor;
  file: TFile | null = null;
  /** Obsidian'ın önizleme nesnesinin en çok kullanılan iki üyesi. */
  previewMode = { containerEl: document.createElement('div'), rerender: (_full?: boolean) => {} };
  currentMode = { type: 'source' };
  private cm: EditorView | null = null;
  attach(cm: EditorView) {
    this.cm = cm;
    this.editor = editorFor(cm);
    this.containerEl = (cm.dom.closest('#workspace, .side-pane, #stage') as HTMLElement | null) ?? cm.dom;
    this.contentEl = cm.dom.parentElement ?? cm.dom;
    return this;
  }
  getViewType() {
    return 'markdown';
  }
  getDisplayText() {
    return this.file?.basename ?? '';
  }
  getMode(): 'source' | 'preview' {
    return rt.host.mode() === 'preview' ? 'preview' : 'source';
  }
  getViewData() {
    return this.cm?.state.doc.toString() ?? '';
  }
  setViewData(data: string, _clear: boolean) {
    this.editor.setValue(data);
  }
  getState() {
    return { file: this.file?.path, mode: this.getMode(), source: rt.host.mode() === 'edit' };
  }
  showSearch() {}
  save(): Promise<void> {
    return Promise.resolve();
  }
}

export class WorkspaceLeaf extends Events {
  view: View;
  /** Özel görünümün çizildiği sağ panel bölümü (yalnız panel yapraklarında). */
  panel: HTMLElement | null = null;
  constructor(private ws: Workspace, readonly kind: 'main' | 'panel', private newTab = false) {
    super();
    this.view = new View(this);
  }
  async openFile(file: TFile, _state?: unknown): Promise<void> {
    if (!(file instanceof TFile)) throw new Error(L('openFile: TFile gerekli'));
    await rt.host.open(file.path, this.newTab);
    this.newTab = false;
  }
  open(view: View): Promise<View> {
    this.view = view;
    return Promise.resolve(view);
  }
  getViewState() {
    return { type: this.view.getViewType(), state: this.view.getState() };
  }
  /** `type` kayıtlı bir görünüm türüyse örneği oluşturulur ve sağ panelde gösterilir. */
  async setViewState(state: { type: string; active?: boolean; state?: unknown }): Promise<void> {
    if (state.type === 'markdown' || state.type === 'empty') {
      const path = (state.state as { file?: string } | undefined)?.file;
      if (path) await rt.host.open(path, this.newTab);
      return;
    }
    await this.ws.mount(this, state.type, state.state);
  }
  getDisplayText() {
    return this.view.getDisplayText();
  }
  getEphemeralState() {
    return {};
  }
  setEphemeralState(_state: unknown) {}
  setPinned(_pinned: boolean) {}
  setGroup(_group: string) {}
  getRoot() {
    return this.ws.rootSplit;
  }
  getContainer() {
    return this.ws.rootSplit;
  }
  detach() {
    this.ws.unmount(this);
  }
}

interface ViewType {
  plugin: string;
  creator: (leaf: WorkspaceLeaf) => View;
}

const SILENT_EVENTS = new Set(['css-change', 'quit', 'window-open', 'window-close']);
const EVENTS = new Set(['file-open', 'active-leaf-change', 'editor-change', 'layout-change', 'resize', ...SILENT_EVENTS]);

export class Workspace extends Events {
  layoutReady = false;
  containerEl = document.body;
  /** Obsidian'ın bölme kapsayıcılarının yerini tutan boş nesne (yalnız kimlik karşılaştırması için). */
  rootSplit = { win: window, doc: document };
  private ready: (() => unknown)[] = [];
  private viewTypes = new Map<string, ViewType>();
  private panelLeaves: WorkspaceLeaf[] = [];
  private views = new WeakMap<EditorView, MarkdownView>();
  private mainLeaf = new WorkspaceLeaf(this, 'main');
  /** Özel görünümler için panel açan işlev (eklentinin Onedaisy Note API'sinden). */
  panelFor: (pluginId: string, title: string) => HTMLElement | null = () => null;
  /** Editör uzantıları yeniden uygulanmalı (registerEditorExtension dizisi değişti). */
  onUpdateOptions: () => void = () => {};
  /** Tetiklenebilen olaylar; başkasına abone olan eklentinin raporuna yazılır (soft.ts facade). */
  knownEvents = EVENTS;

  onLayoutReady(callback: () => unknown) {
    if (this.layoutReady) queueMicrotask(() => safely('onLayoutReady', callback));
    else this.ready.push(callback);
  }
  setReady() {
    if (this.layoutReady) return;
    this.layoutReady = true;
    for (const cb of this.ready.splice(0)) safely('onLayoutReady', cb);
  }

  getActiveFile(): TFile | null {
    const path = rt.host.activePath();
    return path ? rt.app.vault.getFileByPath(path) : null;
  }
  private markdownView(): MarkdownView | null {
    const cm = rt.host.activeView();
    const file = this.getActiveFile();
    if (!cm || !file || file.extension !== 'md') return null;
    let view = this.views.get(cm);
    if (!view) this.views.set(cm, (view = new MarkdownView(this.mainLeaf).attach(cm)));
    view.file = file;
    return view;
  }
  /** Yalnız MarkdownView (ve kayıtlı özel görünüm sınıfları) için sonuç döner. */
  getActiveViewOfType<T extends View>(type: new (...args: any[]) => T): T | null {
    const md = this.markdownView();
    if (md && (type as unknown) === MarkdownView) return md as unknown as T;
    if (md && md instanceof type) return md as unknown as T;
    for (const leaf of this.panelLeaves) if (leaf.view instanceof type) return leaf.view;
    return null;
  }
  get activeEditor(): { editor: Editor; file: TFile | null } | null {
    const md = this.markdownView();
    return md ? { editor: md.editor, file: md.file } : null;
  }
  get activeLeaf(): WorkspaceLeaf | null {
    return this.getMostRecentLeaf();
  }
  getMostRecentLeaf(): WorkspaceLeaf | null {
    const md = this.markdownView();
    if (!md) return null;
    this.mainLeaf.view = md;
    return this.mainLeaf;
  }
  /** newLeaf doğruysa (ya da 'tab' / 'split' / 'window') dosya yeni sekmede açılır. */
  getLeaf(newLeaf?: boolean | string): WorkspaceLeaf {
    if (!newLeaf) {
      const md = this.markdownView();
      if (md) this.mainLeaf.view = md;
      return this.mainLeaf;
    }
    return new WorkspaceLeaf(this, 'main', true);
  }
  getUnpinnedLeaf() {
    return this.getLeaf(false);
  }
  /** Özel görünümler sağ panelde gösterilir; sol/sağ ayrımı yoktur. */
  getRightLeaf(_split?: boolean): WorkspaceLeaf {
    return new WorkspaceLeaf(this, 'panel');
  }
  getLeftLeaf(_split?: boolean): WorkspaceLeaf {
    return new WorkspaceLeaf(this, 'panel');
  }
  ensureSideLeaf(type: string, _side: string, options?: { active?: boolean; state?: unknown }): Promise<WorkspaceLeaf> {
    const existing = this.getLeavesOfType(type)[0];
    if (existing) return Promise.resolve(existing);
    const leaf = this.getRightLeaf();
    return leaf.setViewState({ type, active: options?.active, state: options?.state }).then(() => leaf);
  }
  getLeavesOfType(type: string): WorkspaceLeaf[] {
    if (type === 'markdown') {
      const leaf = this.getMostRecentLeaf();
      return leaf ? [leaf] : [];
    }
    return this.panelLeaves.filter((l) => l.view.getViewType() === type);
  }
  iterateAllLeaves(callback: (leaf: WorkspaceLeaf) => unknown) {
    const main = this.getMostRecentLeaf();
    for (const leaf of [...(main ? [main] : []), ...this.panelLeaves]) callback(leaf);
  }
  iterateRootLeaves(callback: (leaf: WorkspaceLeaf) => unknown) {
    const main = this.getMostRecentLeaf();
    if (main) callback(main);
  }
  getLeafById(_id: string) {
    return null;
  }
  revealLeaf(leaf: WorkspaceLeaf): Promise<void> {
    leaf.panel?.scrollIntoView({ block: 'nearest' });
    return Promise.resolve();
  }
  setActiveLeaf(_leaf: WorkspaceLeaf) {}
  detachLeavesOfType(type: string) {
    for (const leaf of this.panelLeaves.filter((l) => l.view.getViewType() === type)) this.unmount(leaf);
  }
  async openLinkText(linktext: string, sourcePath: string, newLeaf?: boolean | string, _openViewState?: unknown): Promise<void> {
    await rt.host.openLink(linktext, sourcePath ?? '', !!newLeaf);
  }
  getLastOpenFiles(): string[] {
    return [];
  }
  updateOptions() {
    this.onUpdateOptions();
  }
  requestSaveLayout() {}

  // ---- özel görünümler ----
  registerView(plugin: string, type: string, creator: (leaf: WorkspaceLeaf) => View) {
    if (this.viewTypes.has(type)) throw new Error(L`Görünüm türü zaten kayıtlı: ${type}`);
    this.viewTypes.set(type, { plugin, creator });
  }
  /** Eklenti kapanırken: görünüm türleri ve açık yaprakları kaldırılır. */
  unregisterViews(plugin: string) {
    for (const [type, v] of [...this.viewTypes]) {
      if (v.plugin !== plugin) continue;
      this.detachLeavesOfType(type);
      this.viewTypes.delete(type);
    }
  }
  async mount(leaf: WorkspaceLeaf, type: string, state?: unknown) {
    const entry = this.viewTypes.get(type);
    if (!entry) throw new Error(L`Bilinmeyen görünüm türü: ${type}`);
    this.unmount(leaf);
    const view = entry.creator(leaf);
    leaf.view = view;
    const panel = this.panelFor(entry.plugin, view.getDisplayText() || type);
    if (!panel) throw new Error(L('Görünüm paneli açılamadı'));
    leaf.panel = panel.parentElement;
    panel.classList.add('ob-view', 'workspace-leaf');
    panel.dataset.type = type;
    panel.append(view.containerEl);
    this.panelLeaves.push(leaf);
    if (state !== undefined) await view.setState(state, {});
    await view.load();
    await view.onOpen();
    this.trigger('layout-change');
  }
  unmount(leaf: WorkspaceLeaf) {
    const at = this.panelLeaves.indexOf(leaf);
    if (at < 0) return;
    this.panelLeaves.splice(at, 1);
    safely(L('görünüm kapatma'), () => leaf.view.onClose());
    safely(L('görünüm kapatma'), () => leaf.view.unload());
    leaf.panel?.remove();
    leaf.panel = null;
    leaf.view = new View(leaf);
  }

  /** Uygulama bir not açtı / etkin bölme değişti. */
  fileOpened() {
    const file = this.getActiveFile();
    this.trigger('file-open', file);
    this.trigger('active-leaf-change', this.getMostRecentLeaf());
    this.trigger('layout-change');
  }
  /** Bir editörün içeriği değişti (CodeMirror dinleyicisinden). */
  editorChanged(cm: EditorView) {
    const md = this.views.get(cm) ?? (rt.host.activeView() === cm ? this.markdownView() : null);
    this.trigger('editor-change', editorFor(cm), md ?? { editor: editorFor(cm), file: this.getActiveFile() });
  }
}

export { getLinkpath };
