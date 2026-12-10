import { defineConfig, type Plugin } from 'vite';

/**
 * Offline selling (Advanced POS): a service worker that keeps the app's own files (HTML, scripts, styles,
 * fonts) on the device, so the till opens without a connection. API responses are never cached. Built with
 * the list of this build's files; a new build replaces the old cache. The camera's barcode reader (.wasm, about
 * 400 KB) is kept only once a device has used it, not fetched by every device up front.
 */
function serviceWorker(): Plugin {
  return {
    name: 'bms-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && !f.endsWith('.wasm') && f !== 'index.html').map((f) => `/${f}`);
      const version = Date.now().toString(36);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `// Generated at build time (vite.config.ts).
const CACHE = 'bms-app-${version}';
const FILES = ${JSON.stringify(files)};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', ...FILES])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('bms-app-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;
  // Pages: the network first (always the latest app), the saved app when offline.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.open(CACHE).then((c) => c.match('/'))));
    return;
  }
  // Build files never change (their names carry a hash): the saved copy first. Kept on first use: .wasm.
  e.respondWith(caches.open(CACHE).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok && url.pathname.endsWith('.wasm')) c.put(req, res.clone());
    return res;
  }))));
});
`,
      });
    },
  };
}
import vue from '@vitejs/plugin-vue';
import { sentryVitePlugin } from '@sentry/vite-plugin';

/**
 * Source maps (Phase 8, F-18): always generated as 'hidden' (no sourceMappingURL in the bundle). When
 * SENTRY_AUTH_TOKEN is present (staging/production CI), they are uploaded to Sentry for the release and
 * deleted from dist, so they are never served publicly.
 */
const uploadSourceMaps = !!process.env.SENTRY_AUTH_TOKEN;

export default defineConfig({
  plugins: [
    vue(),
    serviceWorker(),
    ...(uploadSourceMaps
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT_WEB ?? process.env.SENTRY_PROJECT,
            authToken: process.env.SENTRY_AUTH_TOKEN,
            release: { name: process.env.VITE_SENTRY_RELEASE },
            sourcemaps: { filesToDeleteAfterUpload: ['./dist/**/*.map'] },
            telemetry: false,
          }),
        ]
      : []),
  ],
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
  server: {
    port: 5180,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false } },
  },
  build: { target: 'es2022', sourcemap: 'hidden', chunkSizeWarningLimit: 900 },
  test: { environment: 'happy-dom', include: ['src/**/*.test.ts'] },
});
