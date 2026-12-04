import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterEach, expect, test, vi } from 'vitest';
import { installMongoCommandTiming, performanceDiagnostics, routeTemplate } from '../src/middleware/performanceDiagnostics.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { logger } from '../src/config/logger.js';

const previous = { enabled: process.env.PERF_DIAGNOSTICS, sampleRate: process.env.PERF_DIAGNOSTICS_SAMPLE_RATE };
afterEach(() => {
  if (previous.enabled === undefined) delete process.env.PERF_DIAGNOSTICS;
  else process.env.PERF_DIAGNOSTICS = previous.enabled;
  if (previous.sampleRate === undefined) delete process.env.PERF_DIAGNOSTICS_SAMPLE_RATE;
  else process.env.PERF_DIAGNOSTICS_SAMPLE_RATE = previous.sampleRate;
  vi.restoreAllMocks();
});

test('uses fixed route templates without query values or tenant identifiers', () => {
  expect(routeTemplate('/v1/storefront/private-store/products')).toBe('/api/v1/storefront/:slug/products');
  expect(routeTemplate('/v1/storefront/private-store/orders')).toBe('/api/v1/storefront/:slug/orders');
  expect(routeTemplate('/v1/products')).toBe('/api/v1/products');
  expect(routeTemplate('/v1/pos/order')).toBe('/api/v1/pos/order');
  expect(routeTemplate('/v1/reports/profit-loss')).toBe('/api/v1/reports/*');
  expect(routeTemplate('/v1/unknown/private-store')).toBe('/api/v1/other');
});

test('opt-in timing keeps status and body intact and logs no request data', async () => {
  const client = new EventEmitter();
  const app = express();
  app.use('/api', (req, res, next) => { req.id = randomUUID(); res.set('X-Request-ID', req.id); next(); });
  app.use('/api', performanceDiagnostics);
  app.get('/api/v1/storefront/private-store/products', (_req, res) => {
    client.emit('commandStarted', { connectionId: 'local', requestId: 1 });
    client.emit('commandSucceeded', { connectionId: 'local', requestId: 1, duration: 3.25 });
    res.status(200).json({ ok: true });
  });
  const path = '/api/v1/storefront/private-store/products?customerName=SensitiveValue';
  delete process.env.PERF_DIAGNOSTICS;
  const plain = await request(app).get(path);
  expect(plain.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  process.env.PERF_DIAGNOSTICS = '1';
  process.env.PERF_DIAGNOSTICS_SAMPLE_RATE = '1';
  installMongoCommandTiming(client);
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const measured = await request(app).get(path);
  expect(measured.status).toBe(plain.status);
  expect(measured.body).toEqual(plain.body);
  expect(measured.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  const line = info.mock.calls.map(([message]) => message).find((message) => message.includes('perf_request'));
  const logged = JSON.parse(line);
  expect(logged).toMatchObject({ method: 'GET', route: '/api/v1/storefront/:slug/products',
    status: 200, dbCommands: 1, dbDurationMs: 3.25, dbFailures: 0 });
  expect(logged.responseBytes).toBe(Buffer.byteLength(JSON.stringify(plain.body)));
  expect(line).not.toContain('private-store');
  expect(line).not.toContain('SensitiveValue');
});

test('production error event correlates a 5xx without logging URL values', async () => {
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const app = express();
    app.use('/api', (req, res, next) => {
      req.id = randomUUID();
      res.set('X-Request-ID', req.id);
      next();
    });
    app.get('/api/v1/storefront/private-store/orders', () => { throw new Error('SensitiveValue'); });
    app.use(errorHandler);
    const result = await request(app).get('/api/v1/storefront/private-store/orders?token=SensitiveValue');
    expect(result.status).toBe(500);
    expect(result.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(log).toHaveBeenCalledWith('request_failed', expect.objectContaining({
      event: 'request_error', requestId: result.headers['x-request-id'],
      method: 'GET', route: '/api/v1/storefront/:slug/orders', statusCode: 500,
      errorName: 'Error',
    }));
    expect(JSON.stringify(log.mock.calls)).not.toContain('SensitiveValue');
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-store');
    expect(result.body).toEqual({ status: 'error', message: 'Internal server error' });
  } finally {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
});
