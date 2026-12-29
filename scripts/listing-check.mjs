// Checks what the MCP Registry and AI clients will read. Run it before publishing server.json:
//   node scripts/listing-check.mjs           files only, no network
//   node scripts/listing-check.mjs --live    also downloads the bundle from its public address
// A published version cannot be changed, so publish only after "ALL PASS" with --live.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SERVER } from '../mcp/src/core.mjs';
import { TOOLS } from '../mcp/src/tools.mjs';
import { ROOT, bundle } from './build-mcpb.mjs';

// Rules: github.com/modelcontextprotocol/registry, docs/reference/server-json/official-registry-requirements.md
// and internal/validators/registries/mcpb.go.
const RELEASE = /^https:\/\/github\.com\/[a-zA-Z0-9][a-zA-Z0-9-]*\/[\w.-]+\/releases\/download\/[^/]+\/[^/]+$/;
const sha = (b) => createHash('sha256').update(b).digest('hex');

export function checkFiles(server, b, { serverVersion = SERVER.version, toolNames = TOOLS.map((t) => t.name) } = {}) {
  const p = server.packages?.[0];
  return [
    ['server.json, the bundle and the program have the same version', [server.version, b.manifest.version, p?.version].every((v) => v === serverVersion)],
    ['the name belongs to the GitHub account of the repository', server.name.startsWith(`io.github.${server.repository.url.split('/')[3]}/`)],
    ['title and description fit (100 characters)', server.title.length <= 100 && server.description.length <= 100],
    ['there is one package of type mcpb, over stdio', server.packages?.length === 1 && p.registryType === 'mcpb' && p.transport?.type === 'stdio' && !('registryBaseUrl' in p)],
    ['the address is a GitHub release file with "mcp" in it', RELEASE.test(p?.identifier ?? '') && /mcp/i.test(p.identifier)],
    ['the address is the one that this version gets', p?.identifier === b.url],
    ['the SHA-256 is the one of a bundle built from these files', p?.fileSha256 === b.sha256],
    ['the bundle lists the tools that the program has', b.manifest.tools.map((t) => t.name).join() === toolNames.join()],
    ['the entry point is in the bundle', b.names.includes(b.manifest.server.entry_point)],
  ];
}

export async function checkLive(server, fetchImpl = globalThis.fetch) {
  const p = server.packages[0]; const what = 'the public file is there and has this SHA-256';
  try {
    const r = await fetchImpl(p.identifier);
    if (!r.ok) return [[`${what} (HTTP ${r.status})`, false]];
    return [[what, sha(Buffer.from(await r.arrayBuffer())) === p.fileSha256]];
  } catch (e) { return [[`${what} (${e.message})`, false]]; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const server = JSON.parse(readFileSync(`${ROOT}server.json`, 'utf8'));
  const rows = checkFiles(server, bundle());
  if (process.argv.includes('--live')) rows.push(...(server.packages?.length ? await checkLive(server) : [['the public file', false]]));
  for (const [what, pass] of rows) console.log(`${pass ? 'PASS' : 'FAIL'} ${what}`);
  const failed = rows.filter(([, pass]) => !pass).length;
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exitCode = failed ? 1 : 0;
}
