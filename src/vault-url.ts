// Kasadaki dosyaların (görsel, ses, video, PDF) ve eklenti kodunun arayüzden yüklendiği adresler.
// Masaüstünde Electron'un özel şemaları kullanılır (electron/main.js: vault-file://, defter-plugin://).
// Mobil kabuk açılışta kendi eşlemesini kurar (src/mobile/api.ts): WebView dosya adresi ya da blob adresi.

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

let fileUrl = (path: string): string => 'vault-file://v/' + encodePath(path);
let pluginUrl = async (entry: string): Promise<string> => `defter-plugin://p/${encodePath(entry)}?v=${Date.now()}`;

/** Kasa içi dosya yolunun (köke göre) arayüzde kullanılacak adresi. */
export const vaultUrl = (path: string): string => fileUrl(path);

/** Eklenti giriş dosyasının (eklenti klasörüne göre) ES modülü olarak içe aktarılacağı adres; her çağrıda tazedir. */
export const pluginModuleUrl = (entry: string): Promise<string> => pluginUrl(entry);

/** Adres eşlemelerini değiştirir (yalnız mobil kabuk çağırır). */
export function setUrlMappers(mappers: { file?: (path: string) => string; plugin?: (entry: string) => Promise<string> }) {
  if (mappers.file) fileUrl = mappers.file;
  if (mappers.plugin) pluginUrl = mappers.plugin;
}
