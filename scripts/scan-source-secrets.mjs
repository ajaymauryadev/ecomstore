import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const listed = [
  execFileSync('git', ['ls-files', '-z']),
  execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z']),
];
const files = [...new Set(listed.flatMap((output) => output.toString('utf8').split('\0').filter(Boolean)))];
const forbiddenPath = /(?:^|\/)\.env(?:\.[^/]+)?$|\.(?:pem|key|p12|pfx|skbackup)$/i;
const examplePath = /(?:^|\/)\.env(?:\.[^/]+)?\.example$/i;
const signatures = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/],
  ['live payment key', /\bsk_live_[A-Za-z0-9]{16,}\b/],
];
const findings = [];
for (const file of files) {
  if (forbiddenPath.test(file) && !examplePath.test(file)) findings.push(`${file}: credential file tracked`);
  const bytes = readFileSync(file);
  if (bytes.length > 1024 * 1024 || bytes.includes(0)) continue;
  const content = bytes.toString('utf8');
  for (const [name, pattern] of signatures) {
    if (pattern.test(content)) findings.push(`${file}: ${name} pattern`);
  }
}
if (findings.length) {
  console.error(findings.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Source scan passed (${files.length} tracked and untracked files; fixed credential patterns).`);
}
