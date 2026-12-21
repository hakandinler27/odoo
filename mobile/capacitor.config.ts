import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'local.defter.mobile',
  appName: 'Defter',
  webDir: 'www',
  android: {
    // Arayüz https://localhost kökeninden sunulur; kasa dosyaları aynı kökenin _capacitor_file_ yolundan gelir.
    allowMixedContent: false,
  },
};

export default config;
