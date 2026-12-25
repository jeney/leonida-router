import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({
  base: process.env.BASE ?? '/leonida-router/',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'] },
  plugins: [VitePWA({
    registerType: 'autoUpdate', includeAssets: ['icon.svg', 'icon-192.png'],
    manifest: { name: 'Leonida Router', short_name: 'Leonida', description: 'Fast GTA 6 completion routes from wherever you are.', display: 'standalone', background_color: '#0b1f26', theme_color: '#0b1f26', icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }] },
    workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2,json,bin}'], maximumFileSizeToCacheInBytes: 8e6 },
  })],
});
