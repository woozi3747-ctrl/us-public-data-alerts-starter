// Asks the example questions of the two README files with the real APIs and counts the results.
// An example that finds next to nothing makes the server look broken, so replace it.
// Run it before a release and every few months: npm run example-check
import { readFileSync } from 'node:fs';
import { handleMessage } from '../mcp/src/core.mjs';

const questions = JSON.parse(readFileSync(new URL('../examples/questions.json', import.meta.url), 'utf8'));
// For a product list, the item with the fewest recalls counts.
const count = (tool, d) => (tool === 'check_products' ? Math.min(...d.results.map((r) => r.recalls_found)) : d.total ?? d.returned);

const asked = new Map(); // two README files can ask the same thing in other words
let thin = 0;
let failed = 0;
for (const [i, q] of questions.entries()) {
  const key = JSON.stringify([q.tool, q.args]);
  if (!asked.has(key)) {
    try {
      const { result } = await handleMessage({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: q.tool, arguments: q.args } });
      const d = result.structuredContent;
      if (result.isError) asked.set(key, { error: result.content[0].text });
      else if (d.not_checked.length) asked.set(key, { error: d.not_checked.join(' ') });
      else asked.set(key, { n: count(q.tool, d), more: d.total === null && d.returned >= (q.args.limit ?? 10) });
    } catch (e) { asked.set(key, { error: e.message }); }
  }
  const a = asked.get(key);
  const word = a.error ? 'ERROR' : a.n < q.min ? 'THIN ' : 'OK   ';
  if (a.error) failed += 1; else if (a.n < q.min) thin += 1;
  console.log(`${word} ${a.error ?? `${a.n}${a.more ? ' or more' : ''} (at least ${q.min} wanted)`} | ${q.question} | ${q.in.join(', ')}`);
}
console.log(failed || thin ? `${thin} THIN, ${failed} NOT ANSWERED` : 'ALL OK');
process.exitCode = failed || thin ? 1 : 0;
