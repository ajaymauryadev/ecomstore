import { performance } from 'node:perf_hooks';
import { parseRetailCommand } from '../src/services/retailCommand.parser.js';
import { interpretRetail } from '../src/services/retailUnderstanding.js';

const utterance = '5 ka jeera';
const implementations = { before: parseRetailCommand, after: interpretRetail };
for (const fn of Object.values(implementations)) for (let i = 0; i < 5000; i += 1) fn(utterance);
const raw = { before: [], after: [] };
for (let sample = 0; sample < 30; sample += 1) {
  const order = sample % 2 ? ['after', 'before'] : ['before', 'after'];
  for (const name of order) {
    const start = performance.now();
    for (let i = 0; i < 1000; i += 1) implementations[name](utterance);
    raw[name].push(Number(((performance.now() - start) / 1000).toFixed(5)));
  }
}
const quantile = (numbers, q) => {
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * q) - 1];
};
const before = parseRetailCommand(utterance);
const after = interpretRetail(utterance);
if (before.items?.[0]?.amountMinor !== 500 || after.action?.items?.[0]?.amountMinor !== 500)
  throw new Error('Benchmark correctness check failed');
console.log(JSON.stringify({ fixture: utterance, runtime: process.version, warmupCalls: 5000,
  samplesPerImplementation: 30, callsPerSample: 1000, unit: 'milliseconds per call',
  raw, p50: Object.fromEntries(Object.entries(raw).map(([name, values]) => [name, quantile(values, .5)])),
  p95: Object.fromEntries(Object.entries(raw).map(([name, values]) => [name, quantile(values, .95)])),
  correctness: { beforeAmountMinor: before.items[0].amountMinor, afterAmountMinor: after.action.items[0].amountMinor },
  note: 'Both run in one process without IO; target bill semantics differ and no speed improvement is claimed.' }, null, 2));
