import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Node 25+ exposes experimental global localStorage. Without a storage file it
// shadows jsdom's implementation and makes the logout durability test fail for
// a Node-only reason. Keep Vitest on browser-like jsdom storage across CI nodes.
const major = Number(process.versions.node.split('.')[0]);
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const nodeOptions = [process.env.NODE_OPTIONS, major >= 25 && '--no-experimental-webstorage']
  .filter(Boolean).join(' ');
const result = spawnSync(process.execPath, [vitest, 'run', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, NODE_OPTIONS: nodeOptions },
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
