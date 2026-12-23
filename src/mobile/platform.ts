// Mobil kabuğun altındaki ortam: dosyaların nerede durduğu ve işletim sistemine ait işler.
// İki uyarlaması vardır: mobile/src/capacitor.ts (Android, Capacitor) ve ./webfs.ts (düz tarayıcı; IndexedDB).

import type { NotificationPort } from '../../shared/reminders.js';

/** Kasa köküne bağlı dosya sistemi (shared/core/fs.js içindeki VaultFs). */
export interface VaultFs {
  readText(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  writeText(path: string, text: string, opts?: { exclusive?: boolean }): Promise<void>;
  writeBytes(path: string, bytes: Uint8Array, opts?: { exclusive?: boolean }): Promise<void>;
  readdir(path: string): Promise<{ name: string; isDir: boolean; isFile: boolean; size?: number; mtime?: number }[]>;
  stat(path: string): Promise<{ isDir: boolean; isFile: boolean; size: number; mtime: number; ctime: number }>;
  mkdir(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  removeEmptyDir?(path: string): Promise<void>;
}

/** GitHub eşitlemesinin (shared/github/) ortama bağlı parçaları; her kasa için ayrıdır. */
export interface GitHubPlatform {
  transport(req: { method: string; path: string; headers: Record<string, string>; body?: string; token?: string }): Promise<{ status: number; headers: Record<string, string>; bytes: Uint8Array }>;
  tokens: { available(): Promise<boolean>; has(): Promise<boolean>; set(token: string): Promise<void>; clear(): Promise<void> };
  /** Eşitleme durumu; kasanın dışında durur. */
  store: { load(): Promise<any>; save(data: unknown): Promise<void>; clear(): Promise<void> };
  maxSize: number;
}

export interface OpenedVault {
  fs: VaultFs;
  /** Kasanın adresi: arayüzde gösterilir ve kasaya özgü ayarların anahtarıdır. */
  root: string;
  /** Kasa içi dosyanın (görsel, ses, video, PDF) arayüzde yüklenebilecek adresi. */
  fileUrl(path: string): string;
  /** Kasa kapanırken (başka kasaya geçiş) çağrılır. */
  dispose?(): void;
}

export interface Platform {
  /** Gerçek cihaz (Capacitor) mı, düz tarayıcı mı. */
  native: boolean;
  /** Dosyaların nerede durduğunu kullanıcıya anlatan kısa metin (kasa penceresinde gösterilir). */
  storageNote: string;
  listVaults(): Promise<string[]>;
  /** Kasayı açar; yoksa boş olarak oluşturur. */
  openVault(name: string): Promise<OpenedVault>;
  /** Kasayı, GitHub anahtarını ve eşitleme durumunu siler. */
  deleteVault(name: string): Promise<void>;
  github(vault: string): GitHubPlatform;
  /** Üretilen dosyayı kullanıcıya verir: cihazda paylaşım menüsü, tarayıcıda indirme. */
  saveFile(name: string, bytes: Uint8Array, mime: string): Promise<void>;
  /** Kasadaki dosyayı başka bir uygulamayla açar/paylaşır; sorun varsa iletisini döndürür. */
  openVaultFile(vault: OpenedVault, path: string): Promise<string>;
  openExternal(url: string): Promise<void>;
  /** Yazdırma; desteklenmiyorsa { ok: false, reason }. */
  print(): Promise<{ ok: boolean; reason: string }>;
  /** Uygulama öne geldi (başka uygulamadan dönüş). */
  onResume(cb: () => void): void;
  /** Uygulama arka plana gidiyor: kaydetme zamanı. */
  onPause(cb: () => void): void;
  /** Android geri tuşu: işleyici true dönerse olay tüketilmiştir, dönmezse uygulama arka plana alınır. */
  onBack?(handler: () => boolean): void;
  /** İşletim sistemine kurulan bildirimler (hatırlatmalar); yoksa hatırlatmalar yalnız uygulama içi karttır. */
  notifications?: NotificationPort;
}
