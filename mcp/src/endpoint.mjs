// Streamable HTTP endpoint as a function from Request to Response.
// Stateless and JSON-only: no session, no stream, nothing stored or logged.
import { handleMessage, PROTOCOLS } from './core.mjs';

const MAX_BODY = 64 * 1024;
const HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, authorization, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name, last-event-id',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, 'content-type': 'application/json', ...extra } });
const fail = (status, code, message, extra) => json({ jsonrpc: '2.0', id: null, error: { code, message } }, status, extra);

export async function handleRequest(request) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
  if (request.method !== 'POST') return fail(405, -32000, 'Method not allowed. Send JSON-RPC with POST.', { allow: 'POST, OPTIONS' });
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail(415, -32000, 'Content-Type must be application/json');
  const version = request.headers.get('mcp-protocol-version');
  if (version && !PROTOCOLS.includes(version)) return fail(400, -32000, `Unsupported protocol version. Supported: ${PROTOCOLS.join(', ')}`);
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return fail(413, -32000, 'Request too large');
  const text = await request.text();
  if (text.length > MAX_BODY) return fail(413, -32000, 'Request too large');
  let msg;
  try { msg = JSON.parse(text); } catch { return fail(400, -32700, 'Parse error'); }
  const reply = await handleMessage(msg);
  if (!reply) return new Response(null, { status: 202, headers: HEADERS });
  return json(reply, reply.error?.code === -32600 ? 400 : 200);
}
