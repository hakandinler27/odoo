// Mobil açılış: `window.api` kurulur, sonra masaüstüyle aynı arayüz (src/main.ts) yüklenir ve
// üstüne dokunmatik kabuk eklenir. Sıra önemlidir: src/main.ts yüklenirken `window.api`yi okur.
import { createMobileBackend } from './api';
import type { Platform } from './platform';

export async function bootMobile(platform: Platform) {
  document.documentElement.classList.add('mobile');
  document.documentElement.classList.toggle('mobile-native', platform.native);
  const backend = createMobileBackend(platform);
  window.api = backend.api;
  await import('../main');
  const { setupShell } = await import('./shell');
  setupShell(backend);
  return backend;
}
