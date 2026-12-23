export interface TreeNode {
  type: 'dir' | 'file';
  name: string;
  path: string;
  children?: TreeNode[];
  /** Yalnız dosyalarda: son değiştirilme ve oluşturulma anı (epoch ms). */
  mtime?: number;
  ctime?: number;
}
export interface Snapshot {
  tree: TreeNode[];
  notes: { path: string; tags: string[]; aliases: string[]; encrypted?: boolean }[];
  files: string[];
}
export interface VaultInfo {
  root: string;
  name: string;
}
export interface LineHit {
  line: number;
  text: string;
}
/** Bağlantısız anma: start/end satırdaki konum, match özgün yazım, offset anmanın `text` kesitindeki yeri. */
export interface MentionHit extends LineHit {
  start: number;
  end: number;
  match: string;
  offset: number;
}
export interface GraphData {
  nodes: { id: string; label: string; exists: boolean; tags?: string[] }[];
  edges: { source: string; target: string }[];
  /** Notların bağlandığı not olmayan dosyalar (görseller vb.) ve onlara giden kenarlar. */
  files?: { id: string; label: string }[];
  fileEdges?: { source: string; target: string }[];
}
export interface PluginInfo {
  id: string;
  /** Eklenti klasörüne göre giriş dosyası: "kimlik/main.js" ya da "kimlik.js" */
  entry: string;
  name: string;
  description: string;
  version: string;
  css: string;
}
export interface HistoryEntry {
  /** Sürüm kimliği (zaman damgalı dosya adı). */
  id: string;
  /** Sürümün alındığı an (epoch ms). */
  time: number;
  /** Bayt cinsinden boyut. */
  size: number;
}
export interface DeletedNote {
  path: string;
  /** Son sürümün zamanı (epoch ms). */
  time: number;
  count: number;
}
export interface ReplaceLine {
  line: number;
  before: string;
  after: string;
  /** Vurgulanacak [başlangıç, bitiş) aralıkları */
  beforeMarks: [number, number][];
  afterMarks: [number, number][];
}
export interface ReplaceNote {
  path: string;
  /** Eşleşme sayısı */
  count: number;
  /** Değişen satır sayısı (lines yalnız ilk birkaçını içerir) */
  lineCount: number;
  lines: ReplaceLine[];
}
export interface ReplaceResult {
  notes: number;
  matches: number;
  changed: string[];
  failed: { path: string; error: string }[];
  reason?: string;
}
/** `.defter/snippets/<name>.css` dosyası */
export interface SnippetInfo {
  name: string;
  css: string;
}
export type DataFile = 'bookmarks.json' | 'workspaces.json' | 'cards.json';
/** Tablo görünümü (```tablo) satırı: bir notun özellikleri. */
export type PropValue = string | number | boolean | null | (string | number | boolean)[];
export interface TableRow {
  path: string;
  name: string;
  props: Record<string, PropValue>;
  /** Değeri karmaşık YAML olan (düzenlenemeyen) özellikler. */
  readonly: string[];
  tags: string[];
  /** Epoch ms */
  mtime: number | null;
  ctime: number | null;
  /** Yalnız istenirse hesaplanır. */
  links?: number;
  backlinks?: number;
}
/** Görev (`- [ ]` satırı): shared/tasks.js, parseTasks. */
export interface Task {
  path: string;
  /** Sıfırdan başlayan satır numarası. */
  line: number;
  /** Satırın tamamı; düzenlemeden önce yerinde mi diye karşılaştırılır. */
  raw: string;
  done: boolean;
  text: string;
  tags: string[];
  due?: string;
  scheduled?: string;
  start?: string;
  doneDate?: string;
  reminder?: string;
  priority?: number;
  recurrence?: string;
}
/** Güncelleme durumu (shared/update.js). */
export interface UpdateStatus {
  state: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'none' | 'error';
  version?: string;
  /** İndirme yüzdesi (0-100). */
  percent?: number;
  message?: string;
}
export interface UpdateInfo {
  /** Çalışan uygulamanın sürümü. */
  version: string;
  /** Yalnız kurulu Windows uygulamasında true. */
  supported: boolean;
  /** Güncellemeler kendiliğinden indirilsin mi. */
  auto: boolean;
  status: UpdateStatus;
}
export interface ImportOptions {
  /** 'auto' ya da shared/import/index.js: FORMATS anahtarı. */
  format: string;
  /** Çöp kutusundaki notlar da alınsın. */
  trashed: boolean;
}
export interface ImportResult {
  format: string;
  notes: number;
  attachments: number;
  bytes: number;
  tags: number;
  samples: string[];
  issues: { kind: string; label: string; count: number; items: string[] }[];
  /** Önizlemede önerilen, sonuçta yazılan klasör. */
  target: string;
  report: string | null;
}
export interface ClipPage {
  url: string;
  title: string;
  author: string;
  date: string;
  site: string;
  description: string;
  markdown: string;
  images: string[];
  /** Asıl yazı ayırt edilemedi; sayfanın tamamı alındı. */
  partial: boolean;
}
export interface Api {
  getVault(): Promise<VaultInfo | null>;
  chooseVault(): Promise<VaultInfo | null>;
  snapshot(): Promise<Snapshot>;
  readNote(path: string): Promise<string>;
  /** Kasadaki bir dosyanın baytları (PDF görüntüleyici). */
  readBytes(path: string): Promise<Uint8Array>;
  /** decrypt: şifreli bir notun üzerine bilerek düz metin yazılır (şifre kaldırma); verilmezse reddedilir. */
  writeNote(path: string, content: string, opts?: { decrypt?: boolean }): Promise<void>;
  createNote(path: string, content?: string): Promise<string>;
  createFolder(path: string): Promise<void>;
  saveAttachment(name: string, bytes: ArrayBuffer, dir?: string): Promise<string>;
  rename(from: string, to: string): Promise<string[]>;
  remove(path: string): Promise<void>;
  backlinks(path: string): Promise<{ path: string; lines: LineHit[] }[]>;
  outgoing(path: string): Promise<{ target: string; path: string | null }[]>;
  search(query: string): Promise<{ path: string; hits: LineHit[] }[]>;
  /** Tablo görünümü: sorguya (arama sözdizimi; boş = tüm notlar) uyan notların özellikleri. */
  tableRows(query: string, counts?: boolean): Promise<TableRow[]>;
  /** Kasadaki görevler, not not (yalnız görevi olanlar). paths: yalnız bu notlar / klasörler; null: hepsi. */
  tasks(paths: string[] | null): Promise<{ path: string; tasks: Omit<Task, 'path'>[] }[]>;
  /** Görev bildirimine tıklandı. */
  onOpenTask(cb: (task: { path: string; line: number; raw: string }) => void): () => void;
  // Hatırlatmalar: masaüstünde ana süreç bildirir (electron/reminders.js), telefonda işletim sistemine kurulur
  // (deviceReminders; shared/reminders.js). İkisi de yoksa (tarayıcıda deneme) yalnız uygulama içi kart gösterilir.
  remindersConfigure?(settings: { reminders: boolean; background: boolean; startup: boolean; templateDir: string }): Promise<void>;
  /** Arayüz hazır: bekleyen kartlar ve komutlar gelsin. */
  remindersReady?(): Promise<void>;
  onRemindersDue?(cb: (due: Task[]) => void): () => void;
  /** Birkaç saniye sonra gerçek bir bildirim gösterir. */
  testReminder?(): Promise<{ ok: boolean; hint: string }>;
  openNotificationSettings?(): Promise<void>;
  /** Pencere kapanınca arka planda çalışma bu sistemde var mı. */
  backgroundSupported?(): Promise<boolean>;
  /** Tepsi menüsü ve bildirimlerden gelen komut. */
  onAppCommand?(cb: (command: 'daily' | 'new' | 'tasks') => void): () => void;
  /** Pencere gizlenecek: kaydet, şifreli notları kilitle, windowSettled ile yanıtla. */
  onHide?(cb: (req: { id: number; backgroundOff?: boolean }) => void): () => void;
  /** id 0: çıkıştan vazgeçildi. */
  windowSettled?(id: number, ok: boolean): Promise<void>;
  deviceReminders?: DeviceReminders;
  /** Notun frontmatter'ında tek bir özelliği yazar; null siler. */
  setProperty(path: string, key: string, value: PropValue): Promise<void>;
  /** Bul ve değiştir önizlemesi. reason doluysa bu sorguyla değiştirme yapılamaz. */
  replacePreview(query: string, replacement: string, caseSensitive: boolean): Promise<{ reason: string | null; notes: ReplaceNote[] }>;
  replaceApply(query: string, replacement: string, caseSensitive: boolean, paths: string[]): Promise<ReplaceResult>;
  /** Kaydetme penceresini açıp #print-root içeriğini PDF'e yazar; vazgeçilirse null. slides: kenar boşluksuz 16:9 sayfa. */
  exportPdf(name: string, opts?: { slides?: boolean }): Promise<string | null>;
  /** Son dışa aktarılan PDF'i açar; hata varsa iletisini döndürür. */
  openExport(): Promise<string>;
  print(): Promise<{ ok: boolean; reason: string }>;
  graph(): Promise<GraphData>;
  /** Dosya kurtarma: notun saklanan sürümleri, yeniden eskiye. */
  listHistory(path: string): Promise<HistoryEntry[]>;
  readHistory(path: string, id: string): Promise<string>;
  /** Geçmişi olup kasada artık bulunmayan notlar. */
  deletedNotes(): Promise<DeletedNote[]>;
  /** Verilen metni koşulsuz bir sürüm olarak saklar (geri yüklemeden önce). */
  snapshotNote(path: string, content: string): Promise<void>;
  removeHistory(path: string): Promise<void>;
  unlinked(path: string): Promise<{ path: string; lines: MentionHit[] }[]>;
  linkMention(path: string, line: number, start: number, end: number, text: string, link: string): Promise<void>;
  listPlugins(): Promise<PluginInfo[]>;
  createSamplePlugin(): Promise<string>;
  openPluginFolder(): Promise<string>;
  /** Obsidian uyumluluk katmanı: electron/obsidian.js'teki sabit yöntemlerden birini çağırır. */
  obsidian(method: string, ...args: unknown[]): Promise<any>;
  /** Yazım denetimini açar/kapatır; etkin dilleri döndürür. Mobilde yoktur (sistem klavyesi denetler). */
  setSpellcheck?(enabled: boolean): Promise<string[]>;
  openExternal(url: string): Promise<void>;
  /** Ana sürecin menü, pencere ve hata iletilerinin dili ('tr' | 'en'). */
  setLanguage(lang: string): Promise<void>;
  openFile(path: string): Promise<string>;
  listSnippets(): Promise<SnippetInfo[]>;
  openSnippetFolder(): Promise<string>;
  /** `.defter/<name>` JSON dosyası; yalnız sabit adlar (bookmarks.json, workspaces.json). Dosya yoksa null. */
  readData(name: DataFile): Promise<unknown>;
  writeData(name: DataFile, value: unknown): Promise<void>;
  /** Dosyayı aynı kasada ayrı bir pencerede açar. */
  popout(path: string): Promise<void>;
  /** Ek pencere: kaydetme bittikten sonra pencereyi kapattırır. */
  closeWindow(): Promise<void>;
  appVersion(): Promise<string>;
  updateInfo(): Promise<UpdateInfo>;
  checkUpdate(): Promise<UpdateStatus>;
  /** Bulunan sürümü indirir (kendiliğinden indirme kapalıyken). */
  downloadUpdate(): Promise<UpdateStatus>;
  /** İndirilen sürümü kurup uygulamayı yeniden başlatır; hazır sürüm yoksa false. */
  installUpdate(): Promise<boolean>;
  setAutoUpdate(value: boolean): Promise<UpdateInfo>;
  onUpdateStatus(cb: (status: UpdateStatus) => void): () => void;
  /** Web sitesi olarak dışa aktarma: klasör seçtirir. state 'blocked' (boş değil, site değil) ya da 'vault' (kasanın içinde) ise yazılamaz. */
  siteChooseFolder(): Promise<{ dir: string; state: 'empty' | 'site' | 'blocked' | 'vault'; previous: number } | null>;
  /** Seçilen klasörü hazırlar; önceki dışa aktarmanın dosyalarını (yalnız onları) siler. */
  siteBegin(dir: string, meta: { title: string }): Promise<{ removed: number }>;
  /** Klasöre göre yol; ana süreç doğrular (shared/site.js: safeRelPath). */
  siteWrite(relPath: string, data: string | Uint8Array): Promise<void>;
  /** Kasadaki bir ek dosyayı (görsel, ses, video, PDF) siteye kopyalar. */
  siteCopy(vaultPath: string, relPath: string): Promise<void>;
  siteFinish(manifest: { complete: boolean }): Promise<{ dir: string; files: number }>;
  /** Son dışa aktarılan siteyi açar; hata varsa iletisini döndürür. */
  siteOpen(what: 'folder' | 'browser'): Promise<string>;
  // İçe aktarma (electron/importer.js) ve web sayfası kaydetme (electron/clipper.js); mobilde olmayanlar isteğe bağlıdır.
  /** Kaynağı sistem penceresinden seçtirir; yolu ana süreç tutar. */
  importChoose?(kind: 'files' | 'folder'): Promise<{ name: string } | null>;
  importPreview?(opts: ImportOptions): Promise<ImportResult>;
  importRun?(opts: ImportOptions & { target: string }): Promise<ImportResult>;
  importCancel?(): Promise<void>;
  onImportProgress?(cb: (p: { done: number; total: number; label: string }) => void): () => void;
  /** Sayfayı indirip asıl yazıyı Markdown olarak döndürür; kasaya yazmaz. */
  clipFetch?(url: string): Promise<ClipPage>;
  /** Son indirilen sayfadaki görselleri ekler klasörüne kaydeder: [adres, kasa yolu] çiftleri. */
  clipImages?(urls: string[], dir: string): Promise<{ saved: [string, string][]; failed: number }>;
  clipCancel?(): Promise<void>;
  /** Bekleyen defter://clip isteğini alır (bir kez). */
  clipTake?(): Promise<{ url: string; title: string; text: string } | null>;
  onClipRequest?(cb: () => void): () => void;
  onClipProgress?(cb: (p: { done: number; total: number }) => void): () => void;
  onVaultChanged(cb: (paths: string[]) => void): () => void;
  /** Başka bir pencere `.defter/<name>` dosyasını yazdı. */
  onDataChanged(cb: (name: DataFile) => void): () => void;
  /** Ana süreç pencereyi kapatmadan önce kaydetmesini ister. */
  onFlush(cb: () => void): () => void;
  // Git ile eşitleme (electron/gitsync.js).
  gitStatus(): Promise<GitStatus>;
  gitInit(): Promise<GitResult>;
  /** Boş metin uzak depo adresini kaldırır. */
  gitSetRemote(url: string): Promise<GitResult>;
  /** Kaydet -> getir -> birleştir -> gönder. Çakışmada hiçbir şey birleştirilmez; `conflicts` döner. */
  gitSync(): Promise<GitResult>;
  gitResolve(choices: Record<string, GitChoice>): Promise<GitResult>;
  /** Yarım kalmış birleştirmeyi geri alır (git merge --abort). */
  gitAbort(): Promise<GitResult>;
  gitFlushed(id: number): Promise<void>;
  /** Ana süreç eşitlemeden önce kaydetmeyi ister; block: birleştirme bitene kadar düzenleme dursun. */
  onGitFlush(cb: (req: { id: number; block: boolean }) => void): () => void;
  /** Birleştirme bitti: değişen notlar yeniden okunur, düzenleme açılır. */
  onGitMerged(cb: (req: { id: number; files: string[] }) => void): () => void;
  onGitState(cb: (state: { busy: boolean }) => void): () => void;
  // GitHub ile eşitleme (shared/github/; masaüstünde electron/github.js, telefonda src/mobile/github.ts).
  githubStatus?(): Promise<GithubStatus>;
  /** Anahtarın görebildiği özel depolar; anahtar saklanmaz. Boş anahtar: kayıtlı olan. */
  githubRepos?(token: string): Promise<{ repos: string[]; error: string | null }>;
  /** Anahtarı ve depoyu doğrulayıp saklar. Boş anahtar: kayıtlı olan. Anahtar arayüze geri verilmez. */
  githubConnect?(input: { token: string; repo: string }): Promise<GithubResult>;
  githubDisconnect?(): Promise<GithubResult>;
  githubSync?(confirm?: { key: string; choice: 'delete' | 'restore' } | null): Promise<GithubResult>;
  onGithubState?(cb: (state: GithubState) => void): () => void;
}
export interface GithubState {
  busy: boolean;
  progress: { phase: 'download' | 'upload'; done: number; total: number } | null;
}
export interface GithubResult {
  ok: boolean;
  /** synced, up-to-date, confirm (toplu silme sorusu), connected, invalid, auth, offline, rate, public… (shared/github/messages.js) */
  outcome: string;
  message: string;
  detail: string;
  at: string;
  pulled: number;
  files: string[];
  pushed: number;
  conflicts: { path: string; copy: string }[];
  skipped: { path: string; reason: string }[];
  /** here: bu cihazda, there: GitHub'da silinecekler. */
  confirm: { key: string; here: string[]; there: string[]; total: number } | null;
  /** İstek sınırı: bu zamandan (epoch ms) önce denenmez. */
  retryAt: number | null;
}
export interface GithubStatus extends GithubState {
  connected: boolean;
  repo: string | null;
  hasToken: boolean;
  tokenExpires: string | null;
  lastSync: string | null;
  last: Omit<GithubResult, 'files'> | null;
  /** Kopyası hâlâ duran son çakışmalar. */
  recent: { path: string; copy: string }[];
}
/** Telefonun bildirimleri (shared/reminders.js: createDeviceReminders). */
export interface DeviceReminders {
  sync(tasks: Task[], opts: { root: string; on: boolean }): Promise<void>;
  cards(tasks: Task[], due: Task[], opts: { root: string; visibleSince: number }): Promise<Task[]>;
  onAction(cb: (e: { action: 'open' | 'done'; root: string; path: string; line: number; raw: string }) => void): void;
  onReceived(cb: () => void): void;
  status(): Promise<{ permission: 'granted' | 'denied' | 'prompt'; exact: boolean; muted: boolean }>;
  request(): Promise<'granted' | 'denied' | 'prompt'>;
  openExact(): Promise<unknown>;
  test(item: { delay: number; title: string; body: string; exact: boolean }): Promise<unknown>;
}
export type GitChoice = 'mine' | 'theirs' | 'both';
export interface GitConflict {
  path: string;
  kind: string;
}
export interface GitStatus {
  /** git kurulu mu / kasa bir depo mu. */
  git: boolean;
  repo: boolean;
  /** Kasa GitHub yöntemiyle eşitleniyor; git yöntemi kapalı. */
  blocked: boolean;
  busy: boolean;
  branch: string | null;
  detached: boolean;
  /** origin adresi (parola varsa gizlenmiş). */
  remote: string | null;
  upstream: string | null;
  /** Son getirmeye göre; izlenen dal yoksa null. */
  ahead: number | null;
  behind: number | null;
  changed: number;
  files: { path: string; code: string; from?: string }[];
  conflicts: GitConflict[];
  merging: boolean;
  rebasing: boolean;
  lastSync: string | null;
  lastResult: { outcome: string; message: string; at: string } | null;
  error?: string;
}
export interface GitResult {
  ok: boolean;
  /** up-to-date, synced, conflict, auth, offline, timeout, no-remote, no-git, no-repo, busy, … */
  outcome: string;
  committed: number;
  pushed: number;
  pulled: number;
  /** Çekmeyle değişen dosyalar. */
  files: string[];
  conflicts: GitConflict[];
  /** Çakışma uygulamanın dışında başlamış, yarım bir birleştirmeden geliyor. */
  merging?: boolean;
  message: string;
  /** Git'in ham çıktısı (kısaltılmış). */
  detail: string;
}
declare global {
  interface Window {
    api: Api;
  }
}
