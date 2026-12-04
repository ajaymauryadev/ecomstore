import { runInNewContext } from 'node:vm';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { offlineShellPlugin } from '../../offlineShellPlugin';

const shell = (name, code) => {
  let source;
  offlineShellPlugin().generateBundle.call({ emitFile: (asset) => { source = asset.source; } }, {}, {
    [name]: { code, isEntry: true }, 'index.html': { source: '<html></html>' },
  });
  return source;
};

test('precache excludes CSS-only JavaScript chunks removed from the build output', () => {
  let source;
  offlineShellPlugin().generateBundle.call({ emitFile: asset => { source = asset.source; } }, {}, {
    'assets/app-aaaaaaaa.js': { code: 'app', isEntry: true, viteMetadata: { importedCss: new Set(['assets/marketing-cccccccc.css']) } },
    'assets/marketing-bbbbbbbb.js': { code: '' },
    'assets/marketing-cccccccc.css': { source: 'body{}' },
    'index.html': { source: '<html></html>' },
  });
  expect(source).toContain('/assets/app-aaaaaaaa.js');
  expect(source).toContain('/assets/marketing-cccccccc.css');
  expect(source).not.toContain('/assets/marketing-bbbbbbbb.js');
});

test('public install defers workspace chunks while keeping public dependencies', () => {
  let source;
  offlineShellPlugin().generateBundle.call({ emitFile: asset => { source = asset.source; } }, {}, {
    'assets/main-aaaaaaaa.js': { code: 'main', isEntry: true, imports: ['assets/shared-bbbbbbbb.js'] },
    'assets/shared-bbbbbbbb.js': { code: 'shared' },
    'assets/customer-cccccccc.js': { code: 'customer', facadeModuleId: '/repo/src/pages/customer/StoreFront.jsx', imports: ['assets/shared-bbbbbbbb.js'] },
    'assets/POSPage-dddddddd.js': { code: 'pos', facadeModuleId: '/repo/src/pages/store-owner/POSPage.jsx', imports: ['assets/shared-bbbbbbbb.js'] },
  });
  expect(source).toContain('const PRECACHE = [');
  const precache = JSON.parse(source.split('const PRECACHE = ')[1].split(';')[0]);
  const workspace = JSON.parse(source.split('const WORKSPACE_ASSETS = ')[1].split(';')[0]);
  expect(precache).toContain('/assets/customer-cccccccc.js');
  expect(precache).toContain('/assets/shared-bbbbbbbb.js');
  expect(precache).not.toContain('/assets/POSPage-dddddddd.js');
  expect(workspace).toContain('/assets/POSPage-dddddddd.js');
  expect(workspace).not.toContain('/assets/shared-bbbbbbbb.js');
});

test('workspace preparation fills the current versioned shell without replacing public assets', async () => {
  const stored = new Map(); const fetches = [];
  const instance = runtime(stored, fetches);
  let source;
  offlineShellPlugin().generateBundle.call({ emitFile: asset => { source = asset.source; } }, {}, {
    'assets/main-aaaaaaaa.js': { code: 'main', isEntry: true },
    'assets/POSPage-bbbbbbbb.js': { code: 'pos', facadeModuleId: '/repo/src/pages/store-owner/pos/POSPage.jsx' },
  });
  runInNewContext(source, { ...instance, URL });
  await fire(instance.listeners.install);
  const cache = [...stored.values()][0];
  expect(cache.has('/assets/main-aaaaaaaa.js')).toBe(true);
  expect(cache.has('/assets/POSPage-bbbbbbbb.js')).toBe(false);
  let ready;
  await new Promise((resolve, reject) => instance.listeners.message({
    data: { type: 'CACHE_WORKSPACE_ASSETS' },
    ports: [{ postMessage: (result) => { ready = result.ready; } }],
    waitUntil: (work) => work.then(resolve, reject),
  }));
  expect(ready).toBe(true);
  expect(cache.has('/assets/POSPage-bbbbbbbb.js')).toBe(true);
  expect(fetches.filter((path) => path === '/assets/main-aaaaaaaa.js')).toHaveLength(1);
});

test('public-only shell changes update the worker version; unchanged builds stay stable', () => {
  const publicDir = mkdtempSync(join(tmpdir(), 'phase8-public-'));
  const files = ['startup.css', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png'];
  try {
    for (const file of files) writeFileSync(join(publicDir, file), 'original ' + file);
    const build = () => {
      let worker;
      const plugin = offlineShellPlugin();
      plugin.configResolved?.({ publicDir });
      plugin.generateBundle.call({ emitFile: asset => { worker = asset.source; } }, {}, {
        'assets/app-aaaaaaaa.js': { code: 'unchanged app', isEntry: true }, 'index.html': { source: '<html>same entry</html>' },
      });
      return worker;
    };
    const original = build();
    expect(build()).toBe(original);
    for (const file of files) {
      writeFileSync(join(publicDir, file), 'updated ' + file);
      expect(build(), file).not.toBe(original);
      writeFileSync(join(publicDir, file), 'original ' + file);
      expect(build()).toBe(original);
    }
  } finally { rmSync(publicDir, { recursive: true, force: true }); }
});

test.each(['html', 'status', 'opaque'])('invalid %s cached chunk is fetched again before copying into a new shell', async fault => {
  const path = '/assets/app-aaaaaaaa.js';
  const invalid = { ok: fault !== 'status', type: fault === 'opaque' ? 'opaque' : 'basic',
    headers: { get: () => fault === 'html' ? 'text/html' : 'application/javascript' } };
  const stored = new Map([['kirana-shell-old', new Map([[path, invalid]])]]);
  const fetches = []; const instance = runtime(stored, fetches);
  runInNewContext(shell('assets/app-aaaaaaaa.js', 'v2'), { ...instance, URL });
  await fire(instance.listeners.install);
  expect(fetches).toContain(path);
  const next = [...stored.entries()].find(([name]) => name !== 'kirana-shell-old')[1];
  expect(next.get(path).ok).toBe(true);
  expect(next.get(path).type).toBe('basic');
  expect(next.get(path).headers.get('content-type')).toBe('application/javascript');
});

function runtime(cacheStorage, fetches, unavailable = new Set()) {
  const listeners = {};
  const open = async (name) => {
    if (!cacheStorage.has(name)) cacheStorage.set(name, new Map());
    const entries = cacheStorage.get(name);
    return {
      addAll: async (paths) => {
        for (const path of paths) {
          fetches.push(path);
          if (unavailable.has(path)) throw new Error('asset unavailable or quota exceeded');
          entries.set(path, `response for ${path}`);
        }
      },
      add: async (path) => {
        fetches.push(path);
        if (unavailable.has(path)) throw new Error('asset unavailable or quota exceeded');
        entries.set(path, `response for ${path}`);
      },
      put: async (path, response) => entries.set(path, response),
      match: async (path) => entries.get(path),
      keys: async () => [...entries.keys()],
      delete: async (path) => entries.delete(path),
    };
  };
  const caches = {
    open, keys: async () => [...cacheStorage.keys()],
    delete: async (name) => cacheStorage.delete(name),
    match: async (path) => {
      for (const entries of cacheStorage.values()) if (entries.has(path)) return entries.get(path);
      return undefined;
    },
  };
  const self = { location: { origin: 'https://example.test' },
    clients: { claim: async () => {} }, addEventListener: (name, callback) => { listeners[name] = callback; } };
  const fetch = async (path, options) => {
    fetches.push(path);
    if (unavailable.has(path)) throw new Error('asset unavailable or quota exceeded');
    return { ok: true, type: 'basic', headers: { get: () => path.endsWith('.css') ? 'text/css' : 'application/javascript' }, options };
  };
  return { listeners, caches, self, fetch };
}

async function fire(callback) {
  let pending;
  callback({ waitUntil: (value) => { pending = value; } });
  return pending;
}

test('new shell reuses immutable chunks while retaining every offline route asset', async () => {
  const stored = new Map(); const fetches = [];
  const first = runtime(stored, fetches);
  runInNewContext(shell('assets/app-aaaaaaaa.js', 'v1'), { self: first.self, caches: first.caches, fetch: first.fetch, URL });
  await fire(first.listeners.install);
  const firstName = [...stored.keys()][0];
  expect(stored.get(firstName).has('/index.html')).toBe(true);
  expect(stored.get(firstName).has('/')).toBe(false); // root navigation uses /index.html
  expect(stored.get(firstName).has('/assets/app-aaaaaaaa.js')).toBe(true);

  const second = runtime(stored, fetches);
  runInNewContext(shell('assets/app-bbbbbbbb.js', 'v2'), { self: second.self, caches: second.caches, fetch: second.fetch, URL });
  await fire(second.listeners.install);
  expect(stored.size).toBe(2); // old clients retain their original controller/cache
  expect(fetches.filter((path) => path === '/assets/app-aaaaaaaa.js')).toHaveLength(1);
  expect(fetches.filter((path) => path === '/index.html')).toHaveLength(2);
  expect(fetches.filter((path) => path === '/assets/app-bbbbbbbb.js')).toHaveLength(1);
  await fire(second.listeners.activate);
  expect(stored.size).toBe(2);
  expect(stored.has(firstName)).toBe(true); // rollback cache stays readable
  const third = runtime(stored, fetches);
  runInNewContext(shell('assets/app-cccccccc.js', 'v3'), { ...third, URL });
  await fire(third.listeners.install);
  await fire(third.listeners.activate);
  expect(stored.size).toBe(2); // bounded current + predecessor
  expect(stored.has(firstName)).toBe(false);
});

test('failed update removes partial new cache and leaves old shell intact', async () => {
  const stored = new Map(); const fetches = [];
  const first = runtime(stored, fetches);
  runInNewContext(shell('assets/app-aaaaaaaa.js', 'v1'), { self: first.self, caches: first.caches, fetch: first.fetch, URL });
  await fire(first.listeners.install);
  const firstName = [...stored.keys()][0];
  const second = runtime(stored, fetches, new Set(['/assets/app-bbbbbbbb.js']));
  runInNewContext(shell('assets/app-bbbbbbbb.js', 'v2'), { self: second.self, caches: second.caches, fetch: second.fetch, URL });
  await expect(fire(second.listeners.install)).rejects.toThrow('asset unavailable');
  expect([...stored.keys()]).toEqual([firstName]);
});

test('worker leaves private proofs, authenticated requests and signed images outside caches', () => {
  const instance = runtime(new Map(), []);
  runInNewContext(shell('assets/app-aaaaaaaa.js', 'v1'),
    { self: instance.self, caches: instance.caches, URL });
  const rejected = [
    { url: 'https://example.test/uploads/proofs/private.jpg', destination: 'image', authorized: false },
    { url: 'https://example.test/uploads/public/photo.jpg', destination: 'image', authorized: true },
    { url: 'https://ik.imagekit.io/shop/public/photo.jpg?token=secret', destination: 'image', authorized: false },
    { url: 'https://ik.imagekit.io/shop/public/photo.jpg?ik-s=secret&ik-t=123', destination: 'image', authorized: false },
    { url: 'https://ik.imagekit.io/shop/public/photo.jpg?ik%2Ds=secret', destination: 'image', authorized: false },
    { url: 'https://example.test/uploads/public/photo.jpg?signature=secret', destination: 'image', authorized: false },
    { url: 'https://example.test/api/v1/products', destination: '', authorized: false },
  ];
  for (const row of rejected) {
    let intercepted = false;
    instance.listeners.fetch({ request: { url: row.url, destination: row.destination, method: 'GET',
      mode: 'cors', headers: { has: (name) => name === 'authorization' && row.authorized } },
    respondWith: () => { intercepted = true; } });
    expect(intercepted, row.url).toBe(false);
  }
});

test('first install reuses immutable HTTP responses but reloads the mutable shell', async () => {
  const stored = new Map(); const instance = runtime(stored, []);
  runInNewContext(shell('assets/app-aaaaaaaa.js', 'v1'), { ...instance, URL });
  await fire(instance.listeners.install);
  const cache = [...stored.values()][0];
  expect(cache.get('/assets/app-aaaaaaaa.js').options.cache).toBe('force-cache');
  expect(cache.get('/index.html').options.cache).toBe('reload');
});

test.each(['html', 'status', 'quota'])('failed %s install leaves the previous shell readable', async (fault) => {
  const stored = new Map([['kirana-shell-old', new Map([['/index.html', 'old shell']])]]);
  const instance = runtime(stored, []);
  const fetch = async (path, options) => {
    const response = await instance.fetch(path, options);
    if (path.endsWith('.js')) {
      if (fault === 'quota') throw new Error('quota exceeded');
      if (fault === 'status') response.ok = false;
      if (fault === 'html') response.headers.get = () => 'text/html';
    }
    return response;
  };
  runInNewContext(shell('assets/app-aaaaaaaa.js', 'v2'), { ...instance, fetch, URL });
  await expect(fire(instance.listeners.install)).rejects.toThrow();
  expect([...stored.keys()]).toEqual(['kirana-shell-old']);
  expect(stored.get('kirana-shell-old').get('/index.html')).toBe('old shell');
});

test.each(['private, max-age=60', 'no-store', 'public, max-age=60'])('public image cache honors %s', async (control) => {
  const stored = new Map(); const instance = runtime(stored, []);
  const response = { ok: true, type: 'basic', headers: { get: () => control }, clone() { return this; } };
  runInNewContext(shell('assets/app-aaaaaaaa.js', 'v1'), {
    ...instance, URL, Request: class {}, fetch: async () => response,
  });
  let pending;
  instance.listeners.fetch({ request: { url: 'https://example.test/uploads/public/product.jpg',
    method: 'GET', destination: 'image', mode: 'cors', headers: { has: () => false } },
  respondWith: (value) => { pending = value; } });
  expect(await pending).toBe(response);
  expect(stored.get('kirana-public-images-v1').size).toBe(control.startsWith('public') ? 1 : 0);
});

test('legacy no-store image cache entries are discarded before a public response is fetched', async () => {
  const request = { url: 'https://example.test/uploads/public/product.jpg', method: 'GET',
    destination: 'image', mode: 'cors', headers: { has: () => false } };
  const entries = new Map([[request, { headers: { get: () => 'no-store' } }]]);
  const instance = runtime(new Map([['kirana-public-images-v1', entries]]), []);
  const response = { ok: true, type: 'basic', headers: { get: () => 'public' }, clone() { return this; } };
  runInNewContext(shell('assets/app-aaaaaaaa.js', 'v1'), { ...instance, URL,
    Request: class {}, fetch: async () => response });
  let pending;
  instance.listeners.fetch({ request, respondWith: (value) => { pending = value; } });
  expect(await pending).toBe(response);
  expect(entries.get(request)).toBe(response);
});
