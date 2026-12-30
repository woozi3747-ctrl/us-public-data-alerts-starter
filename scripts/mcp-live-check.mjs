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
  // New in 0.3.3. "f150" is read as F-150. Nothing under "camry", recalls under CAMRY HYBRID: not "unknown vehicle" as up to 0.3.2.
  ['check_vehicle_recalls', { vehicles: [{ make: 'ford', model: 'f150', year: 2020 }, { make: 'toyota', model: 'camry', year: 2025 }] }, (d) => d.total > 5 && d.results.every((x) => x.vehicle === '2020 FORD F-150') && d.not_checked.length === 1 && /returned nothing under this name.*CAMRY HYBRID \(\d+\)/.test(d.not_checked[0])],
  // Recalls that NHTSA has only under the plug-in names stand in the note.
  ['check_vehicle_recalls', { vehicles: [{ make: 'ford', model: 'escape', year: 2020 }, { make: 'jeep', model: 'wrangler', year: 2021 }, { make: 'toyota', model: 'rav4', year: 2022 }, { make: 'chrysler', model: 'pacifica', year: 2020 }], limit: 50 }, (d) => ['ESCAPE PHEV (25V789000', 'WRANGLER 4XE (24V720000', 'WRANGLER PHEV (21V949000', 'RAV4 PRIME (', 'PACIFICA PLUG-IN HYBRID ('].every((x) => d.note.includes(x)) && !d.results.some((x) => x.campaign === '25V789000') && !/not looked up/.test(d.note)],
  // The brake recall of the plug-in Volvos is under XC90PHEV only. New in 0.3.4.
  ['check_vehicle_recalls', { vehicles: [{ make: 'volvo', model: 'xc90', year: 2022 }, { make: 'ford', model: 'fusion', year: 2019 }, { make: 'volvo', model: 'xc90 phev', year: 2024 }], limit: 50 }, (d) => ['XC90PHEV (25V392000', 'FUSION ENERGI (19V099000'].every((x) => d.note.includes(x)) && d.results.some((x) => x.campaign === '25V392000' && x.vehicle.startsWith('2024 ')) && !/not looked up/.test(d.note)],
  // Mercedes-Benz: two spellings with different recalls, and "AMG GLE 53" for AMG GLE53. New in 0.3.5.
  ['check_vehicle_recalls', { vehicles: [{ make: 'mercedes-benz', model: 'gle350', year: 2022 }], limit: 50 }, (d) => ['22V936000', '23V880000'].every((n) => d.results.some((x) => x.campaign === n)) && d.note.includes('under "GLE350" and "GLE 350". The list has both.') && d.not_checked.length === 0],
  ['check_vehicle_recalls', { vehicles: [{ make: 'mercedes', model: 'amg gle 53', year: 2022 }], limit: 50 }, (d) => d.total > 5 && d.results.every((x) => x.vehicle === '2022 MERCEDES-BENZ AMG GLE53') && d.not_checked.length === 0],
  // The recalls of a hybrid that NHTSA has only under the plain name.
  ['check_vehicle_recalls', { vehicles: [{ make: 'jeep', model: 'grand cherokee 4xe', year: 2025 }], limit: 50 }, (d) => d.total > 0 && /under the plain name of a hybrid or electric vehicle: 2025 JEEP GRAND CHEROKEE \([^)]*25V741000/.test(d.note)],
  // More than 20 requests. The seconds in front of this line show whether they fit into the time.
  ['check_vehicle_recalls', { vehicles: [{ make: 'mercedes-benz', model: 'gle', year: 2022 }] }, (d) => d.total === 0 && ['GLE350 (', 'GLE450 (', 'AMG GLE53 ('].every((x) => d.not_checked[0].replace(/GLE (?=\d)/g, 'GLE').includes(x)) && !/no time|not looked up/.test(d.not_checked[0])],
  ['search_federal_register', { types: ['Rule'], days: 14, limit: 3 }, (d) => d.returned > 0 && d.results.every((x) => x.type === 'Rule') && d.results[0].url.startsWith('https://www.federalregister.gov/')],
  ['search_federal_register', { terms: ['tariff', 'whistleblower'], days: 90, limit: 3 }, (d) => d.returned > 0],
  ['search_federal_contracts', { agency: 'NASA', days: 60, limit: 3 }, (d) => d.returned > 0 && d.results.every((x) => x.awarding_agency === 'National Aeronautics and Space Administration' && ISO.test(x.signed))],
  // CISA pays, other offices sign. "agency" gives nothing and the way to get them. New in 0.3.6 (counted 273 in 365 days on 2026-12-30).
  ['search_federal_contracts', { funding_agency: 'CISA', days: 365, limit: 50 }, (d) => d.returned === 50 && d.note.includes('read as "Cybersecurity and Infrastructure Security Agency"') && d.results.every((x) => ISO.test(x.signed) && x.awarding_sub_agency !== 'Cybersecurity and Infrastructure Security Agency')],
  ['search_federal_contracts', { funding_agency: 'FinCEN', days: 365, limit: 3 }, (d) => d.returned > 0 && d.note.includes('Financial Crime Enforcement Network')],
  ['search_federal_contracts', { agency: 'CISA', days: 365, limit: 3 }, (d) => d.returned === 0 && d.note.includes('set funding_agency to "Cybersecurity and Infrastructure Security Agency"')],
];
let failed = 0;
for (const [i, [name, args, good]] of cases.entries()) {
  const started = Date.now();
  let r; let pass = false;
  try { r = (await ask({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name, arguments: args } })).result; pass = r?.isError === false && Boolean(good(r.structuredContent)); } catch (e) { r ??= { isError: true, content: [{ text: e.message }] }; }
  if (!pass) failed += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${((Date.now() - started) / 1000).toFixed(1)}s ${name} ${JSON.stringify(args)} ${r?.isError ? r.content[0].text : `returned=${r?.structuredContent?.returned} total=${r?.structuredContent?.total}${r?.structuredContent?.note.includes('complete list was read') ? ' (the search by date of CPSC failed, complete list used)' : ''}`}`);
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exitCode = failed ? 1 : 0;
