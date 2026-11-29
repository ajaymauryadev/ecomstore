import { readFile, writeFile } from 'node:fs/promises';

const directory = '../docs/performance/phase9/';
const load = async (name) => JSON.parse(await readFile(directory + name, 'utf8'));
const before = await load('inventory-before.json');
const after = await load('inventory-after.json');
const proof = await load('deletion-evidence.json');
const bundleBefore = await load('bundle-before.json');
const bundleAfter = await load('bundle-after.json');
const changedContracts = Object.keys(before.contractFingerprints)
  .filter((file) => before.contractFingerprints[file] !== after.contractFingerprints[file]);
const missingRuntimeModules = before.clientRuntimeReachable.filter((file) => !after.clientRuntimeReachable.includes(file));
const newBrokenLocalImports = after.imports.filter((entry) => entry.target === null &&
  !before.imports.some((old) => old.file === entry.file && old.specifier === entry.specifier && old.target === null));
const packageContracts = (packages) => Object.fromEntries(Object.entries(packages).map(([area, info]) => [area, {
  scripts: info.scripts, declarations: info.declarations.map(({ name, version }) => ({ name, version })),
}]));
const checks = {
  parseErrors: after.parseErrors.length === 0,
  all172ContractFilesUnchanged: changedContracts.length === 0 && Object.keys(before.contractFingerprints).length === 172,
  serverRouterRegistrationsUnchanged: JSON.stringify(before.serverRoutes) === JSON.stringify(after.serverRoutes),
  allApiDefinitionsUnchanged: JSON.stringify(before.endpoints) === JSON.stringify(after.endpoints),
  dependencyDeclarationsAndScriptsUnchanged: JSON.stringify(packageContracts(before.packages)) === JSON.stringify(packageContracts(after.packages)),
  noRuntimeModuleRemoved: missingRuntimeModules.length === 0,
  noNewBrokenLocalImport: newBrokenLocalImports.length === 0,
  noUnreachableClientModule: after.unreachableClientModules.length === 0,
  requiredOfflineCodeRetained: ['client/src/offline/packingOutbox.js', 'client/src/offline/outbox.js',
    'client/src/offline/savedData.js', 'client/src/api/registerEndpoints.js'].every((file) => after.clientRuntimeReachable.includes(file)),
};
const removed = proof.proof.filter((entry) => entry.bytes);
const report = {
  checks, changedContracts, missingRuntimeModules, newBrokenLocalImports,
  unusedModulesRemoved: removed.map(({ file, bytes }) => ({ file, bytes })),
  deadModuleSourceBytesRemoved: removed.reduce((sum, entry) => sum + entry.bytes, 0),
  unusedCardExportsRemoved: proof.proof.find((entry) => entry.removedExports),
  resolverDefinitions: { before: 10, after: { urlConstruction: 1, emptyValueAdapter: 1 } },
  bundleBefore: bundleBefore.totals, bundleAfter: bundleAfter.totals,
  bundleDifference: Object.fromEntries(Object.keys(bundleBefore.totals).map((key) => [key, bundleAfter.totals[key] - bundleBefore.totals[key]])),
};
await writeFile(directory + 'comparison.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify({ checks, bundleDifference: report.bundleDifference }, null, 2));
if (Object.values(checks).some((passed) => !passed)) process.exitCode = 1;
