// JSON-RPC side of the server, the same for stdio and HTTP. No Node-only imports.
import { VERSION } from './net.mjs';
import { TOOLS, callTool } from './tools.mjs';

export const SERVER = { name: 'us-public-data', title: 'US Recalls, Rules and Contracts', version: VERSION };
export const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const INSTRUCTIONS = 'Read-only search over free U.S. government data. Independent tool, not affiliated with or endorsed by any agency. Not for emergency alerts. '
  + 'An error, an empty result or an entry in not_checked never means "no recall exists". Keep the source, the note and the links when you report a result.';

const ok = (id, res) => ({ jsonrpc: '2.0', id, result: res });
const err = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

// Returns a response object, or null when the message needs no answer.
export async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') return err(null, -32600, 'Invalid request');
  const { id, method, params } = msg;
  if (typeof method !== 'string') return 'result' in msg || 'error' in msg ? null : err(id, -32600, 'Invalid request');
  if (id === undefined) return null;
  if (typeof id !== 'string' && typeof id !== 'number') return err(null, -32600, 'Invalid request id');
  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      return ok(id, { protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS });
    }
    case 'ping': return ok(id, {});
    case 'tools/list': return ok(id, { tools: TOOLS });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) return err(id, -32602, `Unknown tool: ${String(params?.name).slice(0, 80)}`);
      try {
        const data = await callTool(tool, params.arguments);
        return ok(id, { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false });
      } catch (e) {
        return ok(id, { content: [{ type: 'text', text: e.message }], isError: true });
      }
    }
    default: return err(id, -32601, `Method not found: ${method.slice(0, 80)}`);
  }
}
