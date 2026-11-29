import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { writeFile } from 'node:fs/promises';

// A separate trace run: service workers blocked, unthrottled loopback, same
// built login route and five fresh Chromium contexts per build. Trace overhead
// is present in both arms; these are not the install benchmark's CPU samples.
const result = {};
const browser = await chromium.launch();
try {
  for (const [label, outDir] of [['before', '.cache/phase8-v2-before'], ['after', 'dist']]) {
    const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const samples = [];
    try {
      for (let sample = 0; sample < 5; sample++) {
        const context = await browser.newContext({ viewport: { width: 1365, height: 768 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ contentType: 'text/css', body: '' }));
        const cdp = await context.newCDPSession(page);
        const events = [];
        cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value));
        try {
          await cdp.send('Tracing.start', { categories: 'v8,devtools.timeline,disabled-by-default-v8.compile', transferMode: 'ReportEvents' });
          await page.goto(origin + '/login');
          await page.getByRole('button', { name: /sign in/i }).waitFor();
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          const complete = new Promise((done) => cdp.once('Tracing.tracingComplete', done));
          await cdp.send('Tracing.end'); await complete;
          const selected = events.filter((e) => e.ph === 'X' && e.dur && /compile|parse|evaluate/i.test(e.name));
          const unionMs = (rows) => {
            const threads = new Map();
            for (const row of rows) {
              const key = `${row.pid}:${row.tid}`;
              if (!threads.has(key)) threads.set(key, []);
              threads.get(key).push([row.ts, row.ts + row.dur]);
            }
            let total = 0;
            for (const spans of threads.values()) {
              spans.sort((a, b) => a[0] - b[0]);
              let end = -Infinity;
              for (const [start, finish] of spans) { total += Math.max(0, finish - Math.max(start, end)); end = Math.max(end, finish); }
            }
            return total / 1000;
          };
          samples.push({ sample, parseCompileMs: unionMs(selected.filter((e) => /^(?:v8[.:]|BackgroundCompileTask)/i.test(e.name) && /compile|parse/i.test(e.name) && !/waiting/i.test(e.name))), evaluateScriptMs: unionMs(selected.filter((e) => /evaluateScript|evaluateModule/i.test(e.name))), events: selected.map(({ name, cat, pid, tid, ts, dur, args }) => ({ name, cat, pid, tid, ts, dur, url: args?.data?.url })) });
        } finally { await context.close(); }
      }
      const summary = Object.fromEntries(['parseCompileMs', 'evaluateScriptMs'].map((key) => {
        const values = samples.map((row) => row[key]).sort((a, b) => a - b);
        return [key, { p50: values[2], p95: values[4] }];
      }));
      result[label] = { summary, samples };
    } finally { await new Promise((done) => server.httpServer.close(done)); }
  }
} finally { await browser.close(); }
await writeFile('../docs/performance/phase8/v2-cpu-trace.json', JSON.stringify({ conditions: '5 fresh Chromium contexts per arm; 1365x768; production Vite preview; unthrottled loopback; SW blocked; empty external font CSS; tracing on both arms; union of V8 compile/parse spans per thread, summed over threads; excludes HTML/CSS and named waiting spans; elapsed trace spans are not process CPU counters; zero evaluation spans mean unavailable in this trace, not zero execution', ...result }, null, 2));
console.log(JSON.stringify(Object.fromEntries(Object.entries(result).map(([key, value]) => [key, value.summary]))));
