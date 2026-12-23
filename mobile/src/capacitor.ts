// Android ortamı (Capacitor). Kasalar uygulamanın kendi deposunda durur:
//   <uygulama verisi>/files/vaults/<kasa adı>/…   (Directory.Data; izin gerekmez, başka uygulamalar göremez,
//   uygulama kaldırılınca silinir). Notları dışarı almak/içeri sokmak için zip dışa/içe aktarma kullanılır.
import { App } from '@capacitor/app';
import { AppLauncher } from '@capacitor/app-launcher';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { L } from '../../shared/i18n.js';
import { capacitorNotifications } from './notifications';
import { nativeGitHub } from './github';
import type { OpenedVault, Platform, VaultFs } from '../../src/mobile/platform';

const DIR = Directory.Data;
const VAULTS = 'vaults';

const fsError = (code: string, path: string) => Object.assign(new Error(`${code}: ${path}`), { code });
// Eklentinin hata kodları (FilesystemErrors.kt): 0008 dosya yok, 0010 klasör zaten var, 0011 üst klasör yok.
const pluginCode = (err: unknown) => String((err as { code?: string })?.code ?? '') + ' ' + String((err as Error)?.message ?? '');
const isMissing = (err: unknown) => /OS-PLUG-FILE-00(08|11)|does not exist|no such file|not found|missing parent/i.test(pluginCode(err));

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
function fromBase64(data: string) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Kasa köküne bağlı dosya sistemi (shared/core/fs.js arayüzü), Capacitor Filesystem üzerinde. */
export function capacitorFs(base: string): VaultFs {
  const at = (p: string) => (p ? `${base}/${p}` : base);
  const stat = async (p: string) => {
    try {
      const st = await Filesystem.stat({ path: at(p), directory: DIR });
      return { isDir: st.type === 'directory', isFile: st.type === 'file', size: st.size, mtime: st.mtime, ctime: st.ctime ?? st.mtime };
    } catch {
      throw fsError('ENOENT', p);
    }
  };
  const exists = (p: string) => stat(p).then(() => true, () => false);
  /** Okuma hatasını Node'daki kodlara çevirir: dosya yoksa ENOENT. */
  const reading = async <T>(p: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      if (isMissing(err) || !(await exists(p))) throw fsError('ENOENT', p);
      throw err;
    }
  };
  const write = async (p: string, data: string, encoding: Encoding | undefined, exclusive?: boolean) => {
    if (exclusive && (await exists(p))) throw fsError('EEXIST', p);
    try {
      await Filesystem.writeFile({ path: at(p), directory: DIR, data, encoding });
    } catch (err) {
      if (isMissing(err)) throw fsError('ENOENT', p);
      throw err;
    }
  };
  return {
    readText: (p) => reading(p, async () => (await Filesystem.readFile({ path: at(p), directory: DIR, encoding: Encoding.UTF8 })).data as string),
    readBytes: (p) => reading(p, async () => fromBase64((await Filesystem.readFile({ path: at(p), directory: DIR })).data as string)),
    writeText: (p, text, opts) => write(p, text, Encoding.UTF8, opts?.exclusive),
    writeBytes: (p, bytes, opts) => write(p, toBase64(bytes), undefined, opts?.exclusive),
    readdir: (p) =>
      reading(p, async () =>
        (await Filesystem.readdir({ path: at(p), directory: DIR })).files.map((f) => ({
          name: f.name,
          isDir: f.type === 'directory',
          isFile: f.type === 'file',
          size: f.size,
          mtime: f.mtime,
        })),
      ),
    stat,
    async mkdir(p) {
      try {
        await Filesystem.mkdir({ path: at(p), directory: DIR, recursive: true });
      } catch (err) {
        const st = await stat(p).catch(() => null);
        if (!st?.isDir) throw err; // Klasör zaten varsa hata değildir.
      }
    },
    async rename(from, to) {
      if (!(await exists(from))) throw fsError('ENOENT', from);
      await Filesystem.rename({ from: at(from), to: at(to), directory: DIR, toDirectory: DIR });
    },
    async remove(p) {
      const st = await stat(p).catch(() => null);
      if (!st) return;
      if (st.isDir) await Filesystem.rmdir({ path: at(p), directory: DIR, recursive: true });
      else await Filesystem.deleteFile({ path: at(p), directory: DIR });
    },
    exists,
    removeEmptyDir: (p) => Filesystem.rmdir({ path: at(p), directory: DIR, recursive: false }),
  };
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/** Dosyayı önbelleğe yazıp sistemin paylaşım menüsünü açar (FileProvider yalnız önbellek klasörünü paylaşabilir). */
async function shareBytes(name: string, base64: string) {
  const path = `paylas/${name}`;
  await Filesystem.rmdir({ path: 'paylas', directory: Directory.Cache, recursive: true }).catch(() => {});
  const { uri } = await Filesystem.writeFile({ path, directory: Directory.Cache, data: base64, recursive: true });
  await Share.share({ title: name, files: [uri], dialogTitle: name });
}

export function capacitorPlatform(): Platform {
  const root = capacitorFs(VAULTS);
  const github = (name: string) => nativeGitHub(name, capacitorFs('github'), fromBase64);
  return {
    native: true,
    notifications: capacitorNotifications(),
    storageNote:
      L('Notlar bu cihazda, uygulamanın kendi deposunda durur: başka uygulamalar göremez ve uygulama kaldırılırsa silinir. Yedeklemek ya da bilgisayara almak için kasayı zip olarak dışa aktar.'),
    async listVaults() {
      await root.mkdir('');
      return (await root.readdir('')).filter((e) => e.isDir && !e.name.startsWith('.')).map((e) => e.name).sort((a, b) => a.localeCompare(b, 'tr'));
    },
    async openVault(name): Promise<OpenedVault> {
      const base = `${VAULTS}/${name}`;
      const fs = capacitorFs(base);
      await fs.mkdir('');
      // Kasa klasörünün dosya adresi bir kez alınır; görsel/ses/video adresleri ondan eşzamanlı üretilir.
      const { uri } = await Filesystem.getUri({ path: base, directory: DIR });
      const web = Capacitor.convertFileSrc(uri).replace(/\/+$/, '');
      return { fs, root: uri, fileUrl: (path) => `${web}/${encodePath(path)}` };
    },
    async deleteVault(name) {
      const { tokens, store } = github(name);
      await tokens.clear();
      await store.clear();
      await root.remove(name);
    },
    github,
    saveFile: (name, bytes) => shareBytes(name, toBase64(bytes)),
    async openVaultFile(vault, path) {
      try {
        await shareBytes(path.split('/').pop()!, toBase64(await vault.fs.readBytes(path)));
        return '';
      } catch (err) {
        const text = String((err as Error)?.message ?? err);
        return /cancel/i.test(text) ? '' : L`Dosya paylaşılamadı: ${text}`;
      }
    },
    async openExternal(url) {
      await AppLauncher.openUrl({ url });
    },
    // Android WebView'de window.print() çalışmaz; yazdırma ve PDF masaüstünde.
    async print() {
      return { ok: false, reason: L('Yazdırma ve PDF dışa aktarma mobil sürümde yok; masaüstü sürümünü kullan.') };
    },
    onResume(cb) {
      void App.addListener('resume', cb);
    },
    onPause(cb) {
      void App.addListener('pause', cb);
    },
    onBack(handler) {
      void App.addListener('backButton', () => {
        if (!handler()) void App.minimizeApp();
      });
    },
  };
}
