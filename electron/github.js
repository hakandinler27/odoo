// GitHub ile eşitlemenin masaüstü çevresi (motor: shared/github/). İstekler ana süreçten yapılır; erişim anahtarı
// işletim sisteminin şifrelemesiyle (Windows'ta DPAPI) kullanıcı klasöründe durur ve arayüze hiçbir zaman gönderilmez.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchTransport } from '../shared/github/client.js';
import { GitHubSync } from '../shared/github/service.js';
import { L } from '../shared/i18n.js';
import { nodeFs } from './node-fs.js';

const missing = (err) => {
  if (err.code === 'ENOENT') return null;
  throw err;
};

/** Şifreli anahtar dosyası. Sistem şifrelemesi yoksa (ör. anahtarlığı olmayan Linux) saklamayı reddeder. */
export function tokenStore(file, safeStorage, platform = process.platform) {
  let cached;
  const available = async () => {
    if (platform === 'linux' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())) return false;
    return safeStorage.isAsyncEncryptionAvailable();
  };
  const set = async (token) => {
    if (!(await available())) throw new Error(L('Bu bilgisayarda anahtarı şifreli saklama olanağı yok; açık metin olarak saklanmayacağı için bağlanılamıyor.'));
    const sealed = await safeStorage.encryptStringAsync(token);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file + '.yeni', sealed, { mode: 0o600 });
    await fs.rename(file + '.yeni', file);
    cached = token;
  };
  const get = async () => {
    if (cached !== undefined) return cached;
    const sealed = await fs.readFile(file).catch(missing);
    if (!sealed || !(await available())) return null;
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(sealed);
      if (shouldReEncrypt) await set(result).catch(() => {});
      return (cached = result);
    } catch {
      return null; // Başka kullanıcıdan/bilgisayardan kopyalanmış dosya: anahtar yeniden istenir.
    }
  };
  return {
    available,
    get,
    set,
    has: async () => !!(await get()),
    clear: async () => {
      cached = undefined;
      await fs.rm(file, { force: true });
    },
  };
}

/** Durum dosyası (taban, son sonuç): kasanın dışında, bölünmeden yazılır. */
export function stateStore(dir, name) {
  const disk = nodeFs(dir);
  return {
    load: async () => {
      const text = await disk.readText(name).catch(missing);
      try {
        return text ? JSON.parse(text) : null;
      } catch {
        return null; // Bozuk durum: yeniden bağlanınca iki taraf birleştirilir, hiçbir şey silinmez.
      }
    },
    save: async (data) => {
      await disk.mkdir('');
      await disk.replaceText(name, JSON.stringify(data));
    },
    clear: () => disk.remove(name),
  };
}

/**
 * IPC kaydı (electron/main.js çağırır). Kasa başına tek hizmet tutulur; kilit oradadır.
 * @param {{ ipcMain: import('electron').IpcMain, safeStorage: import('electron').SafeStorage, fetch: typeof globalThis.fetch,
 *   getVault: () => import('./vault.js').Vault | null, dir: string, broadcast: (channel: string, payload: unknown) => void,
 *   git: { flush: (block: boolean) => Promise<void>, merged: (files: string[]) => Promise<void>, active: () => Promise<boolean> }, testApi?: string | null }} deps
 *   testApi: uçtan uca sınamanın sahte sunucusu; paketlenmiş uygulamada her zaman null'dır.
 */
export function registerGitHubIpc({ ipcMain, safeStorage, fetch, getVault, dir, broadcast, git, testApi = null }) {
  /** @type {Map<string, { service: GitHubSync, vault: import('./vault.js').Vault }>} */
  const services = new Map();
  const keyOf = (root) => crypto.createHash('sha1').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex').slice(0, 20);

  const get = () => {
    const vault = getVault();
    if (!vault) throw new Error(L('Açık kasa yok'));
    const key = keyOf(vault.root);
    const old = services.get(key);
    if (old) {
      old.vault = vault;
      return old.service;
    }
    const entry = { vault, service: /** @type {any} */ (null) };
    let tokens = tokenStore(path.join(dir, `${key}.key`), safeStorage);
    if (testApi) {
      let token = null; // Sınama ortamında anahtarlık yok; anahtar yalnız bellekte.
      tokens = { available: async () => true, get: async () => token, set: async (t) => void (token = t), has: async () => !!token, clear: async () => void (token = null) };
    }
    entry.service = new GitHubSync({
      fs: nodeFs(vault.root),
      transport: fetchTransport({ fetch, getToken: tokens.get, ...(testApi && { base: testApi }) }),
      tokens,
      store: stateStore(dir, `${key}.json`),
      history: vault.history,
      maxSize: 50 * 1024 * 1024,
      otherMethod: () => (getVault() === entry.vault ? git.active() : Promise.resolve(false)),
      onState: (state) => broadcast('github:state', state),
      flush: git.flush,
      merged: async (files) => {
        // Dosya izleyici biraz geç bildirir; pencereler yeniden okumadan önce indeks güncel olsun.
        for (const rel of files) {
          if (rel.split('/').some((p) => p.startsWith('.'))) continue;
          if (await entry.vault.fs.exists(rel)) await entry.vault.indexFile(rel).catch(() => {});
          else entry.vault.index.remove(rel);
        }
        await git.merged(files);
        // .defter/ izleyicinin dışındadır: gelen yer imleri, çalışma alanları ve kartlar ayrıca duyurulur.
        for (const name of ['bookmarks.json', 'workspaces.json', 'cards.json']) if (files.includes(`.defter/${name}`)) broadcast('data:changed', name);
      },
    });
    services.set(key, entry);
    return entry.service;
  };

  ipcMain.handle('github:status', async () => {
    const service = get();
    await service.recover().catch(() => {});
    return service.status();
  });
  ipcMain.handle('github:repos', (_e, token) => get().repos(String(token ?? '')));
  ipcMain.handle('github:connect', (_e, input) => get().connect({ token: String(input?.token ?? ''), repo: String(input?.repo ?? '') }));
  ipcMain.handle('github:disconnect', () => get().disconnect());
  ipcMain.handle('github:sync', (_e, confirm) => get().sync({ confirm: confirm && typeof confirm === 'object' ? { key: String(confirm.key), choice: confirm.choice === 'restore' ? 'restore' : 'delete' } : null }));
  return { active: async () => !!getVault() && get().connected() };
}
