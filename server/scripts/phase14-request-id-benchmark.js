import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import express from 'express';

const makeServer = (withRequestId) => {
  const app = express();
  if (withRequestId) app.use('/api', (req, res, next) => {
    req.id = randomUUID();
    res.set('X-Request-ID', req.id);
    next();
  });
  app.get('/api/v1/probe', (_req, res) => res.json({ status: 'ok' }));
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
};

const sample = async (server) => {
  const address = server.address();
  const start = process.hrtime.bigint();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/probe`);
  if (response.status !== 200 || (await response.json()).status !== 'ok') throw new Error('Probe response changed.');
  return Number(process.hrtime.bigint() - start) / 1e6;
};

const before = await makeServer(false);
const after = await makeServer(true);
try {
  for (let i = 0; i < 20; i += 1) {
    await sample(before);
    await sample(after);
  }
  const raw = { before: [], after: [] };
  for (let i = 0; i < 200; i += 1) {
    for (const arm of (i % 2 ? ['after', 'before'] : ['before', 'after'])) {
      raw[arm].push(await sample(arm === 'before' ? before : after));
    }
  }
  const summarize = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return { n: values.length, p50Ms: sorted[Math.ceil(values.length * 0.5) - 1],
      p95Ms: sorted[Math.ceil(values.length * 0.95) - 1] };
  };
  const output = { fixture: 'loopback Express GET /api/v1/probe; 20 warmups/arm; alternating 200 requests/arm; Node fetch; no DB/auth/hosted ingress',
    before: summarize(raw.before), after: summarize(raw.after), raw };
  const destination = process.argv[2];
  if (destination) await writeFile(destination, JSON.stringify(output, null, 2));
  console.log(JSON.stringify({ before: output.before, after: output.after }));
} finally {
  await Promise.all([before, after].map((server) => new Promise((resolve) => server.close(resolve))));
}
