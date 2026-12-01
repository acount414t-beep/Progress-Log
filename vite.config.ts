import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Relative base so the build loads from file:// in Electron, from the Android WebView, and from any
// sub-folder on a web host (e.g. GitHub Pages at https://user.github.io/progress-logs/).
export default defineConfig({
  base: './',
  plugins: [
    react(),
    // PWA (installable web app, mainly for iPhone/iPad). The service worker is registered only when the
    // app runs in a browser from an https/localhost address — never in the Windows or Android apps.
    VitePWA({
      registerType: 'prompt',
      injectRegister: null,
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        id: './',
        name: 'Progress Logs',
        short_name: 'Progress Logs',
        description: 'Site production log: columns, trucks, notes, photos and maps — works offline.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: '#1C1E1B',
        theme_color: '#1C1E1B',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico,webmanifest,woff2}'],
        globIgnores: ['icon.png'], // 800 KB original; the PWA icons cover it
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 4000,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
  },
} as never);
