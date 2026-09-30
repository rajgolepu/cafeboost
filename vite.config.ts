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
      // Icons are NOT precached (globIgnores drops *.png) — they're fetched
      // by the browser only when the install UI/manifest needs them and
      // runtime-cached on first use. Only the tiny vector favicon rides along.
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'CafeBoost',
        short_name: 'CafeBoost',
        description: 'QR ordering, loyalty, bookings, payments, and live cafe operations in one platform.',
        // Must match the meta theme-color pair in index.html — a slate value
        // here drove the Android install splash and status bar to a colour
        // the design system doesn't use.
        theme_color: '#131110',
        background_color: '#fbf9f7',
        display: 'standalone',
        // The KDS is a landscape kitchen tablet. Pinning to portrait forced
        // it to rotate; let the install follow the device orientation.
        orientation: 'any',
        scope: '/',
        start_url: '/',
        icons: [
          // webp-only: the plugin force-adds every manifest icon to the
          // precache, and the webp pair is 38x smaller than the PNG pair
          // (9KB vs 230KB). Every PWA-installable browser decodes webp;
          // iOS uses the apple-touch-icon <link>, not the manifest.
          {
            src: '/icon-192.webp',
            sizes: '192x192',
            type: 'image/webp',
            purpose: 'any maskable'
          },
          {
            src: '/icon-512.webp',
            sizes: '512x512',
            type: 'image/webp',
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
        globPatterns: ['**/*.{js,css,html,ico,svg,woff2}'],
        // Cold-load (2026-09-09): the precache used to ship EVERY route
        // chunk + every PNG to every visitor — 140 entries / 2.19MB
        // saturating slow connections right after first render, most of
        // it operator surfaces (owner/staff/admin routes, vendor-charts)
        // a QR-table customer never opens. Route chunks are now
        // filename-namespaced by audience (see chunkFileNames above), so
        // they can be excluded collision-free:
        //  - route-{owner,admin,staff}-*: operator dashboards; fetched on
        //    first use (runtime CacheFirst below).
        //  - vendor-charts / QrScannerDialog: unchanged from 2026-09-07.
        //  - *.png (icon-512.png 182KB, apple-touch-icon 44KB, …): PWA
        //    install icons; fetched by the browser only when the install
        //    UI/manifest needs them, runtime-cached on first use.
        // Customer route chunks (route-app-*) stay precached so the menu,
        // cart and cafe pages open without a network round-trip.
        //
        // This is SHELL precaching, not offline ordering: the cart persists
        // to localStorage, but placing an order is a server transaction and
        // needs connectivity. The old comment here claimed customers were
        // "fully offline-capable", which was never true — there is no outbox
        // and no replay queue (audit 2026-09-27). submitOrder() now detects
        // the offline case and says so instead of hanging on a dead socket.
        globIgnores: [
          '**/vendor-charts-*.js',
          '**/QrScannerDialog-*.js',
          '**/route-owner-*.js',
          '**/route-admin-*.js',
          '**/route-staff-*.js',
          '**/route-operator-*.js',
          // GSAP decoration (TextReveal/Marquee/MeshGradient) — landing
          // pages only; pure gsap, nothing customer-app depends on.
          '**/ScrollToSection-*.js',
          '**/*.png',
        ],
        // Extra PNGs that slip past globIgnores (e.g. favicon.png) stay
        // out of the precache — icons are runtime-cached on first use.
        // Delete caches left by pre-VitePWA service workers (the old
        // hand-rolled /sw.js used cafeboost-*-v1 cache names).
        cleanupOutdatedCaches: true,
        // DEPLOY RACE (2026-09-26): without skipWaiting the new SW waits
        // for every open tab to close before activating — a user with a
        // long-lived tab (PWA on a tablet, forgotten dashboard) keeps the
        // OLD worker serving the OLD precached index.html, which imports
        // chunk names that the new deployment deleted → "Something went
        // wrong" on every reload until all tabs close. autoUpdate +
        // skipWaiting + clientsClaim take over on the next navigation; the
        // ErrorBoundary one-shot reload then picks up the fresh shell.
        skipWaiting: true,
        clientsClaim: true,
        // Pull our custom push + notificationclick handlers into the
        // Workbox-generated service worker. The handler script lives in
        // /public so it's served at the same origin.
        importScripts: ['/push-handler.js'],
        runtimeCaching: [
          // Excluded-from-precache chunks: cache on first use instead.
          // Lazy route imports fetch these only when the dashboard/scan UI
          // opens; CacheFirst makes the second visit free.
          {
            urlPattern: /\/assets\/(vendor-charts|QrScannerDialog|ScrollToSection|route-(?:owner|admin|staff|operator))-[^/]+\.js$/i,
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
            // Self-hosted Inter (public/fonts/*.woff2). Same-origin, so the
            // precache already covers it — a runtime rule here would
            // re-fetch it through Workbox and, on a network failure, throw
            // the unhandled `no-response` rejection the console showed.
            // The old fonts.googleapis.com / fonts.gstatic.com rules were
            // removed with the @import they served (2026-09-28).
            urlPattern: /\/fonts\/.*\.woff2$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts-cache',
              expiration: {
                maxEntries: 6,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              },
              // Never let a font failure take down the page render.
              cacheableResponse: { statuses: [0, 200] }
            }
          },
          {
            urlPattern: /\.(?:png|jpg|jpeg|webp|svg|gif|ico)$/,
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
        // Enable in dev so the install prompt and PWA manifest can be
        // exercised without a production build (was disabled — every page
        // load logged a manifest parse error because dev served the SPA
        // fallback at /manifest.webmanifest).
        enabled: true,
        suppressWarnings: true,
        type: 'module',
      }
    }),
    spaFallbackPlugin(),
    // Upload source maps to Sentry in production builds
    process.env.SENTRY_AUTH_TOKEN && sentryVitePlugin({
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      // SECURITY (2026-09-26): the .map files contain the complete original
      // source (pre-minification, comments included) and were publicly
      // served from /assets/*.map — anyone could download the whole
      // codebase. Sentry only needs them during upload, so delete them
      // from the deployment afterwards.
      sourcemaps: { assets: "./dist/**", filesToDeleteAfterUpload: ["./dist/assets/**/*.map", "./dist/**/*.map"] },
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
        // Namespace lazy ROUTE chunks by audience directory (route-app-*,
        // route-owner-*, …). Without this, app/Orders and owner/Orders both
        // emit `Orders-<hash>.js` and the PWA precache cannot exclude the
        // operator surface without dropping the customer chunk by the same
        // basename — the collision that forced the 2026-09-07 precache to
        // ship every route to every visitor. Top-level pages (Landing,
        // CustomerLanding, Auth, KDS, …) keep the default name.
        chunkFileNames: (chunk) => {
          const id = String(chunk.facadeModuleId ?? "");
          const m = id.match(/src[/\\]pages[/\\](app|owner|staff|admin)[/\\]([^/\\]+)\.tsx$/);
          if (m) return `assets/route-${m[1]}-${m[2]}-[hash].js`;
          // Top-level operator pages (owner dashboard, kitchen tablet,
          // owner signup) get the same route-operator-* namespace so the
          // customer precache can exclude them too.
          const op = id.match(/src[/\\]pages[/\\](Dashboard|KDS|OwnerAuth)\.tsx$/);
          if (op) return `assets/route-operator-${op[1]}-[hash].js`;
          return "assets/[name]-[hash].js";
        },
        manualChunks: {
          // Core React
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          // UI component library + the clsx/tailwind-merge pair behind cn().
          // clsx must NOT land in vendor-charts (recharts bundles it too):
          // the app shell statically imports clsx via cn(), which dragged
          // the 113KB-gz charts chunk into every cold landing visit's
          // modulepreload (found via live prod measurement 2026-09-10).
          // vendor-ui is preloaded by the entry anyway, so this costs no
          // extra request.
          'vendor-ui': [
            '@radix-ui/react-dialog', '@radix-ui/react-tabs',
            '@radix-ui/react-popover', '@radix-ui/react-alert-dialog',
            'clsx', 'tailwind-merge',
          ],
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
