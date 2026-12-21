export interface TreeNode {
  type: 'dir' | 'file';
  name: string;
  path: string;
  children?: TreeNode[];
}
export interface Snapshot {
  tree: TreeNode[];
  notes: { path: string; tags: string[]; aliases: string[] }[];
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
export interface Api {
  getVault(): Promise<VaultInfo | null>;
  chooseVault(): Promise<VaultInfo | null>;
  snapshot(): Promise<Snapshot>;
  readNote(path: string): Promise<string>;
  writeNote(path: string, content: string): Promise<void>;
  createNote(path: string, content?: string): Promise<string>;
  createFolder(path: string): Promise<void>;
  saveAttachment(name: string, bytes: ArrayBuffer): Promise<string>;
  rename(from: string, to: string): Promise<string[]>;
  remove(path: string): Promise<void>;
  backlinks(path: string): Promise<{ path: string; lines: LineHit[] }[]>;
  outgoing(path: string): Promise<{ target: string; path: string | null }[]>;
  search(query: string): Promise<{ path: string; hits: LineHit[] }[]>;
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
  openExternal(url: string): Promise<void>;
  openFile(path: string): Promise<string>;
  onVaultChanged(cb: (paths: string[]) => void): () => void;
}
declare global {
  interface Window {
    api: Api;
  }
}
