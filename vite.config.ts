import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { VitePWA } from "vite-plugin-pwa";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import path from "path";
import { fileURLToPath } from "url";
import { copyFileSync, existsSync } from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const spaFallbackPlugin = () => ({
  name: "spa-404-fallback",
  closeBundle() {
    const indexPath = path.resolve(__dirname, "dist/index.html");
    const fallbackPath = path.resolve(__dirname, "dist/404.html");

    if (existsSync(indexPath)) {
      copyFileSync(indexPath, fallbackPath);
    }
  },
});

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: "::",
    port: 8080,
    // Allow cloudflared tunnels + all subdomains (DNS rebinding protection)
    allowedHosts: true,
    hmr: {
      overlay: false,
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon.png', 'icon-192.png', 'icon-512.png', 'icon-192.webp', 'icon-512.webp', 'apple-touch-icon.png'],
      manifest: {
        name: 'CafeBoost',
        short_name: 'CafeBoost',
        description: 'QR ordering, loyalty, bookings, payments, and live cafe operations in one platform.',
        theme_color: '#0f172a',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: '/icon-192.webp',
            sizes: '192x192',
            type: 'image/webp',
            purpose: 'any maskable'
          },
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable'
          },
          {
            src: '/icon-512.webp',
            sizes: '512x512',
            type: 'image/webp',
            purpose: 'any maskable'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ],
        shortcuts: [
          {
            name: 'New Order',
            short_name: 'Order',
            description: 'Place a new order',
            url: '/app/menu'
          },
          {
            name: 'Book Table',
            short_name: 'Book',
            description: 'Make a reservation',
            url: '/app/book'
          },
          {
            name: 'My Orders',
            short_name: 'Orders',
            description: 'View your orders',
            url: '/app/orders'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Perf (2026-09-07): the precache shipped EVERY route chunk to
        // every visitor on first load — including two ~400KB on-demand
        // chunks a QR-table customer almost never needs together with the
        // app shell: vendor-charts (owner dashboards only) and
        // QrScannerDialog (lazy import, opened on tap). Excluded from the
        // precache and given a runtime CacheFirst rule below so their real
        // users cache them on first use. First-visit precache drops by
        // ~810KB (~30%). Route-chunk basenames COLLIDE across audiences
        // (app/Orders vs owner/Orders both emit Orders-*.js), so nothing
        // else is excluded — colliding ignores would silently drop
        // customer chunks from offline support.
        globIgnores: [
          '**/vendor-charts-*.js',
          '**/QrScannerDialog-*.js',
        ],
        // Delete caches left by pre-VitePWA service workers (the old
        // hand-rolled /sw.js used cafeboost-*-v1 cache names).
        cleanupOutdatedCaches: true,
        // Pull our custom push + notificationclick handlers into the
        // Workbox-generated service worker. The handler script lives in
        // /public so it's served at the same origin.
        importScripts: ['/push-handler.js'],
        runtimeCaching: [
          // Excluded-from-precache chunks: cache on first use instead.
          // Lazy route imports fetch these only when the dashboard/scan UI
          // opens; CacheFirst makes the second visit free.
          {
            urlPattern: /\/assets\/(vendor-charts|QrScannerDialog)-[^/]+\.js$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'heavy-chunks-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 14 // 2 weeks
              }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              }
            }
          },
          {
            urlPattern: /\.(?:png|jpg|jpeg|svg|gif|ico)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'images-cache',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 * 30 // 30 days
              }
            }
          }
        ]
      },
      devOptions: {
        enabled: false
      }
    }),
    spaFallbackPlugin(),
    // Upload source maps to Sentry in production builds
    process.env.SENTRY_AUTH_TOKEN && sentryVitePlugin({
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      sourcemaps: { assets: "./dist/**" },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "@tanstack/react-query", "@tanstack/query-core"],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          // Core React
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          // UI component library
          'vendor-ui': ['@radix-ui/react-dialog', '@radix-ui/react-tabs', '@radix-ui/react-popover', '@radix-ui/react-alert-dialog'],
          // Data fetching
          'vendor-query': ['@tanstack/react-query'],
          // Supabase
          'vendor-supabase': ['@supabase/supabase-js'],
          // Charts (heavy — owner dashboard only)
          'vendor-charts': ['recharts'],
          // Date utilities
          'vendor-date': ['date-fns'],
          // Validation
          'vendor-forms': ['zod'],
        }
      }
    },
    // Raise warning threshold temporarily while we measure improvement
    chunkSizeWarningLimit: 600,
    // Generate source maps for Sentry error tracking
    sourcemap: !!process.env.SENTRY_AUTH_TOKEN,
  },
}));
