import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { requests } from './mock-fetch.mjs';
import { getJson, matches, search } from '../node/alerts.mjs';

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

test('exit codes: 0 done, 2 bad arguments, 3 vehicle not checked', () => {
  assert.equal(cli('cpsc').status, 0);
  assert.equal(cli('cpsc', '--days', '0').status, 2);
  assert.equal(cli('nhtsa').status, 2);
  assert.equal(cli('nope').status, 2);
  const partial = cli('nhtsa', '--vehicle', 'honda,accord sport,2020');
  assert.equal(partial.status, 3);
  assert.match(partial.stderr, /COULD NOT CHECK honda accord sport 2020/);
});
