// Uyumluluk katmanının uygulamaya dokunduğu dar arayüz. main.ts sağlar; katman başka hiçbir
// uygulama durumuna (sekmeler, bölmeler, `current` gibi değişkenler) doğrudan erişmez.
import type { EditorView } from '@codemirror/view';
import type { Snapshot } from '../types';

export interface ObsidianHost {
  vaultRoot(): string | null;
  vaultName(): string;
  /** Kasanın en son anlık görüntüsü (dosya ağacı, notlar, diğer dosyalar). */
  snapshot(): Snapshot;
  resolve(target: string, from: string): string | null;
  /** Nota verilecek en kısa bağlantı metni. */
  linkName(path: string): string;
  /** Not açık bir editördeyse oradaki (kaydedilmemiş olabilir) metni verir. */
  read(path: string): Promise<string>;
  /** Not açık bir editördeyse editöre (geri alınabilir) yazar, değilse diske. */
  write(path: string, text: string): Promise<void>;
  /** İndeksi yeniler (dosya oluşturma/silme sonrası). */
  refresh(): Promise<void>;
  /** Komutların uygulanacağı bölmedeki not ve CodeMirror görünümü. */
  activePath(): string | null;
  activeView(): EditorView | null;
  open(path: string, newTab?: boolean): Promise<unknown>;
  openLink(link: string, from: string, newTab?: boolean): Promise<unknown>;
  /** Markdown'ı uygulamanın işleyicisiyle `el` içine çizer (gömmeler, diyagramlar dahil). */
  renderMarkdown(el: HTMLElement, source: string, path: string): Promise<void>;
  /** İşlenmiş içerikteki bağlantı/etiket tıklamalarını uygulamanın işleyicisine verir. */
  renderedClick(e: MouseEvent): void;
  /** 'live' | 'edit' | 'split' | 'preview' */
  mode(): string;
  /** Sol paneldeki düğme çubuğu (şerit ikonları buraya eklenir). */
  ribbon(): HTMLElement;
  attachmentDir(): string;
  notice(text: string, kind?: 'error'): void;
  confirm(message: string, okLabel?: string): Promise<boolean>;
  /** Uygulamanın kalıcı ayar deposu (etkin eklenti listesi kasada değil burada tutulur). */
  store: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void };
}

/** Onedaisy Note'un kendi eklenti yöneticisinden alınan kayıt API'si (src/plugins.ts `external`). */
export interface DefterApi {
  addCommand(cmd: { id: string; name: string; keys?: string; run: () => unknown; available?: () => boolean }): void;
  addStatusItem(text?: string): HTMLElement;
  addPanel(title: string): HTMLElement;
  addStyle(css: string): void;
  registerCodeBlock(lang: string, fn: (source: string, el: HTMLElement, ctx: { path: string }) => unknown): void;
  registerPostProcessor(fn: (el: HTMLElement, ctx: { path: string }) => unknown): void;
  on(event: 'note-open' | 'note-change' | 'note-save' | 'vault-change', fn: (...args: any[]) => unknown): void;
  onUnload(fn: () => void): void;
}

/** Yüklü bir Obsidian eklentisinin çalışma bağlamı. */
export interface PluginContext {
  id: string;
  defter: DefterApi;
  /** Desteklenmeyen API kullanımını kaydeder. */
  unsupported(path: string): void;
  /** Eklentiye özel sarılmış `app`. */
  app: any;
}

export const rt = {
  host: null as unknown as ObsidianHost,
  /** Paylaşılan (sarılmamış) App. */
  app: null as any,
  contexts: new Map<string, PluginContext>(),
  /** Ana süreçteki sabit yöntemlerden birini çağırır; hata iletisindeki IPC öneki atılır. */
  call: (method: string, ...args: unknown[]): Promise<any> =>
    window.api.obsidian(method, ...args).catch((err: unknown) => {
      throw new Error(String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''));
    }),
};
