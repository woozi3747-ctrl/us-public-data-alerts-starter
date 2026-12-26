import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));

// Sends every line at once, closes stdin and returns the replies keyed by id.
async function talk(...messages) {
  const child = spawn(process.execPath, ['--import', path('./mock-fetch.mjs'), path('../mcp/server.mjs')]);
  child.stdin.end(messages.map((m) => (typeof m === 'string' ? m : JSON.stringify({ jsonrpc: '2.0', ...m }))).join('\n'));
  const replies = new Map();
  for await (const line of createInterface({ input: child.stdout })) {
    const reply = JSON.parse(line);
    replies.set(reply.id, reply);
  }
  return replies;
}
const call = (id, name, args) => ({ id, method: 'tools/call', params: { name, arguments: args } });

test('handshake, tool list and protocol errors', async () => {
  const r = await talk(
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'ping' },
    { id: 4, method: 'resources/list' },
    call(5, 'nope', {}),
    { id: 6, method: 'initialize', params: { protocolVersion: '1999-01-01' } },
    'not json',
  );
  assert.equal(r.size, 7);
  assert.equal(r.get(1).result.protocolVersion, '2025-06-18');
  assert.equal(r.get(6).result.protocolVersion, '2025-11-25');
  assert.equal(r.get(2).result.tools.length, 5);
  for (const tool of r.get(2).result.tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.source, undefined);
  }
  assert.deepEqual(r.get(3).result, {});
  assert.equal(r.get(4).error.code, -32601);
  assert.equal(r.get(5).error.code, -32602);
  assert.equal(r.get(null).error.code, -32700);
});

test('every tool returns records', async () => {
  const r = await talk(
    call(1, 'search_federal_register', { terms: ['tariff'], limit: 1 }),
    call(2, 'search_fda_recalls', { match: ['peanut'] }),
    call(3, 'search_consumer_product_recalls', { match: ['battery'] }),
    call(4, 'check_vehicle_recalls', { vehicles: [{ make: 'honda', model: 'accord', year: 2020 }, { make: 'honda', model: 'accord sport', year: 2020 }] }),
    call(5, 'search_federal_contracts', { min_amount: 1 }),
  );
  const out = [1, 2, 3, 4, 5].map((id) => JSON.parse(r.get(id).result.content[0].text));
  assert.deepEqual(out.map((o) => o.records.length), [1, 2, 2, 1, 10]);
  assert.equal(out[0].stopped_at_limit, true);
  assert.equal(out[3].not_checked[0].vehicle, 'honda accord sport 2020');
});

test('bad arguments come back as tool errors the model can read', async () => {
  const bad = [
    ['search_fda_recalls', { product: 'cosmetics' }, /product must be one of/],
    ['search_fda_recalls', { days: 0 }, /days must be a whole number/],
    ['search_fda_recalls', { keyword: 'x' }, /unknown field "keyword"/],
    ['check_vehicle_recalls', {}, /needs "vehicles"/],
    ['check_vehicle_recalls', { vehicles: [] }, /too few/],
    ['check_vehicle_recalls', { vehicles: [{ make: 'honda', model: 'accord' }] }, /needs "year"/],
  ];
  const r = await talk(...bad.map(([name, args], i) => call(i, name, args)));
  bad.forEach(([, , pattern], i) => {
    assert.equal(r.get(i).result.isError, true);
    assert.match(r.get(i).result.content[0].text, pattern);
  });
});
