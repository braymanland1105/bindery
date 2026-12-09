import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: [
        'icons/bindery.svg',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'pdfjs/**/*',
        'fonts/word/**/*',
        'ocr/**/*'
      ],
      manifest: {
        name: 'Bindery',
        short_name: 'Bindery',
        description: 'Merge PDFs and Word documents, optimize, OCR, make booklets, and print posters entirely on your device.',
        theme_color: '#4c46b8',
        background_color: '#fbf8ff',
        display: 'standalone',
        start_url: './',
        scope: './',
        orientation: 'any',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable'
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          },
          {
            src: 'icons/bindery.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any'
          }
        ]
      },
      workbox: {
        globPatterns: [
          '**/*.{js,css,html,svg,png,woff2}'
        ],
        globIgnores: ['ocr/**', 'fonts/word/**', 'pdfjs/**', 'word/lib/**'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /\/ocr\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'bindery-ocr',
              expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          },
          {
            urlPattern: /\/fonts\/word\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'bindery-word-fonts',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          },
          {
            urlPattern: /\/pdfjs\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'bindery-pdfjs-assets',
              expiration: { maxEntries: 220, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          },
          {
            urlPattern: /\/word\/lib\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'bindery-word-libs',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          }
        ]
      }
    })
  ],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        main: path.resolve(root, 'index.html'),
        wordEngine: path.resolve(root, 'word-engine.html')
      }
    }
  },
  worker: {
    format: 'es'
  },
  server: {
    port: 5173
  }
});
