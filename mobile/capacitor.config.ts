import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.veritemtech.onedaisynote',
  appName: 'Onedaisy Note',
  webDir: 'www',
  // Günlük açıkken Capacitor her eklenti çağrısının içeriğini (notlar, GitHub anahtarı) sistem günlüğüne yazar.
  loggingBehavior: 'none',
  android: {
    // Arayüz https://localhost kökeninden sunulur; kasa dosyaları aynı kökenin _capacitor_file_ yolundan gelir.
    allowMixedContent: false,
  },
  plugins: {
    // res/drawable/ic_stat_defter.xml: durum çubuğu simgesi (tek renk olmalı).
    LocalNotifications: { smallIcon: 'ic_stat_defter', iconColor: '#6A56E8' },
  },
};

export default config;
