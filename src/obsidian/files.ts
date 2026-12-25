// TFile / TFolder ağacı, Vault ve DataAdapter: Onedaisy Note'un kasa anlık görüntüsü ve doğrulanmış IPC'si üstünde.
import { isNotePath } from '../../shared/links.js';
import { normalizePath, vaultPath } from '../../shared/obsidian/util.js';
import { L } from '../i18n';
import { vaultUrl } from '../preview';
import type { TreeNode } from '../types';
import { Events } from './events';
import { rt } from './runtime';

export class TAbstractFile {
  vault!: Vault;
  path = '';
  name = '';
  parent: TFolder | null = null;
}
export class TFile extends TAbstractFile {
  basename = '';
  extension = '';
  /** size: Onedaisy Note anlık görüntüsü dosya boyutunu taşımaz; adapter.stat gerçek değeri verir. */
  stat = { ctime: 0, mtime: 0, size: 0 };
}
export class TFolder extends TAbstractFile {
  children: TAbstractFile[] = [];
  isRoot() {
    return this.path === '/';
  }
}

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/');
function setPath(f: TAbstractFile, path: string) {
  f.path = path;
  f.name = path === '/' ? '' : nameOf(path);
  if (f instanceof TFile) {
    const dot = f.name.lastIndexOf('.');
    f.basename = dot > 0 ? f.name.slice(0, dot) : f.name;
    f.extension = dot > 0 ? f.name.slice(dot + 1) : '';
  }
}

/** Eklentiye bağlı dosya erişimi; yollar ana süreçte doğrulanır (kasa içi ya da eklentinin kendi klasörü). */
export class DataAdapter {
  constructor(private pluginId = '') {}
  private fs(method: string, ...args: unknown[]) {
    return rt.call('fs.' + method, this.pluginId, ...args);
  }
  getName() {
    return rt.host.vaultName();
  }
  exists(path: string, _sensitive?: boolean): Promise<boolean> {
    return this.fs('exists', normalizePath(path));
  }
  stat(path: string): Promise<{ type: 'file' | 'folder'; ctime: number; mtime: number; size: number } | null> {
    return this.fs('stat', normalizePath(path));
  }
  list(path: string): Promise<{ files: string[]; folders: string[] }> {
    return this.fs('list', normalizePath(path));
  }
  read(path: string): Promise<string> {
    return this.fs('read', normalizePath(path));
  }
  readBinary(path: string): Promise<ArrayBuffer> {
    return this.fs('readBinary', normalizePath(path));
  }
  async write(path: string, data: string): Promise<void> {
    const p = normalizePath(path);
    // Notlar uygulamanın kayıt yolundan geçer (indeks, dosya kurtarma, açık editör).
    if (isNotePath(p) && !p.startsWith('.') && rt.app.vault.getFileByPath(p)) return rt.host.write(p, String(data));
    await this.fs('write', p, String(data));
  }
  writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    return this.fs('write', normalizePath(path), data);
  }
  append(path: string, data: string): Promise<void> {
    return this.fs('append', normalizePath(path), String(data));
  }
  async process(path: string, fn: (data: string) => string): Promise<string> {
    const next = fn(await this.read(path));
    await this.write(path, next);
    return next;
  }
  mkdir(path: string): Promise<void> {
    return this.fs('mkdir', normalizePath(path));
  }
  /** Kalıcı silme yoktur: dosya işletim sisteminin çöp kutusuna gider. */
  remove(path: string): Promise<void> {
    return this.fs('remove', normalizePath(path));
  }
  rmdir(path: string, _recursive?: boolean): Promise<void> {
    return this.fs('remove', normalizePath(path));
  }
  async trashSystem(path: string): Promise<boolean> {
    await this.fs('remove', normalizePath(path));
    return true;
  }
  trashLocal(path: string): Promise<void> {
    return this.fs('remove', normalizePath(path));
  }
  rename(from: string, to: string): Promise<void> {
    return this.fs('rename', normalizePath(from), normalizePath(to));
  }
  copy(from: string, to: string): Promise<void> {
    return this.fs('copy', normalizePath(from), normalizePath(to));
  }
  getResourcePath(path: string) {
    return vaultUrl(normalizePath(path));
  }
}

export class Vault extends Events {
  adapter = new DataAdapter();
  configDir = '.obsidian';
  knownEvents = new Set(['create', 'modify', 'delete', 'rename']);
  private root = new TFolder();
  private map = new Map<string, TAbstractFile>();
  /** fileManager.renameFile / vault.rename ile yapılan taşımalar: sonraki eşitlemede 'rename' olarak duyurulur. */
  private renames = new Map<string, string>();
  /** Diskte değiştiği bildirilen yollar (ana süreçten). */
  private touched = new Set<string>();
  /** Az önce 'modify' duyurulan yollar: dosya izleyicinin aynı kayıt için ikinci kez duyurmasını önler. */
  private announced = new Map<string, number>();
  private synced = false;

  constructor() {
    super();
    this.root.vault = this;
    setPath(this.root, '/');
    this.map.set('/', this.root);
  }

  static recurseChildren(root: TFolder, cb: (file: TAbstractFile) => unknown) {
    for (const stack: TAbstractFile[] = [root]; stack.length; ) {
      const f = stack.pop()!;
      cb(f);
      if (f instanceof TFolder) stack.push(...f.children);
    }
  }

  /** Ana süreç bu yolların diskte değiştiğini bildirdi (bir sonraki `sync`te 'modify' olur). */
  noteChanged(paths: string[]) {
    for (const p of paths) this.touched.add(p);
  }
  /** Not editörden kaydedildi: 'modify' hemen duyurulur. */
  noteSaved(path: string) {
    const f = this.map.get(path);
    if (!(f instanceof TFile)) return;
    this.announced.set(path, Date.now());
    f.stat = { ...f.stat, mtime: Date.now() };
    this.trigger('modify', f);
  }

  /**
   * Ağacı Onedaisy Note'un anlık görüntüsüyle eşitler ve farkları olay olarak duyurur
   * (ilk eşitleme sessizdir). Aynı yoldaki nesneler korunur.
   */
  sync() {
    const snap = rt.host.snapshot();
    const seen = new Map<string, { dir: boolean; mtime: number; ctime: number }>();
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        seen.set(n.path, { dir: n.type === 'dir', mtime: n.mtime ?? 0, ctime: n.ctime ?? 0 });
        if (n.children) walk(n.children);
      }
    };
    walk(snap.tree);
    // Ağaçta görünmeyen ama indekste olan dosyalar (bilinmeyen türler) da listeye girer.
    for (const p of [...snap.notes.map((n) => n.path), ...snap.files]) {
      if (!seen.has(p)) seen.set(p, { dir: false, mtime: 0, ctime: 0 });
      for (let d = dirOf(p); d !== '/' && !seen.has(d); d = dirOf(d)) seen.set(d, { dir: true, mtime: 0, ctime: 0 });
    }

    const deleted = [...this.map.keys()].filter((p) => p !== '/' && !seen.has(p));
    const created = [...seen.keys()].filter((p) => !this.map.has(p));
    // Taşıma: bilinen (API ile yapılan) eşlemeler ya da tek silinen + tek eklenen aynı türde dosya.
    const moves = new Map<string, string>();
    for (const [from, to] of this.renames) if (this.map.has(from) && seen.has(to) && !this.map.has(to)) moves.set(from, to);
    this.renames.clear();
    const freeDel = deleted.filter((p) => !moves.has(p) && ![...moves.keys()].some((m) => p.startsWith(m + '/')));
    const freeNew = created.filter((p) => ![...moves.values()].some((m) => p === m || p.startsWith(m + '/')));
    if (this.synced && freeDel.length === 1 && freeNew.length === 1) {
      const a = this.map.get(freeDel[0])!;
      if (a instanceof TFile && !seen.get(freeNew[0])!.dir && nameOf(freeDel[0]).split('.').pop() === nameOf(freeNew[0]).split('.').pop()) moves.set(freeDel[0], freeNew[0]);
    }
    const events: [string, ...unknown[]][] = [];
    for (const [from, to] of moves) {
      // Klasör taşındıysa altındakiler de aynı nesnelerle yeni yollarına geçer.
      for (const old of [...this.map.keys()].filter((p) => p === from || p.startsWith(from + '/'))) {
        const f = this.map.get(old)!;
        const next = to + old.slice(from.length);
        if (!seen.has(next)) continue;
        this.map.delete(old);
        setPath(f, next);
        this.map.set(next, f);
        events.push(['rename', f, old]);
      }
    }
    for (const p of deleted) {
      const f = this.map.get(p);
      if (!f) continue; // taşındı
      this.map.delete(p);
      events.push(['delete', f]);
    }
    const sorted = [...seen.keys()].sort((a, b) => a.split('/').length - b.split('/').length);
    for (const p of sorted) {
      const info = seen.get(p)!;
      let f = this.map.get(p);
      if (!f || f instanceof TFolder !== info.dir) {
        f = info.dir ? new TFolder() : new TFile();
        f.vault = this;
        setPath(f, p);
        this.map.set(p, f);
        events.push(['create', f]);
      } else if (f instanceof TFile && (this.touched.has(p) || (info.mtime && f.stat.mtime && info.mtime !== f.stat.mtime))) {
        if (Date.now() - (this.announced.get(p) ?? 0) > 2000) events.push(['modify', f]);
        this.announced.delete(p);
      }
      if (f instanceof TFile) f.stat = { ctime: info.ctime, mtime: info.mtime, size: f.stat.size };
    }
    this.touched.clear();
    // Üst-alt bağları baştan kurulur.
    for (const f of this.map.values()) if (f instanceof TFolder) f.children = [];
    for (const [p, f] of this.map) {
      if (p === '/') continue;
      const parent = (this.map.get(dirOf(p)) as TFolder | undefined) ?? this.root;
      f.parent = parent;
      parent.children.push(f);
    }
    const first = !this.synced;
    this.synced = true;
    if (!first) for (const [name, ...args] of events) this.trigger(name, ...args);
    return events;
  }

  getName() {
    return rt.host.vaultName();
  }
  getRoot() {
    return this.root;
  }
  getAbstractFileByPath(path: string): TAbstractFile | null {
    return this.map.get(normalizePath(path)) ?? null;
  }
  getFileByPath(path: string): TFile | null {
    const f = this.getAbstractFileByPath(path);
    return f instanceof TFile ? f : null;
  }
  getFolderByPath(path: string): TFolder | null {
    const f = this.getAbstractFileByPath(path);
    return f instanceof TFolder ? f : null;
  }
  getAllLoadedFiles(): TAbstractFile[] {
    return [...this.map.values()];
  }
  getAllFolders(includeRoot = false): TFolder[] {
    return [...this.map.values()].filter((f): f is TFolder => f instanceof TFolder && (includeRoot || f.path !== '/'));
  }
  getFiles(): TFile[] {
    return [...this.map.values()].filter((f): f is TFile => f instanceof TFile);
  }
  getMarkdownFiles(): TFile[] {
    return this.getFiles().filter((f) => f.extension === 'md');
  }
  getResourcePath(file: TFile) {
    return vaultUrl(file.path);
  }

  private check(file: TFile): string {
    if (!(file instanceof TFile) || !this.map.has(file.path)) throw new Error(L`Dosya bulunamadı: ${(file as TAbstractFile)?.path ?? file}`);
    return file.path;
  }
  read(file: TFile): Promise<string> {
    const path = this.check(file);
    return isNotePath(path) ? rt.host.read(path) : this.adapter.read(path);
  }
  cachedRead(file: TFile): Promise<string> {
    return this.read(file);
  }
  readBinary(file: TFile): Promise<ArrayBuffer> {
    return this.adapter.readBinary(this.check(file));
  }
  async modify(file: TFile, data: string): Promise<void> {
    const path = this.check(file);
    if (isNotePath(path)) await rt.host.write(path, String(data));
    else await rt.call('fs.write', '', path, String(data));
    this.touched.add(path);
  }
  modifyBinary(file: TFile, data: ArrayBuffer): Promise<void> {
    return rt.call('fs.write', '', this.check(file), data);
  }
  async append(file: TFile, data: string): Promise<void> {
    await this.modify(file, (await this.read(file)) + String(data));
  }
  /** Dosyayı okur, `fn` ile dönüştürür ve yazar; yeni içeriği döndürür. */
  async process(file: TFile, fn: (data: string) => string): Promise<string> {
    const before = await this.read(file);
    const next = fn(before);
    if (next !== before) await this.modify(file, next);
    return next;
  }
  private async added(path: string): Promise<TAbstractFile> {
    await rt.host.refresh();
    this.sync();
    const f = this.map.get(path);
    if (f) return f;
    // Onedaisy Note'un ağacında listelenmeyen bir tür (ör. .json): nesne yine de oluşturulur.
    const file = new TFile();
    file.vault = this;
    setPath(file, path);
    file.parent = (this.map.get(dirOf(path)) as TFolder | undefined) ?? this.root;
    return file;
  }
  async create(path: string, data: string): Promise<TFile> {
    const p = vaultPath(path);
    if (!p || p.split('/').some((part) => part.startsWith('.'))) throw new Error(L`Geçersiz yol: ${path}`);
    if (this.map.has(p) || (await this.adapter.exists(p))) throw new Error('File already exists.');
    // Notlar uygulamanın kendi yolundan oluşturulur (indeks hemen güncellenir); öteki türler doğrudan yazılır.
    if (isNotePath(p)) await window.api.createNote(p, String(data ?? ''));
    else await rt.call('fs.write', '', p, String(data ?? ''), true);
    return (await this.added(p)) as TFile;
  }
  async createBinary(path: string, data: ArrayBuffer): Promise<TFile> {
    const p = vaultPath(path);
    if (this.map.has(p) || (await this.adapter.exists(p))) throw new Error('File already exists.');
    await rt.call('fs.write', '', p, data, true);
    return (await this.added(p)) as TFile;
  }
  async createFolder(path: string): Promise<TFolder> {
    const p = vaultPath(path);
    if (this.map.has(p)) throw new Error('Folder already exists.');
    await window.api.createFolder(p);
    const made = await this.added(p);
    if (made instanceof TFolder) return made;
    // Boş klasör anlık görüntüde olmayabilir; nesnesi elle eklenir.
    const folder = new TFolder();
    folder.vault = this;
    setPath(folder, p);
    folder.parent = (this.map.get(dirOf(p)) as TFolder | undefined) ?? this.root;
    return folder;
  }
  /** Silme her zaman çöp kutusuna gider; notların eski sürümleri "Dosya kurtarma"da kalır. */
  async delete(file: TAbstractFile, _force?: boolean): Promise<void> {
    if (!file || file.path === '/' || !this.map.has(file.path)) throw new Error(L('Dosya bulunamadı'));
    await window.api.remove(file.path);
    await rt.host.refresh();
    this.sync();
  }
  trash(file: TAbstractFile, _system?: boolean): Promise<void> {
    return this.delete(file);
  }
  /** Taşır / yeniden adlandırır. Onedaisy Note bu dosyaya giden bağlantıları da günceller (fileManager.renameFile gibi). */
  async rename(file: TAbstractFile, newPath: string): Promise<void> {
    const to = vaultPath(newPath);
    if (!file || !this.map.has(file.path) || !to) throw new Error(L('Dosya bulunamadı'));
    if (this.map.has(to)) throw new Error('Destination file already exists!');
    const from = file.path;
    this.renames.set(from, to);
    await window.api.rename(from, to);
    await rt.host.refresh();
    this.sync();
  }
  async copy<T extends TAbstractFile>(file: T, newPath: string): Promise<T> {
    const to = vaultPath(newPath);
    if (!(file instanceof TFile)) throw new Error(L('Yalnız dosyalar kopyalanabilir'));
    await rt.call('fs.copy', '', this.check(file), to);
    return (await this.added(to)) as T;
  }
}
