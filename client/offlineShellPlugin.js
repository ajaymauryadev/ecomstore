import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const publicShellFiles = ['startup.css', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png'];

export function offlineShellPlugin() {
  let publicDir;
  return {
    name: 'saved-data-offline-shell',
    enforce: 'post',
    apply: 'build',
    configResolved(config) { publicDir = config.publicDir; },
    generateBundle(_, bundle) {
      const runtime = (name) => !name.endsWith('.map') && !name.startsWith('.vite/') &&
        !(name.endsWith('.js') && bundle[name]?.code === '');
      const allAssets = Object.keys(bundle).filter(runtime);
      const publicChunks = new Set();
      const includeChunk = (name) => {
        if (publicChunks.has(name) || !bundle[name]) return;
        publicChunks.add(name);
        for (const dependency of bundle[name].imports ?? []) includeChunk(dependency);
        for (const asset of bundle[name].viteMetadata?.importedCss ?? []) publicChunks.add(asset);
        for (const asset of bundle[name].viteMetadata?.importedAssets ?? []) publicChunks.add(asset);
      };
      for (const [name, item] of Object.entries(bundle)) {
        const source = item.facadeModuleId?.replaceAll('\\', '/') ?? '';
        if (item.isEntry || /\/src\/(?:pages\/(?:customer|auth)\/|components\/layout\/CustomerLayout\.|pages\/NotFound\.)/.test(source)) includeChunk(name);
      }
      const assets = ['/index.html', ...publicShellFiles.map(name => '/' + name),
        ...allAssets.filter((name) => publicChunks.has(name)).map((name) => `/${name}`)];
      const workspaceAssets = allAssets.filter((name) => !publicChunks.has(name)).map((name) => `/${name}`);
      const hash = createHash('sha256').update('shell-policy-v6\n');
      const include = (name, source) => {
        const bytes = Buffer.from(source);
        hash.update(name).update('\0').update(String(bytes.length)).update('\0').update(bytes);
      };
      for (const name of Object.keys(bundle).sort()) include(name, bundle[name].code || bundle[name].source || '');
      // Vite copies public files without including them in the Rollup bundle.
      // They must participate in versioning or a CSS/icon-only release leaves
      // offline clients using the previous shell indefinitely.
      if (publicDir) for (const name of publicShellFiles) include(name, readFileSync(resolve(publicDir, name)));
      const version = hash.digest('hex').slice(0, 16);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `
const SHELL = 'kirana-shell-${version}';
const IMAGES = 'kirana-public-images-v1';
const PRECACHE = ${JSON.stringify([...new Set(assets)])};
const WORKSPACE_ASSETS = ${JSON.stringify(workspaceAssets)};
const validAsset = (path, response) => {
  const type = response.headers.get('content-type') || '';
  return response.ok && response.type !== 'opaque' &&
    (!path.endsWith('.js') || /javascript/.test(type)) &&
    (!path.endsWith('.css') || type.includes('text/css'));
};
self.addEventListener('install', (event) => {
  // No skipWaiting: a new build never replaces chunks underneath an open bill.
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // Fingerprinted assets are immutable. Copy unchanged chunks from an older
    // complete shell, while always fetching the mutable entry document.
    const results = await Promise.allSettled(PRECACHE.map(async (path) => {
      const immutable = path.startsWith('/assets/') && /-[A-Za-z0-9_-]{8,}[.][A-Za-z0-9]+$/.test(path);
      const saved = immutable ? await caches.match(path) : null;
      if (saved && validAsset(path, saved)) await cache.put(path, saved);
      else {
        // Reuse the browser's immutable HTTP response if the foreground route
        // already downloaded it. Mutable documents must always revalidate.
        const response = await fetch(path, { cache: immutable ? 'force-cache' : 'reload' });
        if (!validAsset(path, response)) {
          throw new Error('Invalid offline asset: ' + path);
        }
        await cache.put(path, response);
      }
    }));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) {
      await caches.delete(SHELL);
      throw failure.reason;
    }
  })());
});
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  // Keep one complete predecessor for rollback. Activation still waits for old
  // tabs to close; older generations are removed to bound shell storage.
  const previous = (await caches.keys()).filter((name) => name.startsWith('kirana-shell-') && name !== SHELL);
  for (const name of previous.slice(0, -1)) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'CACHE_WORKSPACE_ASSETS') return;
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    const results = await Promise.allSettled(WORKSPACE_ASSETS.map(async (path) => {
      if (await cache.match(path)) return;
      const response = await fetch(path, { cache: 'force-cache' });
      if (!validAsset(path, response)) throw new Error('Invalid offline asset: ' + path);
      await cache.put(path, response);
    }));
    event.ports?.[0]?.postMessage({ ready: results.every((result) => result.status === 'fulfilled') });
  })());
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  const signed = [...url.searchParams.keys()].some((key) => /token|signature|authorization|ik-s|ik-t|x-amz-|policy|expires/i.test(key));
  const remotePublicImage = request.destination === 'image' && url.hostname === 'ik.imagekit.io' && url.pathname.includes('/public/') && !signed;
  if (request.method !== 'GET' || (url.origin !== self.location.origin && !remotePublicImage) || request.headers.has('authorization') ||
      url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io')) return;
  if (request.mode === 'navigate' && new RegExp('^/(?:s|store|owner|staff|super-admin)(?:/|$)|^/(?:login|register)?$').test(url.pathname)) {
    // All app routes share the versioned shell, including supplier-payments.
    // Opening a saved view must never wait on a stalled navigation request.
    event.respondWith(caches.open(SHELL).then(async (cache) => (await cache.match('/index.html')) || fetch(request)));
    return;
  }
  if (PRECACHE.includes(url.pathname) || WORKSPACE_ASSETS.includes(url.pathname)) {
    event.respondWith(caches.open(SHELL).then(async (cache) => (await cache.match(request)) || fetch(request)));
    return;
  }
  // Public build chunks may be named SupplierPaymentsPage or BackupPage.
  // Exclude private uploads only after checking the explicit shell allowlist.
  if (signed || /payment|proof|backup/i.test(url.pathname)) return;
  // Cache only public product uploads actually viewed, never authenticated responses.
  if (request.destination === 'image' && (url.pathname.startsWith('/uploads/public/') || remotePublicImage)) {
    event.respondWith((async () => {
      const cache = await caches.open(IMAGES);
      const saved = await cache.match(request);
      if (saved && !/private|no-store/i.test(saved.headers.get('cache-control') || '')) return saved;
      if (saved) { try { await cache.delete(request); } catch { /* Never serve a private cached response. */ } }
      let response;
      try { response = await fetch(new Request(request, { credentials: 'omit', mode: 'cors' })); }
      catch { return fetch(new Request(request, { credentials: 'omit' })); }
      if (response.ok && response.type !== 'opaque' && !/private|no-store/i.test(response.headers.get('cache-control') || '')) {
        try {
          await cache.put(request, response.clone());
          const keys = await cache.keys();
          for (const old of keys.slice(0, Math.max(0, keys.length - 160))) await cache.delete(old);
        } catch { /* A full image cache must never break a successfully downloaded image. */ }
      }
      return response;
    })());
  }
});
` });
    },
  };
}
