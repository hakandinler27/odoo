// Mobil giriş noktası. Cihazda (Capacitor) dosyalar uygulamanın kendi deposunda durur; düz tarayıcıda
// açılırsa aynı arayüz IndexedDB üzerinde çalışır (deneme ve otomatik sınama için).
import { Capacitor } from '@capacitor/core';
import { L } from '../../shared/i18n.js';
import { bootMobile } from '../../src/mobile/boot';
import { webPlatform } from '../../src/mobile/webfs';

async function main() {
  const platform = Capacitor.isNativePlatform() ? (await import('./capacitor')).capacitorPlatform() : webPlatform();
  await bootMobile(platform);
}

main().catch((err) => {
  console.error(err);
  const box = document.createElement('pre');
  box.style.cssText = 'padding:24px;white-space:pre-wrap;color:#ef6b73;font:14px/1.5 system-ui';
  box.textContent = L`Onedaisy Note açılamadı:\n${err?.stack ?? err}`;
  document.body.prepend(box);
});
