import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseRetailCommand } from '../src/services/retailCommand.parser.js';

const corpus = JSON.parse(await readFile(fileURLToPath(new URL('../../docs/intelligent-retail/IR-06-corpus.json', import.meta.url))));
const samples = corpus.map(({ id, text, intent, target, items }) => {
  const start = performance.now();
  const plan = parseRetailCommand(text);
  const latencyMs = performance.now() - start;
  const exact = plan.intent === intent && (target === undefined || plan.target === target) &&
    (items === undefined || plan.items?.length === items);
  return { id, expected: { intent, target, items }, actual: { intent: plan.intent, target: plan.target,
    items: plan.items?.length }, exact, latencyMs };
});
const sorted = samples.map((item) => item.latencyMs).sort((a, b) => a - b);
const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1];
console.log(JSON.stringify({ engine: 'IR-05 local parser only', n: samples.length,
  exact: samples.filter((item) => item.exact).length, falseActions: samples.filter((item) =>
    !item.exact && ['add', 'hold', 'resume', 'quote'].includes(item.actual.intent)).length,
  latencyMs: { samples: samples.map((item) => item.latencyMs), p50: percentile(.5), p95: percentile(.95) },
  samples }, null, 2));
