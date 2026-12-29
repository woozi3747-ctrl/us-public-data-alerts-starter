// Calls the five real APIs. Run it before every release: node scripts/mcp-live-check.mjs [https://host/mcp]
import { handleMessage } from '../mcp/src/core.mjs';

const endpoint = process.argv[2];
const ask = async (msg) => {
  if (!endpoint) return handleMessage(msg);
  const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(msg) });
  return r.json();
};
const ISO = /^\d{4}-\d\d-\d\d$/;
const cases = [
  ['check_products', { items: ['battery', 'peanut', 'zzqxnomatchzzqx'] }, (d) => d.not_checked.length === 0 && d.results.map((r) => r.status).join() === 'match,match,no_match' && d.results[1].recalls.some((r) => r.source === 'FDA food')],
  // Two writings that a recall of July 2026 (26625) and several bed rail recalls do not have as such.
  ['check_products', { items: ['J Crew sweater', 'bedrails'], sources: ['consumer'] }, (d) => d.results.every((r) => r.status === 'possible_match') && d.results[0].recalls.some((r) => r.recall_number === '26625' && r.matched_text === 'J. Crew ... Sweaters') && d.results[1].recalls_found > 5],
  ['search_consumer_product_recalls', { match: ['J Crew sweater'], days: 365 }, (d) => d.results.some((r) => r.recall_number === '26625' && r.level === 'possible' && r.written_as[0] === 'J. Crew ... Sweaters')],
  // The same recall by its company and with the brand behind.
  ['check_products', { items: ['J Crew Group LLC', 'sweater J Crew'], sources: ['consumer'] }, (d) => d.results.every((r) => r.status === 'possible_match' && r.recalls.some((x) => x.recall_number === '26625'))],
  // A company with a product behind it, and the second name of a company (27040, October 2026, names only Costway). New in 0.3.1.
  ['check_products', { items: ['J Crew Group LLC sweater', 'Goplus Corporation dba Costway', 'Goplus Corporation dba Costway high chair'], sources: ['consumer'] }, (d) => ['26625', '27040', '27040'].every((n, i) => d.results[i].status === 'possible_match' && d.results[i].recalls.some((x) => x.recall_number === n))],
  // The English name that stands in brackets (26664, 2026), and a long item whose company is in no recall. New in 0.3.2.
  ['check_products', { items: ['Shenzhen Yuejia Mei Trading Co., Ltd.', 'Zzqx Widget Trading Co., Ltd. dba Zzqxnomatch dresser', 'J Crew Group LLC zebra'], sources: ['consumer'] }, (d) => d.results.map((r) => r.status).join() === 'possible_match,no_match,no_match' && d.results[0].recalls.some((x) => x.recall_number === '26664') && d.note.includes('26625')],
  // Device recalls list up to millions of characters of serial numbers. A barcode is compared with all of them.
  ['check_products', { items: ['pump', '081131328947'], sources: ['device'] }, (d) => d.results[0].recalls_found > 0 && d.not_checked.length === 0],
  ['search_consumer_product_recalls', { days: 90, limit: 3 }, (d) => d.returned > 0 && d.total >= d.returned && ISO.test(d.results[0].announced) && d.results[0].url.startsWith('https://www.cpsc.gov/')],
  ['search_consumer_product_recalls', { by: 'updated', days: 30, limit: 3 }, (d) => d.returned > 0 && ISO.test(d.results[0].updated)],
  ['search_fda_recalls', { days: 60, limit: 3 }, (d) => d.returned > 0 && ISO.test(d.results[0].report_date) && d.results[0].reason],
  ['search_fda_recalls', { product: 'drug', match: ['tablets'], days: 120, limit: 3 }, (d) => d.returned > 0 && d.results[0].level === 'exact'],
  ['check_vehicle_recalls', { vehicles: [{ make: 'honda', model: 'accord', year: 2020 }, { make: 'honda', model: 'accord sport', year: 2020 }] }, (d) => d.results.some((x) => x.campaign === '21V215000') && d.results.every((x) => ISO.test(x.report_date)) && d.not_checked.length === 1],
  ['search_federal_register', { types: ['Rule'], days: 14, limit: 3 }, (d) => d.returned > 0 && d.results.every((x) => x.type === 'Rule') && d.results[0].url.startsWith('https://www.federalregister.gov/')],
  ['search_federal_register', { terms: ['tariff', 'whistleblower'], days: 90, limit: 3 }, (d) => d.returned > 0],
  ['search_federal_contracts', { agency: 'NASA', days: 60, limit: 3 }, (d) => d.returned > 0 && d.results.every((x) => x.awarding_agency === 'National Aeronautics and Space Administration' && ISO.test(x.signed))],
];
let failed = 0;
for (const [i, [name, args, good]] of cases.entries()) {
  const started = Date.now();
  let r; let pass = false;
  try { r = (await ask({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name, arguments: args } })).result; pass = r?.isError === false && Boolean(good(r.structuredContent)); } catch (e) { r ??= { isError: true, content: [{ text: e.message }] }; }
  if (!pass) failed += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${((Date.now() - started) / 1000).toFixed(1)}s ${name} ${JSON.stringify(args)} ${r?.isError ? r.content[0].text : `returned=${r?.structuredContent?.returned} total=${r?.structuredContent?.total}`}`);
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exitCode = failed ? 1 : 0;
