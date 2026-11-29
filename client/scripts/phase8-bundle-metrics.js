import { readdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const dist = path.resolve('dist');
const walk = async (dir) => (await Promise.all((await readdir(dir, { withFileTypes: true })).map(async (entry) =>
  entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))).flat();
const files = await walk(dist);
const rows = await Promise.all(files.map(async (file) => {
  const bytes = await readFile(file);
  return { file: path.relative(dist, file).replaceAll('\\', '/'), bytes: bytes.length,
    gzipBytes: gzipSync(bytes, { level: 9 }).length };
}));
const sw = await readFile(path.join(dist, 'sw.js'), 'utf8');
const precache = JSON.parse(sw.match(/const PRECACHE = (\[[^;]+\]);/)?.[1] ?? '[]');
const report = { files: rows, totals: {
  jsBytes: rows.filter(({ file }) => file.endsWith('.js') && file !== 'sw.js').reduce((n, row) => n + row.bytes, 0),
  jsGzipBytes: rows.filter(({ file }) => file.endsWith('.js') && file !== 'sw.js').reduce((n, row) => n + row.gzipBytes, 0),
  precacheEntries: precache.length,
  precacheBytes: precache.reduce((n, url) => n + (rows.find(({ file }) => `/${file}` === url)?.bytes ?? 0), 0),
  precacheGzipBytes: precache.reduce((n, url) => n + (rows.find(({ file }) => `/${file}` === url)?.gzipBytes ?? 0), 0),
}, precache };
if (process.argv[2]) await writeFile(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report.totals));
