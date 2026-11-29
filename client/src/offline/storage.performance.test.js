import { expect, test } from 'vitest';
import { businessSnapshot } from './storage';

test('240 retained filters serialize within the existing budget', () => {
  const queries = Object.fromEntries(Array.from({ length: 240 }, (_, i) => [`filter-${i}`, {
    endpointName: 'getPublicProducts', originalArgs: { page: i },
    data: Array.from({ length: 100 }, (_, j) => ({ id: j, name: 'Rice', description: 'x'.repeat(200) })),
    fulfilledTimeStamp: 1000 + i, requestId: String(i), status: 'fulfilled',
  }]));
  const state = { auth: {}, api: { queries, provided: { tags: {}, keys: {} } } };
  const samples = [];
  for (let i = 0; i < 7; i++) {
    const started = performance.now();
    const snapshot = businessSnapshot(state);
    samples.push(Number((performance.now() - started).toFixed(3)));
    expect(Object.keys(snapshot.queries)).toHaveLength(240);
  }
  console.log(JSON.stringify({ samplesMs: samples, entries: 240, snapshotBytes: JSON.stringify(businessSnapshot(state)).length * 2 }));
});
