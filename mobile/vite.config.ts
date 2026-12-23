// Mobil web paketi: masaüstüyle aynı arayüz (depo kökündeki index.html + src/), giriş betiği ve
// güvenlik ilkesi değiştirilerek mobile/www içine derlenir. Capacitor bu klasörü APK'ya gömer.
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const repo = resolve(import.meta.dirname, '..');

// WebView'de özel şemalar yok: kasa dosyaları Capacitor'ın yerel sunucusundan (aynı köken) ya da blob
// adreslerinden gelir; eklenti kodu blob adresinden ES modülü olarak yüklenir.
const CSP = [
  "default-src 'self'",
  "script-src 'self' blob:",
  "font-src 'self' data:",
  "img-src 'self' blob: data: https:",
  "media-src 'self' blob:",
  "frame-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  // api.github.com yalnız düz tarayıcıda gerekir; cihazda istekler yerel eklentiden (GitHubPlugin.java) yapılır.
  "connect-src 'self' blob: ws://localhost:* https://api.github.com",
].join('; ');

/** Kökteki index.html'i mobil sayfaya çevirir (dosya kopyalanmaz; masaüstü sayfası değiştikçe mobil de onu izler). */
function mobileHtml(): Plugin {
  const must = (html: string, from: RegExp | string, to: string) => {
    const next = html.replace(from, to);
    // i18n-ignore: derleme hatası
    if (next === html) throw new Error(`mobil index.html dönüşümü: beklenen parça bulunamadı: ${from}`);
    return next;
  };
  return {
    name: 'defter-mobile-html',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        html = must(html, /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")[^"]*(")/, `$1${CSP}$2`);
        html = must(html, '<title>', '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />\n    <meta name="theme-color" content="#16171a" />\n    <title>');
        html = must(html, '<html lang="tr">', '<html lang="tr" class="mobile">');
        html = must(html, 'src="/src/main.ts"', 'src="/mobile/src/main.ts"');
        return html;
      },
    },
  };
}

export default defineConfig({
  root: repo,
  base: './',
  plugins: [mobileHtml()],
  build: { outDir: resolve(repo, 'mobile/www'), emptyOutDir: true, chunkSizeWarningLimit: 3000 },
  server: { port: 5184, strictPort: false },
});
