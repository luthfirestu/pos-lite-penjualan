import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.posapp.kasir',
  appName: 'POS Lite Penjualan',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;