// Düz tarayıcı ortamı (Capacitor yokken): kasalar IndexedDB'de durur. Mobil arayüzün tarayıcıda
// denenebilmesi ve otomatik sınanabilmesi içindir; telefonda bu değil mobile/src/capacitor.ts kullanılır.
//
// Dosyalar bellekte tutulur (shared/core/fs.js: MemoryFs) ve her değişiklik IndexedDB'ye yazılır;
// kasa açılırken tamamı belleğe okunur. Büyük kasalar için uygun değildir.
import { MemoryFs } from '../../shared/core/fs.js';
import { L } from '../../shared/i18n.js';
import { mediaKind } from '../../shared/media.js';
import type { OpenedVault, Platform } from './platform';

const DB_NAME = 'defter-mobil';
const FILES = 'files';
const VAULTS = 'vaults';
const SEP = '\n';

interface Row {
  key: string;
  dir?: boolean;
  bytes?: Uint8Array;
  mtime?: number;
  ctime?: number;
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

let dbPromise: Promise<IDBDatabase> | null = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(FILES, { keyPath: 'key' });
      open.result.createObjectStore(VAULTS, { keyPath: 'name' });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

const vaultRange = (name: string) => IDBKeyRange.bound(name + SEP, name + SEP + '\uffff');

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  bmp: 'image/bmp', avif: 'image/avif', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4',
  flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', pdf: 'application/pdf',
};
export const mimeOf = (path: string) => MIME[path.split('.').pop()!.toLowerCase()] ?? (mediaKind(path) ? '' : 'application/octet-stream');

export function download(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function openVault(name: string): Promise<OpenedVault> {
  const d = await db();
  await req(d.transaction(VAULTS, 'readwrite').objectStore(VAULTS).put({ name }));
  const rows = (await req(d.transaction(FILES).objectStore(FILES).getAll(vaultRange(name)))) as Row[];
  const fs = new MemoryFs();
  for (const row of rows) {
    const path = row.key.slice(name.length + 1);
    if (row.dir) fs.dirs.add(path);
    else fs.files.set(path, { bytes: row.bytes!, mtime: row.mtime ?? 0, ctime: row.ctime ?? 0 });
  }
  // Blob adresleri: dosya değişince (ya da silinince) eskisi bırakılır.
  const urls = new Map<string, string>();
  const drop = (path: string) => {
    const url = urls.get(path);
    if (url) URL.revokeObjectURL(url);
    urls.delete(path);
  };
  fs.onChange = (change: { type: string; path: string; file?: { bytes: Uint8Array; mtime: number; ctime: number } }) => {
    drop(change.path);
    const store = d.transaction(FILES, 'readwrite').objectStore(FILES);
    const key = name + SEP + change.path;
    if (change.type === 'del') store.delete(key);
    else if (change.type === 'mkdir') store.put({ key, dir: true } satisfies Row);
    else store.put({ key, ...change.file! } satisfies Row);
  };
  return {
    fs,
    root: `tarayıcı:/${name}`, // i18n-ignore: ayar anahtarı
    fileUrl(path) {
      let url = urls.get(path);
      const file = fs.files.get(path);
      if (!url && file) {
        url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: mimeOf(path) }));
        urls.set(path, url);
      }
      return url ?? 'about:blank#yok';
    },
    dispose() {
      for (const path of [...urls.keys()]) drop(path);
    },
  };
}

export function webPlatform(): Platform {
  return {
    native: false,
    // Tarayıcıda kapalıyken de gelen bildirim yoktur; uçtan uca sınama (mobile/test) buraya sahtesini koyar.
    notifications: (window as { defterTestNotifications?: Platform['notifications'] }).defterTestNotifications,
    storageNote: L('Notlar bu tarayıcının yerel deposunda (IndexedDB) durur; tarayıcı verileri silinirse kaybolur. Yedek için kasayı zip olarak dışa aktar.'),
    async listVaults() {
      const rows = (await req((await db()).transaction(VAULTS).objectStore(VAULTS).getAll())) as { name: string }[];
      return rows.map((r) => r.name).sort((a, b) => a.localeCompare(b, 'tr'));
    },
    openVault,
    async deleteVault(name) {
      const tx = (await db()).transaction([FILES, VAULTS], 'readwrite');
      tx.objectStore(FILES).delete(vaultRange(name));
      await req(tx.objectStore(VAULTS).delete(name));
    },
    async saveFile(name, bytes, mime) {
      download(name, bytes, mime);
    },
    async openVaultFile(vault, path) {
      window.open(vault.fileUrl(path), '_blank', 'noopener');
      return '';
    },
    async openExternal(url) {
      window.open(url, '_blank', 'noopener');
    },
    async print() {
      window.print();
      return { ok: true, reason: '' };
    },
    onResume(cb) {
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && cb());
    },
    onPause(cb) {
      document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && cb());
    },
  };
}
