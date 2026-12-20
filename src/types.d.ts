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
export interface GraphData {
  nodes: { id: string; label: string; exists: boolean }[];
  edges: { source: string; target: string }[];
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
