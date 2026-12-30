import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { requests } from './mock-fetch.mjs';
import { getJson, matches, sameName, search, spellings, twins } from '../node/alerts.mjs';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const cases = JSON.parse(readFileSync(path('./fixtures/cases.json'), 'utf8'));
const today = new Date('2026-01-31T12:00:00Z');

for (const c of cases) {
  test(c.name, async () => {
    requests.length = 0;
    const result = await search(c.source, c.opts, { seen: c.seen, limit: c.limit, today });
    assert.deepEqual(result, c.expected.result);
    assert.deepEqual(requests, c.expected.requests);
  });
}

test('matching uses whole words and regular plurals', () => {
  for (const [word, textValue, expected] of JSON.parse(readFileSync(path('./fixtures/matching.json'), 'utf8'))) {
    assert.equal(matches([word], textValue), expected, `${word} in ${textValue}`);
  }
});

test('retries a 503, gives up on the third, never retries a 400', async () => {
  const mocked = globalThis.fetch;
  try {
    let statuses = [503, 200];
    let calls = 0;
    globalThis.fetch = async () => { const status = statuses[calls]; calls += 1; return new Response('{"ok":true}', { status }); };
    assert.deepEqual(await getJson('https://example.test/', null, 1), { ok: true });
    assert.equal(calls, 2);
    calls = 0; statuses = [503, 503, 503, 200];
    await assert.rejects(getJson('https://example.test/', null, 1), { status: 503 });
    assert.equal(calls, 3);
    calls = 0; statuses = [400, 200];
    await assert.rejects(getJson('https://example.test/', null, 1), { status: 400 });
    assert.equal(calls, 1);
  } finally { globalThis.fetch = mocked; }
});

const cli = (...args) => spawnSync(process.execPath, ['--import', path('./mock-fetch.mjs'), path('../node/alerts.mjs'), ...args], { encoding: 'utf8' });

test('--state prints a record once, then the next one', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'alerts-')), 'seen.json');
  const args = ['cpsc', '--match', 'battery', '--limit', '1', '--format', 'jsonl', '--state', file];
  const ids = [1, 2, 3].map(() => cli(...args).stdout.trim()).map((line) => (line ? JSON.parse(line).id : null));
  assert.deepEqual(ids, ['20002', '26003', null]);
});

test('the error record of CPSC ends in an error, and the state file stays as it is', () => {
  const folder = mkdtempSync(join(tmpdir(), 'alerts-')); const file = join(folder, 'seen.json'); const hook = join(folder, 'fault.mjs');
  for (const row of [{ RecallID: 0, RecallNumber: null, LastPublishDate: null, Title: 'Error retrieving Recalls: The underlying provider failed on Open.' }, { RecallID: 0, Title: null }, { RecallID: 7, RecallNumber: '7', Title: 'Error retrieving Recalls: x' }]) {
    writeFileSync(hook, `globalThis.fetch = async () => new Response(${JSON.stringify(JSON.stringify([row]))});`); writeFileSync(file, '{"cpsc":["1"]}');
    const r = spawnSync(process.execPath, ['--import', hook, path('../node/alerts.mjs'), 'cpsc', '--state', file], { encoding: 'utf8' });
    assert.deepEqual([r.status, r.stdout, readFileSync(file, 'utf8')], [1, '', '{"cpsc":["1"]}']); assert.match(r.stderr, /CPSC answered with an error instead of recalls. This does not mean that there are none/);
  }
});

test('exit codes: 0 done, 2 bad arguments, 3 vehicle not checked', () => {
  assert.equal(cli('cpsc').status, 0);
  assert.equal(cli('cpsc', '--days', '0').status, 2);
  assert.equal(cli('nhtsa').status, 2);
  assert.equal(cli('nope').status, 2);
  const partial = cli('nhtsa', '--vehicle', 'honda,accord sport,2020');
  assert.equal(partial.status, 3);
  assert.match(partial.stderr, /COULD NOT CHECK honda accord sport 2020/);
});

test('NHTSA does not answer: exit code 3 and no half list', () => {
  const half = cli('nhtsa', '--vehicle', 'mercedes-benz,s580,2022');
  assert.deepEqual([half.status, half.stdout], [3, '']);
  assert.match(half.stderr, /COULD NOT CHECK mercedes-benz s580 2022 \(this does not mean no recalls\): HTTP 503/);
});

test('other spellings of a vehicle name, the same in both scripts', () => {
  assert.deepEqual(spellings('f150'), ['f-150', 'f 150']);
  assert.deepEqual(spellings('rav-4'), ['rav 4', 'rav4']);
  assert.deepEqual(spellings('accord'), []);
  assert.ok(sameName('F-150', 'f150') && sameName('CR-V', 'cr v') && !sameName('F-150', 'F-250') && !sameName('F-150', 'F-150 LIGHTNING'));
  const list = ['f150', 'rav-4', 'cr v', 'model3', 'model 3', 'silverado-1500', '4runner', 'c class', 'mx5 miata', 'e-tron gt', 'id.4', 'citro\u00ebn c3', 'x_1', '3', '', 'GLE350', 'gle 350', 'GLE-350', 'amg gle63 s', 'amg c-63 s 2', 'S 580 4MATIC', 'c 300 4', 'gle\u0663'];
  assert.deepEqual(twins('Mercedes-Benz', 'GLE350'), ['GLE 350']);
  assert.deepEqual(twins('mercedes benz', 'amg c-63 s 2'), ['amg c63 s 2', 'amg c 63 s 2']); // only the first number
  assert.deepEqual([twins('mercedes-benz', 'gle'), twins('lexus', 'rx350')], [[], []]);
  const code = 'import sys, json; sys.path.insert(0, sys.argv[1]); import alerts; names = json.load(sys.stdin); print(json.dumps([[alerts.spellings(a), alerts.twins("mercedes-benz", a), [alerts.same_name(a, b) for b in names]] for a in names]))';
  const python = spawnSync('python3', ['-c', code, path('../python')], { input: JSON.stringify(list), encoding: 'utf8' });
  assert.deepEqual(JSON.parse(python.stdout), list.map((a) => [spellings(a), twins('mercedes-benz', a), list.map((b) => sameName(a, b))]));
});

test('daily-alert.yml: a vehicle without results does not stop the other alerts, a failed request does', () => {
  const line = readFileSync(path('../examples/daily-alert.yml'), 'utf8').split('\n').find((l) => l.includes('watch() {'));
  const folder = mkdtempSync(join(tmpdir(), 'daily-'));
  writeFileSync(join(folder, 'python3'), '#!/bin/sh\necho "$2"\nexit "$3"\n', { mode: 0o755 });
  const run = (code) => spawnSync('bash', ['-e', '-c', `${line}\nwatch first ${code}\nwatch second 0\ncat new.txt`], { cwd: folder, encoding: 'utf8', env: { ...process.env, PATH: `${folder}:${process.env.PATH}` } });
  assert.deepEqual([run(3).status, run(3).stdout.trim().split('\n').slice(-2)], [0, ['first', 'second']]);
  for (const code of [1, 2]) assert.equal(run(code).status, 1);
});
