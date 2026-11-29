import { configureStore } from '@reduxjs/toolkit';
import { afterEach, expect, test, vi } from 'vitest';
import { baseApi } from '../api/baseApi';
import { scheduleBackgroundTasks } from './backgroundTasks';
import { prefetchQuery } from './queryWarmup';

let cancel, store;
afterEach(() => { cancel?.(); store?.dispatch(baseApi.util.resetApiState()); vi.useRealTimers(); vi.unstubAllGlobals(); });
test('records speculative request volume on a constrained connection', async () => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  const connection = { effectiveType: '3g' };
  Object.defineProperty(navigator, 'connection', { configurable: true, value: connection });
  const calls = [];
  const api = baseApi.injectEndpoints({ endpoints: (builder) => ({
    networkProbe: builder.query({ queryFn: (args) => { calls.push(args); return { data: { rows: 'x'.repeat(4096) } }; } }),
  }) });
  store = configureStore({ reducer: { api: api.reducer }, middleware: (m) => m().concat(api.middleware) });
  cancel = scheduleBackgroundTasks([1, 2, 3].map((page) => () => prefetchQuery(store, 'networkProbe', { page })));
  await vi.advanceTimersByTimeAsync(2000);
  console.log(JSON.stringify({ requests: calls.length, payloadBytes: calls.length * 4107 }));
  expect(calls).toHaveLength(0);
  // Foreground reads continue immediately, including pagination. Identical
  // subscribers share the RTK cache key rather than sending a second read.
  await Promise.all([1, 1].map((page) => store.dispatch(api.endpoints.networkProbe.initiate({ page }))));
  expect(calls).toEqual([{ page: 1 }]);
});
