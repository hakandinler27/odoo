// GitHub eşitlemesinin cihaz tarafı: istekleri ve erişim anahtarını yerel eklenti (GitHubPlugin.java) tutar.
// Anahtar WebView'e geri dönmez; istekler sayfanın güvenlik ilkesinden (CSP) bağımsız, yerel HTTP ile yapılır.
import { registerPlugin } from '@capacitor/core';
import { sha1Hex } from '../../shared/core/sha1.js';
import type { GitHubPlatform, VaultFs } from '../../src/mobile/platform';

interface GitHubPlugin {
  available(): Promise<{ value: boolean }>;
  hasToken(opts: { vault: string }): Promise<{ value: boolean }>;
  setToken(opts: { vault: string; token: string }): Promise<void>;
  clearToken(opts: { vault: string }): Promise<void>;
  request(opts: { vault: string; method: string; path: string; headers: Record<string, string>; body?: string; token?: string }): Promise<{ status: number; headers: Record<string, string>; data: string }>;
}
const plugin = registerPlugin<GitHubPlugin>('DefterGitHub');

/** @param disk uygulamanın özel klasörü `github/` (kasaların dışında; yedeğe girmez, bkz. res/xml) */
export function nativeGitHub(name: string, disk: VaultFs, fromBase64: (data: string) => Uint8Array): GitHubPlatform {
  const vault = sha1Hex(name).slice(0, 20);
  const file = `${vault}.json`;
  const next = `${vault}.yeni`;
  const read = async (path: string) => {
    try {
      return JSON.parse(await disk.readText(path)) as unknown;
    } catch {
      return null; // Yok ya da yarım kalmış.
    }
  };
  return {
    maxSize: 20 * 1024 * 1024, // Dosyalar köprüden base64 olarak geçer.
    transport: async (req) => {
      const res = await plugin.request({ vault, ...req });
      return { status: res.status, headers: res.headers, bytes: fromBase64(res.data) };
    },
    tokens: {
      available: async () => (await plugin.available()).value,
      has: async () => (await plugin.hasToken({ vault })).value,
      set: (token) => plugin.setToken({ vault, token }),
      clear: () => plugin.clearToken({ vault }),
    },
    store: {
      load: async () => (await read(file)) ?? (await read(next)),
      async save(data) {
        await disk.mkdir('');
        await disk.writeText(next, JSON.stringify(data));
        await disk.rename(next, file).catch(async () => {
          await disk.remove(file);
          await disk.rename(next, file);
        });
      },
      async clear() {
        await disk.remove(next);
        await disk.remove(file);
      },
    },
  };
}
