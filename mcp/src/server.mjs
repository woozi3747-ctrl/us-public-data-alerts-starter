#!/usr/bin/env node
// With PORT set: an HTTP server at /mcp. Without: stdio, for a local AI client.
import http from 'node:http';
import readline from 'node:readline';
import { handleMessage } from './core.mjs';
import { handleRequest } from './endpoint.mjs';
import { configure } from './net.mjs';

if (process.env.MCP_TEST_UPSTREAM) configure({ upstream: process.env.MCP_TEST_UPSTREAM }); // test hook only

function serveStdio() {
  const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  readline.createInterface({ input: process.stdin }).on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    const reply = await handleMessage(msg);
    if (reply) send(reply);
  });
}

function serveHttp(port, host) {
  const server = http.createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
    if (path !== '/mcp' && path !== '/') { res.writeHead(404); res.end(); return; }
    try {
      const chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size <= 70_000) chunks.push(c); }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) headers.set(k, String(v));
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const out = await handleRequest(new Request(`http://localhost${path}`, { method: req.method, headers, ...(hasBody && { body: Buffer.concat(chunks) }) }));
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.listen(port, host, () => console.error(`listening on ${host}:${server.address().port}`));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}

if (process.env.PORT) serveHttp(Number(process.env.PORT), process.env.HOST ?? '127.0.0.1');
else serveStdio();
