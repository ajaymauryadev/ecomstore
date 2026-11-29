import { readFile, writeFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { parse } = require('@babel/parser');
const glob = require('fast-glob');
const root = fileURLToPath(new URL('../../', import.meta.url));
const files = await glob(['client/**/*.{js,jsx,mjs,cjs}', 'server/**/*.{js,mjs,cjs}', 'deploy/**/*.{js,mjs,cjs}'], {
  cwd: root, ignore: ['**/node_modules/**', '**/dist/**', '**/.cache/**', '**/coverage/**', '**/test-results/**', '**/playwright-report/**'],
});
files.sort();
const nodes = {}, imports = [], dynamic = [], globs = [], endpoints = [], routes = [], parseErrors = [];
const packageUses = new Map();
const slash = (p) => p.replaceAll('\\', '/');
const text = (source, node) => node ? source.slice(node.start, node.end) : '';
const literal = (node) => node?.type === 'StringLiteral' ? node.value
  : node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : undefined;
async function localTarget(file, specifier) {
  const absolute = specifier.startsWith('@/') ? path.join(root, 'client/src', specifier.slice(2))
    : path.resolve(root, path.dirname(file), specifier);
  for (const suffix of ['', '.js', '.jsx', '.mjs', '/index.js', '/index.jsx']) {
    const target = absolute + suffix;
    try { if ((await stat(target)).isFile()) return slash(path.relative(root, target)); } catch { /* Try the next module extension. */ }
  }
  return null;
}
function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (node.type) visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (['loc', 'start', 'end', 'comments', 'tokens'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit));
    else if (value && typeof value === 'object') walk(value, visit);
  }
}
for (const file of files) {
  const source = await readFile(path.join(root, file), 'utf8');
  nodes[file] = { bytes: Buffer.byteLength(source), sha256: createHash('sha256').update(source).digest('hex'), exports: [] };
  let ast;
  try { ast = parse(source, { sourceType: 'unambiguous', plugins: ['jsx'], createImportExpressions: true }); }
  catch (error) { parseErrors.push({ file, error: error.message }); continue; }
  walk(ast, (node) => {
    const add = (specifier, kind, symbols = []) => {
      if (specifier !== undefined) imports.push({ file, line: node.loc.start.line, specifier, kind, symbols });
      else dynamic.push({ file, line: node.loc.start.line, expression: text(source, node) });
    };
    if (node.type === 'ImportDeclaration') add(node.source.value, 'static', node.specifiers.map((s) => s.imported?.name || (s.type === 'ImportDefaultSpecifier' ? 'default' : '*')));
    if (['ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.source) add(node.source.value, 're-export', node.specifiers?.map((s) => s.local?.name) || ['*']);
    if (node.type === 'ImportExpression') add(literal(node.source), 'dynamic');
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'require') add(literal(node.arguments[0]), 'require');
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.object.type === 'MetaProperty' && node.callee.property.name === 'glob') globs.push({ file, pattern: literal(node.arguments[0]), expression: text(source, node) });
    if (node.type === 'ExportDefaultDeclaration') nodes[file].exports.push('default');
    if (node.type === 'ExportNamedDeclaration') {
      if (node.declaration?.id) nodes[file].exports.push(node.declaration.id.name);
      for (const declaration of node.declaration?.declarations || []) if (declaration.id.type === 'Identifier') nodes[file].exports.push(declaration.id.name);
      for (const specifier of node.specifiers || []) nodes[file].exports.push(specifier.exported?.name);
    }
    if (node.type === 'ObjectProperty' && node.value.type === 'CallExpression' && node.value.callee.type === 'MemberExpression' && node.value.callee.object.name === 'builder' && ['query', 'mutation'].includes(node.value.callee.property.name)) endpoints.push({ file, name: node.key.name || node.key.value, kind: node.value.callee.property.name, declaration: text(source, node) });
    if (file.startsWith('server/src/routes/') && node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && ['get', 'post', 'put', 'patch', 'delete', 'use', 'route'].includes(node.callee.property.name)) routes.push({ file, line: node.loc.start.line, method: node.callee.property.name, path: literal(node.arguments[0]), declaration: text(source, node) });
  });
}
for (const item of imports) {
  if (item.specifier.startsWith('.') || item.specifier.startsWith('@/')) item.target = await localTarget(item.file, item.specifier);
  else {
    const pkg = item.specifier.startsWith('@') ? item.specifier.split('/').slice(0, 2).join('/') : item.specifier.split('/')[0];
    const key = `${item.file.split('/')[0]}:${pkg}`;
    if (!packageUses.has(key)) packageUses.set(key, []);
    packageUses.get(key).push(item.file);
  }
}
for (const item of globs) {
  if (!item.pattern) { dynamic.push(item); continue; }
  item.targets = (await glob(slash(path.join(path.dirname(item.file), item.pattern)), { cwd: root })).sort();
  for (const target of item.targets) imports.push({ file: item.file, target, kind: 'glob', specifier: item.pattern, symbols: ['*'] });
}
const reachable = new Set();
function reach(file) {
  if (reachable.has(file)) return;
  reachable.add(file);
  for (const item of imports) if (item.file === file && item.target) reach(item.target);
}
reach('client/src/main.jsx');
const packages = {};
for (const area of ['client', 'server']) {
  const manifest = JSON.parse(await readFile(path.join(root, area, 'package.json'), 'utf8'));
  packages[area] = { scripts: manifest.scripts, declarations: Object.entries({ ...manifest.dependencies, ...manifest.devDependencies }).map(([name, version]) => ({ name, version, sourceConsumers: [...new Set(packageUses.get(`${area}:${name}`) || [])] })) };
}
const contractPaths = ['client/src/App.jsx', 'client/src/app/routePrefetch.js', 'client/src/api/workspaceTags.js', ...files.filter((f) => f.startsWith('server/src/') || /client\/src\/features\/.*Api\.js$/.test(f) || /client\/src\/constants\/(?:roles|permissions)\.js$/.test(f))];
const contractFingerprints = Object.fromEntries([...new Set(contractPaths)].filter((f) => nodes[f]).sort().map((f) => [f, nodes[f].sha256]));
const unreachableClientModules = files.filter((f) => f.startsWith('client/src/') && !/\.test\./.test(f) && !f.startsWith('client/src/test/') && !reachable.has(f)).map((file) => ({ file, incoming: imports.filter((i) => i.target === file) }));
const report = { scope: 'Static/dynamic literal imports and re-exports across application, tests, operational scripts and build configuration; glob expansion included. Zero incoming edges/unreachable status are candidates, not deletion approval. Package CLI/config consumers need manual review; external API consumers cannot be inferred absent.', files: nodes, imports, globs, nonLiteralImports: dynamic, parseErrors, packages, endpoints, serverRoutes: routes, contractFingerprints, clientRuntimeReachable: [...reachable].sort(), unreachableClientModules };
const output = process.argv[2] || '../docs/performance/phase9/inventory-before.json';
await writeFile(path.resolve(process.cwd(), output), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ files: files.length, imports: imports.length, endpoints: endpoints.length, serverRouteRegistrations: routes.length, globTargets: globs.reduce((n, g) => n + (g.targets?.length || 0), 0), nonLiteralImports: dynamic.length, parseErrors, unreachableClientModules: unreachableClientModules.map((m) => m.file) }, null, 2));
