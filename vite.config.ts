import { existsSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Staging bisa dipilih lewat `--mode staging` (lokal) atau env var
  // VITE_APP_ENV=staging (mis. env vars Preview di Vercel).
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const isStaging = mode === 'staging' || env.VITE_APP_ENV === 'staging';

  if (isStaging) {
    // Pengaman: build/dev staging tidak boleh diam-diam memakai Supabase produksi.
    if (env.VITE_APP_ENV !== 'staging') {
      throw new Error(
        'Mode staging butuh VITE_APP_ENV=staging beserta VITE_SUPABASE_URL/ANON_KEY project staging ' +
          '(di .env.staging lokal, atau di environment variables hosting).'
      );
    }
    if (existsSync('.env') && existsSync('.env.staging')) {
      const prodEnv = loadEnv('production', process.cwd(), 'VITE_');
      if (prodEnv.VITE_SUPABASE_URL === env.VITE_SUPABASE_URL) {
        throw new Error(
          '.env.staging masih menunjuk ke Supabase produksi. Isi dengan URL project staging.'
        );
      }
    }
  }

  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: {
          name: isStaging
            ? 'POS Lite Penjualan (Staging)'
            : 'POS Lite Penjualan',
          short_name: isStaging ? 'POS Staging' : 'POS Kasir',
          description:
            'Aplikasi Point of Sale offline-first untuk kasir, shift, stok, dan laporan.',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          background_color: '#f8fafc',
          theme_color: isStaging ? '#f59e0b' : '#059669',
          lang: 'id',
          icons: [
            {
              src: '/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest,jpg,jpeg}'],
          navigateFallback: '/index.html',
        },
      }),
    ],
  };
});
