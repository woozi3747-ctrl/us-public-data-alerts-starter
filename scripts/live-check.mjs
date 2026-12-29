#!/usr/bin/env node
// Calls the real APIs once per source with both scripts and compares them.
// Needs internet access, Node and python3. Makes about 20 requests.
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const CHECKS = [
  ['federal-register', '--term', 'tariff', '--term', 'export control', '--type', 'NOTICE', '--days', '60'],
  ['fda', '--product', 'food', '--match', 'milk', '--days', '120'],
  ['cpsc', '--match', 'battery', '--days', '120'],
  ['nhtsa', '--vehicle', 'honda,accord,2020'],
  ['nhtsa', '--vehicle', 'ford,f150,2020'], // NHTSA has it as F-150
  ['nhtsa', '--vehicle', 'mercedes-benz,gle350,2022', '--limit', '50'], // under GLE350 and "GLE 350"
  ['usaspending', '--term', 'cybersecurity', '--min-amount', '100000', '--days', '120'],
];

// One recall from each spelling of that car.
const MUST_HAVE = new Map([['mercedes-benz,gle350,2022', ['22V936000', '23V880000']]]);

let failed = 0;
for (const args of CHECKS) {
  const full = [args[0], '--limit', '3', '--format', 'jsonl', ...args.slice(1)];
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
    for (const campaign of MUST_HAVE.get(args[2]) ?? []) {
      if (!a.some((r) => r.details.campaign === campaign)) problems.push(`recall ${campaign} is missing`);
    }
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
