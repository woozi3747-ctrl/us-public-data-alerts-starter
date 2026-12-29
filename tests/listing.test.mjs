import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import readline from 'node:readline';
import { test } from 'node:test';
import { bundle, zip } from '../scripts/build-mcpb.mjs';
import { checkFiles, checkLive } from '../scripts/listing-check.mjs';
import { startMock } from './mcp-mock.mjs';

const server = () => JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8'));
const bad = (s, b = bundle()) => checkFiles(s, b).filter(([, pass]) => !pass).map(([what]) => what);

// Reads a ZIP file by its central directory, the way unpackers do.
function unzip(data) {
  const end = data.length - 22; const files = new Map(); let at = data.readUInt32LE(end + 16);
  for (let i = 0; i < data.readUInt16LE(end + 10); i += 1) {
    const size = data.readUInt32LE(at + 24); const n = data.readUInt16LE(at + 28); const from = data.readUInt32LE(at + 42);
    const name = data.toString('utf8', at + 46, at + 46 + n);
    files.set(name, data.subarray(from + 30 + n, from + 30 + n + size)); at += 46 + n;
  }
  return files;
}

test('the bundle is the same every time and holds only what the server needs', () => {
  const a = bundle(); const b = bundle();
  assert.equal(a.sha256, b.sha256);
  const files = unzip(a.data);
  assert.deepEqual([...files.keys()], [...a.names].sort());
  for (const name of files.keys()) assert.match(name, /^(manifest\.json|package\.json|LICENSE|mcp\/(server\.mjs|(src|vendor)\/[\w/.-]+\.m?js))$/);
  assert.equal(JSON.parse(files.get('package.json')).type, 'module');
});
test('server.json passes, and each kind of mistake is found', () => {
  assert.deepEqual(bad(server()), []);
  const edit = (f) => { const s = server(); f(s); return bad(s); };
  assert.equal(edit((s) => { s.version = '9.9.9'; }).length, 1);
  assert.equal(edit((s) => { s.packages[0].fileSha256 = '0'.repeat(64); }).length, 1);
  assert.equal(edit((s) => { s.packages[0].identifier = 'https://example.com/a.mcpb'; }).length, 2);
  assert.equal(edit((s) => { s.packages[0].registryBaseUrl = 'https://github.com'; }).length, 1);
  assert.equal(edit((s) => { s.name = 'io.github.someone-else/x'; }).length, 1);
  assert.ok(edit((s) => { delete s.packages; }).length >= 4);
  const b = bundle(); b.manifest.tools.pop(); assert.equal(bad(server(), b).length, 1);
});
test('the live check compares the public file, not only its address', async () => {
  const b = bundle(); const live = async (f) => (await checkLive(server(), f))[0][1];
  assert.equal(await live(async () => new Response(b.data)), true);
  assert.equal(await live(async () => new Response('other')), false);
  assert.equal(await live(async () => new Response('', { status: 404 })), false);
  assert.equal(await live(async () => { throw new Error('offline'); }), false);
});
test('the unpacked bundle runs from a folder with spaces, also when PORT is set on the computer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcpb test 한글 ')); const mock = await startMock();
  try {
    const b = bundle();
    for (const [name, data] of unzip(b.data)) { const f = join(dir, name); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, data); }
    const { args, env } = b.manifest.server.mcp_config;
    const p = spawn(process.execPath, args.map((a) => a.replace('${__dirname}', dir)), { cwd: tmpdir(), env: { ...process.env, PORT: '18239', MCP_TEST_UPSTREAM: mock.url, ...env } });
    const lines = readline.createInterface({ input: p.stdout })[Symbol.asyncIterator]();
    const ask = async (id, method, params) => { p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); return JSON.parse((await lines.next()).value).result; };
    assert.equal((await ask(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } })).serverInfo.version, b.manifest.version);
    assert.equal((await ask(2, 'tools/list')).tools.length, 6);
    const r = await ask(3, 'tools/call', { name: 'check_products', arguments: { items: ['space heater', 'zzqx'] } });
    assert.deepEqual(r.structuredContent.results.map((x) => x.status), ['match', 'no_match']);
    p.stdin.end(); assert.equal(await new Promise((done) => p.on('close', done)), 0);
  } finally { await mock.close?.(); rmSync(dir, { recursive: true }); }
});
test('zip() writes the CRC that unpackers expect', () => {
  assert.equal(zip([['a', Buffer.from('123456789')]]).readUInt32LE(14), 0xcbf43926);
});
