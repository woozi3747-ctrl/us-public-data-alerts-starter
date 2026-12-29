// Builds the one-click MCP bundle (.mcpb). No dependencies.
//   node scripts/build-mcpb.mjs            build dist/<name>-<version>.mcpb and print its SHA-256
//   node scripts/build-mcpb.mjs --write    also write the address and the SHA-256 into server.json
// The same source always gives the same bytes: files are sorted, stored without compression and
// carry a fixed date. So anyone can rebuild the bundle and compare it with the hash in server.json.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const DOS_DATE = (1 << 5) | 1; // 1 January 1980, the first date a ZIP file can hold
const UTF8 = 0x0800;

export function zip(files) {
  const parts = []; const central = []; let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); head.writeUInt16LE(UTF8, 2); head.writeUInt16LE(0, 4); head.writeUInt16LE(0, 6); head.writeUInt16LE(DOS_DATE, 8);
    head.writeUInt32LE(crc32(data), 10); head.writeUInt32LE(data.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), head, n, data);
    const tail = Buffer.alloc(14); // comment, disk, attributes, offset
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6); tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([20, 3]), head, tail, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central); const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

const text = (path) => Buffer.from(readFileSync(`${ROOT}${path}`, 'utf8').replaceAll('\r\n', '\n'));
const list = (dir) => readdirSync(`${ROOT}${dir}`, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(`${dir}/${e.name}`) : /\.m?js$/.test(e.name) ? [`${dir}/${e.name}`] : []));

export function bundle() {
  const manifest = JSON.parse(text('mcpb/manifest.json'));
  // Node needs "type": "module" for the .js files in mcp/vendor.
  const pkg = { name: manifest.name, version: manifest.version, private: true, type: 'module', license: 'MIT', engines: { node: '>=20' } };
  const files = new Map([
    ['manifest.json', text('mcpb/manifest.json')],
    ['package.json', Buffer.from(`${JSON.stringify(pkg, null, 2)}\n`)],
    ['LICENSE', text('LICENSE')],
    ...['mcp/server.mjs', ...list('mcp/src'), ...list('mcp/vendor')].map((f) => [f, text(f)]),
  ]);
  const data = zip([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
  const server = JSON.parse(text('server.json'));
  const file = `${manifest.name}-${manifest.version}.mcpb`;
  // The tag does not start with "v": a "v" tag starts the registry workflow, and the file must be there first.
  const url = `${server.repository.url}/releases/download/mcp-${manifest.version}/${file}`;
  return { manifest, names: [...files.keys()], data, file, url, sha256: createHash('sha256').update(data).digest('hex') };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const b = bundle();
  mkdirSync(`${ROOT}dist`, { recursive: true });
  writeFileSync(`${ROOT}dist/${b.file}`, b.data);
  console.log(`dist/${b.file}\n${b.data.length} bytes, ${b.names.length} files\nsha256 ${b.sha256}`);
  if (process.argv.includes('--write')) {
    const s = JSON.parse(text('server.json'));
    s.packages = [{ registryType: 'mcpb', identifier: b.url, version: b.manifest.version, fileSha256: b.sha256, transport: { type: 'stdio' } }];
    writeFileSync(`${ROOT}server.json`, `${JSON.stringify(s, null, 2)}\n`);
    console.log('server.json updated');
  }
}
