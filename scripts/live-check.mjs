#!/usr/bin/env node
// Calls the real APIs once per source with both scripts and compares them.
// Needs internet access, Node and python3. Makes about 12 requests.
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const CHECKS = [
  ['federal-register', '--term', 'tariff', '--term', 'export control', '--type', 'NOTICE', '--days', '60'],
  ['fda', '--product', 'food', '--match', 'milk', '--days', '120'],
  ['cpsc', '--match', 'battery', '--days', '120'],
  ['nhtsa', '--vehicle', 'honda,accord,2020'],
  ['usaspending', '--term', 'cybersecurity', '--min-amount', '100000', '--days', '120'],
];

let failed = 0;
for (const args of CHECKS) {
  const full = [...args, '--limit', '3', '--format', 'jsonl'];
  const runs = [
    spawnSync(process.execPath, [path('../node/alerts.mjs'), ...full], { encoding: 'utf8' }),
    spawnSync('python3', [path('../python/alerts.py'), ...full], { encoding: 'utf8' }),
  ];
  const [a, b] = runs.map((r) => (r.stdout ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  const problems = [];
  runs.forEach((r, i) => { if (r.status !== 0) problems.push(`${i ? 'python' : 'node'} exit ${r.status}: ${r.stderr}`); });
  if (!problems.length) {
    if (!a.length) problems.push('no records');
    if (!isDeepStrictEqual(a, b)) problems.push('node and python returned different records');
    for (const r of a) {
      if (!r.id || !r.title || !r.url || !/^\d{4}-\d\d-\d\d$/.test(r.date)) problems.push(`incomplete record: ${JSON.stringify(r).slice(0, 300)}`);
    }
  }
  if (problems.length) failed += 1;
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${args[0]}  ${a.map((r) => r.id).join(', ')}`);
  for (const p of problems) console.log(`     ${p.trim()}`);
}
console.log(`${CHECKS.length - failed} ok, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
