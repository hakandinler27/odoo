// MetadataCache ve FileManager. Önbellek, not içeriklerinden shared/obsidian/metadata.js ile kurulur:
// ilk Obsidian eklentisi etkinleşince bütün notlar arka planda okunur, sonra değişenler yenilenir.
import { buildFileCache } from '../../shared/obsidian/metadata.js';
import { getLinkpath, normalizePath, parseLinktext } from '../../shared/obsidian/util.js';
import { editFrontmatter } from '../../shared/obsidian/yaml.js';
import { L } from '../i18n';
import { Events } from './events';
import { TFile, TFolder, type Vault } from './files';
import { rt } from './runtime';

type Cache = Record<string, any>;
const MAX_WARM = 20000;

export class MetadataCache extends Events {
  resolvedLinks: Record<string, Record<string, number>> = {};
  unresolvedLinks: Record<string, Record<string, number>> = {};
  private caches = new Map<string, { cache: Cache; text: string }>();
  private pending = new Map<string, Promise<void>>();
  private warm: Promise<void> | null = null;
  initialized = false;
  knownEvents = new Set(['changed', 'resolve', 'resolved', 'deleted']);

  constructor(private vault: Vault) {
    super();
    vault.on('modify', (f: TFile) => void this.refresh(f));
    vault.on('create', (f: TFile) => f instanceof TFile && void this.refresh(f));
    vault.on('delete', (f: TFile) => {
      const prev = this.caches.get(f.path)?.cache ?? null;
      this.caches.delete(f.path);
      delete this.resolvedLinks[f.path];
      delete this.unresolvedLinks[f.path];
      this.trigger('deleted', f, prev);
    });
    vault.on('rename', (f: TFile, old: string) => {
      const entry = this.caches.get(old);
      if (entry) {
        this.caches.delete(old);
        this.caches.set(f.path, entry);
      }
      delete this.resolvedLinks[old];
      delete this.unresolvedLinks[old];
      if (f instanceof TFile) void this.refresh(f);
    });
  }

  private links(path: string, cache: Cache) {
    const resolved: Record<string, number> = {};
    const unresolved: Record<string, number> = {};
    for (const l of [...(cache.links ?? []), ...(cache.embeds ?? [])]) {
      const target = getLinkpath(l.link);
      const dest = target ? rt.host.resolve(target, path) : path;
      if (dest) resolved[dest] = (resolved[dest] ?? 0) + 1;
      else unresolved[target] = (unresolved[target] ?? 0) + 1;
    }
    this.resolvedLinks[path] = resolved;
    this.unresolvedLinks[path] = unresolved;
  }

  /** Dosyanın önbelleğini (yeniden) kurar ve 'changed' olayını duyurur. */
  refresh(file: TFile, silent = false): Promise<void> {
    if (file.extension !== 'md') return Promise.resolve();
    const running = this.pending.get(file.path);
    if (running) return running;
    const job = (async () => {
      try {
        const text = await rt.host.read(file.path);
        const prev = this.caches.get(file.path);
        if (prev && prev.text === text) return;
        const cache = buildFileCache(text);
        this.caches.set(file.path, { cache, text });
        this.links(file.path, cache);
        if (!silent) {
          this.trigger('changed', file, text, cache);
          this.trigger('resolve', file);
          if (this.initialized) this.trigger('resolved');
        }
      } catch {
        // Okunamayan dosya önbelleğe girmez.
      } finally {
        this.pending.delete(file.path);
      }
    })();
    this.pending.set(file.path, job);
    return job;
  }

  /** Bütün notların önbelleğini arka planda kurar; bitince 'resolved' duyurulur. */
  warmUp(): Promise<void> {
    return (this.warm ??= (async () => {
      const files = this.vault.getMarkdownFiles().slice(0, MAX_WARM);
      let next = 0;
      const worker = async () => {
        while (next < files.length) await this.refresh(files[next++], true);
      };
      await Promise.all(Array.from({ length: 8 }, worker));
      this.initialized = true;
      for (const f of files) if (this.caches.has(f.path)) this.trigger('resolve', f);
      this.trigger('resolved');
    })());
  }
  reset() {
    this.caches.clear();
    this.resolvedLinks = {};
    this.unresolvedLinks = {};
    this.warm = null;
    this.initialized = false;
  }

  /** Önbellek henüz kurulmadıysa null döner ve arka planda kurulmasını başlatır ('changed' ile duyurulur). */
  getFileCache(file: TFile): Cache | null {
    if (!file) return null;
    const hit = this.caches.get(file.path);
    if (!hit && file instanceof TFile) void this.refresh(file);
    return hit?.cache ?? null;
  }
  getCache(path: string): Cache | null {
    const file = this.vault.getFileByPath(path);
    return file ? this.getFileCache(file) : null;
  }
  /** Önbellekteki not metni (varsa); cachedRead için. */
  textOf(path: string) {
    return this.caches.get(path)?.text ?? null;
  }
  getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null {
    const target = getLinkpath(linkpath);
    const dest = target ? rt.host.resolve(target, sourcePath ?? '') : sourcePath;
    return dest ? this.vault.getFileByPath(dest) : null;
  }
  fileToLinktext(file: TFile, _sourcePath: string, omitMdExtension = true) {
    if (file.extension !== 'md') return file.path;
    const name = rt.host.linkName(file.path);
    return omitMdExtension ? name : name + '.md';
  }
  /** Kasadaki bütün etiketler ve kullanım sayıları (önbelleği kurulmuş notlardan). */
  getTags(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const { cache } of this.caches.values()) {
      const fm = cache.frontmatter?.tags ?? cache.frontmatter?.tag;
      const list = [...(cache.tags ?? []).map((t: any) => t.tag), ...(Array.isArray(fm) ? fm : fm ? String(fm).split(/[,\s]+/) : []).map((t: string) => '#' + String(t).replace(/^#/, ''))];
      for (const t of list) if (t.length > 1) out[t] = (out[t] ?? 0) + 1;
    }
    return out;
  }
}

export class FileManager {
  constructor(private vault: Vault) {}
  /** Frontmatter'ı nesne olarak `fn`e verir ve değişiklikleri yazar; dokunulmayan satırlar korunur. */
  async processFrontMatter(file: TFile, fn: (frontmatter: any) => void, _options?: unknown): Promise<void> {
    const before = await this.vault.read(file);
    const next = editFrontmatter(before, fn);
    if (next !== before) await this.vault.modify(file, next);
  }
  /** Taşır ve bu dosyaya giden bağlantıları günceller. */
  renameFile(file: TFile | TFolder, newPath: string): Promise<void> {
    return this.vault.rename(file, newPath);
  }
  trashFile(file: TFile | TFolder): Promise<void> {
    return this.vault.delete(file);
  }
  promptForDeletion(file: TFile | TFolder): Promise<void> {
    return rt.host.confirm(L`“${file.name}” çöp kutusuna taşınsın mı?`, L('Sil')).then((ok) => (ok ? this.vault.delete(file) : undefined));
  }
  /** Onedaisy Note her zaman wikilink üretir: `[[Ad#alt|takma]]`; not olmayan dosyalar `![[...]]` olarak gömülür. */
  generateMarkdownLink(file: TFile, _sourcePath: string, subpath = '', alias = '') {
    const name = file.extension === 'md' ? rt.host.linkName(file.path) : file.path;
    return `${file.extension === 'md' ? '' : '!'}[[${name}${subpath ?? ''}${alias ? '|' + alias : ''}]]`;
  }
  /** Yeni notların oluşturulacağı klasör: kaynak notun klasörü (Onedaisy Note'un "Yeni not" davranışı), yoksa kök. */
  getNewFileParent(sourcePath: string, _newFilePath?: string): TFolder {
    const src = sourcePath ? this.vault.getAbstractFileByPath(sourcePath) : null;
    return src?.parent ?? this.vault.getRoot();
  }
  /** Ek dosyası için boş bir yol: ayarlardaki ek klasöründe, ad çakışırsa sonuna sayı eklenir. */
  async getAvailablePathForAttachment(filename: string, _sourcePath?: string): Promise<string> {
    const dir = normalizePath(rt.host.attachmentDir());
    const dot = filename.lastIndexOf('.');
    const [base, ext] = dot > 0 ? [filename.slice(0, dot), filename.slice(dot)] : [filename, ''];
    for (let i = 0; ; i++) {
      const path = `${dir === '/' ? '' : dir + '/'}${base}${i ? ' ' + i : ''}${ext}`;
      if (!(await this.vault.adapter.exists(path))) return path;
    }
  }
}

export { parseLinktext };
