import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { handleMessage, PROTOCOLS, SERVER, INSTRUCTIONS } from '../mcp/src/core.mjs';
import { TOOLS, isoDate, OPENFDA_CREDIT } from '../mcp/src/tools.mjs';
import { configure, resetNet } from '../mcp/src/net.mjs';
import { handleRequest } from '../mcp/src/endpoint.mjs';
import { AGENCIES, findAgency } from '../mcp/vendor/contracts/agencies.js';
import { resetLists } from '../mcp/src/lists.mjs';
import { isFault } from '../mcp/vendor/cpsc/cpsc-record.js';
import { CPSC_FAULT, DATA, longList, startMock } from './mcp-mock.mjs';

let mock;
before(async () => { mock = await startMock(); });
after(() => mock.close());
const use = (extra = {}) => configure({ upstream: mock.url, sleep: async () => {}, fdaKey: null, ...extra });
beforeEach(() => { resetNet(); resetLists(); use(); mock.seen.length = 0; for (const s of Object.values(mock.state)) s.clear?.(); mock.state.missing = 0; });
const rpc = (method, params, id = 1) => handleMessage({ jsonrpc: '2.0', id, method, params });
const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
const good = async (name, args) => { const r = await call(name, args); assert.equal(r.isError, false, r.content[0].text); assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent); return r.structuredContent; };
const bad = async (name, args, re) => { const r = await call(name, args); assert.equal(r.isError, true, JSON.stringify(args)); assert.equal(r.structuredContent, undefined); if (re) assert.match(r.content[0].text, re); return r.content[0].text; };

test('initialize never agrees to a version it does not support', async () => {
  for (const v of PROTOCOLS) assert.equal((await rpc('initialize', { protocolVersion: v })).result.protocolVersion, v);
  assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, PROTOCOLS[0]);
});
test('every tool is read-only and says when to use it and when not', () => {
  assert.equal(TOOLS.length, 6);
  for (const t of TOOLS) {
    assert.deepEqual([t.annotations.readOnlyHint, t.annotations.destructiveHint], [true, false]);
    assert.match(t.description, /Use it|with the defect/); assert.match(t.description, /\bnot\b|cannot/);
    for (const p of Object.values(t.inputSchema.properties)) assert.ok(p.description);
  }
});

test('check_products gives one answer per item: exact, possible, none', async () => {
  const d = await good('check_products', { items: ['space heater', 'car seat', 'milk', 'garden hose'] });
  assert.deepEqual(d.results.map((r) => [r.item, r.status]), [['space heater', 'match'], ['car seat', 'possible_match'], ['milk', 'possible_match'], ['garden hose', 'no_match']]);
  assert.equal(d.results[0].recalls[0].recall_number, '27001'); assert.equal(d.results[0].recalls[0].url, 'https://www.cpsc.gov/Recalls/27001');
  assert.equal(d.results[1].recalls[0].matched_text.toLowerCase(), 'carseats');
  // "Undeclared milk" is not a recall of milk, and neither is buttermilk. A person should look at both.
  assert.deepEqual(d.results[2].recalls.map((r) => [r.recall_number, r.level, r.found_in]), [['F-0002-2099', 'possible', 'reasonForRecall'], ['F-0001-2099', 'possible', 'productDescription']]);
  assert.equal(d.total, 3); assert.deepEqual(d.not_checked, []);
  assert.match(d.note, /does not show that a product is safe/); assert.ok(d.source.includes(OPENFDA_CREDIT));
});
test('check_products finds one UPC in both agencies, however it is printed', async () => {
  const [r] = (await good('check_products', { items: ['0-81131-32894-7'] })).results;
  assert.deepEqual(r.recalls.map((x) => x.source).sort(), ['CPSC', 'FDA food']);
  for (const item of ['UPC 0 81131 32894 7', 'upc: 081131328947']) assert.equal((await good('check_products', { items: [item] })).results[0].status, 'match', item);
});
test('check_products finds a brand and a product that stand apart, and other spellings', async () => {
  const d = await good('check_products', { items: ['E Xample sweater', 'bedrails', 'Fernmoor bedrails', 'sweater E Xample', 'Fernmoor sweater', 'Quillmark sweaters'] });
  assert.deepEqual(d.results.map((r) => [r.status, r.recalls[0]?.recall_number, r.recalls[0]?.level, r.recalls[0]?.matched_text]), [
    ['possible_match', '27004', 'possible', 'E. Xample ... Sweaters'], ['possible_match', '27005', 'possible', 'Bed Rails'], ['possible_match', '27005', 'possible', 'Fernmoor ... Bed Rails'],
    ['possible_match', '27004', 'possible', 'Sweaters ... E. Xample'], ['no_match', undefined, undefined, undefined], ['possible_match', '27004', 'possible', 'Quillmark ... Sweaters'],
  ]);
  assert.equal(d.results[0].recalls[0].url, 'https://www.cpsc.gov/Recalls/27004');
});
test('both recall searches find them too, say how the recall writes it, and keep hazards exact', async () => {
  const find = async (match, more = {}) => (await good('search_consumer_product_recalls', { match, days: 365, ...more })).results.map((r) => [r.recall_number, r.level, r.matched, r.written_as]);
  assert.deepEqual(await find(['E Xample sweater']), [['27004', 'possible', ['E Xample sweater'], ['E. Xample ... Sweaters']]]);
  assert.deepEqual(await find(['E Xample sweater', 'knit', 'bedrails']), [['27004', 'exact', ['knit', 'E Xample sweater'], ['E. Xample ... Sweaters']], ['27005', 'possible', ['bedrails'], ['Bed Rails']]]);
  assert.deepEqual(await find(['burn']), [['27004', 'exact', ['burn'], []]]);
  assert.deepEqual(await find(['Quillmark']), [['27004', 'possible', ['Quillmark'], []]]); // the importer
  assert.deepEqual(await find(['bedrails', 'Bedrails', 'n/a']), [['27005', 'possible', ['bedrails'], ['Bed Rails']]]);
  assert.deepEqual(await find(['E  Xample   sweater']), [['27004', 'possible', ['E  Xample   sweater'], ['E. Xample ... Sweaters']]]);
  assert.deepEqual(await find(['sweater by E Xample']), [['27004', 'possible', ['sweater by E Xample'], ['Sweaters ... E. Xample']]]);
  assert.deepEqual(await find(['n/a']), []);
  const [food] = (await good('search_fda_recalls', { match: ['Example Foods bar'] })).results;
  assert.deepEqual([food.recall_number, food.level, food.written_as], ['F-0002-2099', 'possible', ['Example Foods ... bar']]);
  assert.deepEqual((await good('search_fda_recalls', { match: ['milk'] })).results.map((r) => [r.level, r.written_as]), [['exact', []], ['possible', []]]);
  assert.equal((await good('search_fda_recalls', { product: 'drug', match: ['examplomycin'] })).results[0].level, 'possible');
});
test('a company with its legal form finds its recalls, in one item and in both searches', async () => {
  const d = await good('check_products', { items: ['Quillmark Trading Inc', 'Quillmark Trading LLC', 'Quillmark Inc', 'space heater'] });
  assert.deepEqual(d.results.map((r) => [r.status, r.recalls_found, r.recalls[0]?.recall_number, r.recalls[0]?.matched_text]), [['possible_match', 1, '27004', 'Quillmark Trading, Inc.'], ['possible_match', 1, '27004', 'Quillmark Trading, Inc.'], ['no_match', 0, undefined, undefined], ['match', 1, '27001', 'Space Heaters']]);
  // The same name with another legal form can be somebody else. The same form needs no such note.
  assert.match(d.note, /"Quillmark Trading LLC" and "Quillmark Trading, Inc\." can be different companies/); assert.doesNotMatch(d.note, /"Quillmark Trading Inc" and/);
  const s = await good('search_consumer_product_recalls', { match: ['Quillmark Trading LLC', 'knit'], days: 365 });
  assert.deepEqual(s.results.map((r) => [r.recall_number, r.level, r.matched, r.written_as]), [['27004', 'exact', ['knit', 'Quillmark Trading LLC'], ['Quillmark Trading, Inc.']]]);
  assert.match(s.note, /can be different companies/); assert.doesNotMatch((await good('search_consumer_product_recalls', { match: ['Quillmark Trading Inc'], days: 365 })).note, /different companies/);
});
test('an item that is found as a name and as a company counts once, with the stronger level', async () => {
  const day = (i) => isoDate(new Date(Date.now() - i * 864e5).toISOString()).replaceAll('-', '');
  const rows = [{ recall_number: 'F-1', report_date: day(1), product_description: 'Tea', recalling_firm: 'Oakmere Foods, Inc.' }, { recall_number: 'F-2', report_date: day(9), product_description: 'Oakmere Foods Inc tea', recalling_firm: 'Oakmere Foods, Inc.' },
    { recall_number: 'F-3', report_date: day(20), product_description: 'Cake', recalling_firm: 'Fernway', reason_for_recall: 'Contains tea of Oakmere Foods Inc' }];
  use({ fetchImpl: async () => new Response(JSON.stringify({ meta: { results: { total: rows.length } }, results: rows })) });
  const [r] = (await good('check_products', { items: ['Oakmere Foods Inc'], sources: ['food'] })).results;
  assert.deepEqual([r.status, r.recalls_found, r.recalls.map((x) => [x.recall_number, x.level])], ['match', 3, [['F-2', 'exact'], ['F-1', 'possible'], ['F-3', 'possible']]]);
  assert.deepEqual((await good('search_fda_recalls', { match: ['Oakmere Foods Inc'] })).results.map((x) => [x.recall_number, x.level, x.written_as]), [['F-1', 'possible', ['Oakmere Foods, Inc.']], ['F-2', 'exact', []], ['F-3', 'exact', []]]);
});
test('a company with a product behind it finds only that product, in one item and in both searches', async () => {
  const d = await good('check_products', { items: ['Quillmark Trading Inc sweater', 'Quillmark Trading Inc lamp', 'Quillmark Trading, Inc. - sweaters'], sources: ['consumer'] });
  assert.deepEqual(d.results.map((r) => [r.status, r.recalls_found, r.recalls[0]?.recall_number, r.recalls[0]?.matched_text]), [['possible_match', 1, '27004', 'Quillmark Trading, Inc. ... Sweaters'], ['no_match', 0, undefined, undefined], ['possible_match', 1, '27004', 'Quillmark Trading, Inc. ... Sweaters']]);
  const s = await good('search_consumer_product_recalls', { match: ['Quillmark Trading Inc sweater'], days: 365 });
  assert.deepEqual(s.results.map((r) => [r.recall_number, r.level, r.written_as]), [['27004', 'possible', ['Quillmark Trading, Inc. ... Sweaters']]]);
});
test('two names of one company: either one is enough, and a product behind them leaves out the others', async () => {
  const day = (i) => isoDate(new Date(Date.now() - i * 864e5).toISOString()).replaceAll('-', '');
  const row = (n, firm, text) => ({ recall_number: `F-${n}`, report_date: day(n), product_description: text, recalling_firm: firm, reason_for_recall: 'Test reason' });
  const rows = [row(1, 'Oakmere Foods, Inc. dba Fernway', 'Oat bran'), row(2, 'Oakmere Foods, Inc., dba Fernway', 'Rye crackers'), row(3, 'Fernway', 'Oat bran, 1 lb'), row(4, 'Hillcrest Foods', 'Oat bran')];
  use({ fetchImpl: async () => new Response(JSON.stringify({ meta: { results: { total: rows.length } }, results: rows })) });
  const found = async (items) => (await good('check_products', { items, sources: ['food'] })).results.map((r) => r.recalls.map((x) => x.recall_number).join());
  const own = 'F-1,F-2,F-3'; const bran = 'F-1,F-3';
  assert.deepEqual(await found(['Oakmere Foods Inc dba Fernway', 'Oakmere Foods Inc d.b.a. Fernway', 'Oakmere Foods Inc doing business as Fernway', 'Somebody Else LLC dba Fernway']), [own, own, own, own]);
  // Up to 0.3.0 a company with "dba" in front of a product gave every recall of that company.
  assert.deepEqual(await found(['Oakmere Foods Inc dba Fernway oat bran', 'Oakmere Foods Inc d/b/a Fernway zebra']), [bran, '']);
  assert.deepEqual((await good('search_fda_recalls', { match: ['Oakmere Foods Inc dba Fernway oat bran'] })).results.map((r) => r.recall_number), ['F-1', 'F-3']);
});
test('a country behind the legal form: the same one or none is the same company, another one is said', async () => {
  const day = isoDate(new Date(Date.now() - 864e5).toISOString()).replaceAll('-', '');
  use({ fetchImpl: async () => new Response(JSON.stringify({ meta: { results: { total: 1 } }, results: [{ recall_number: 'D-1', report_date: day, product_description: 'Tablets', recalling_firm: 'Oakmere Pharma Inc., USA', reason_for_recall: 'Test reason' }] })) });
  const ask = async (item) => { const d = await good('check_products', { items: [item], sources: ['drug'] }); return [d.results[0].recalls_found, /the legal form or the country is not the same/.test(d.note)]; };
  assert.deepEqual(await ask('Oakmere Pharma Inc USA'), [1, false]); assert.deepEqual(await ask('Oakmere Pharma Inc'), [1, false]); assert.deepEqual(await ask('Oakmere Pharma Inc India'), [1, true]);
});
test('one odd item never stops the answer for the others', async () => {
  const odd = ['n/a', '-', 'Inc', 'dba', 'dba Fernway', 'Inc dba Inc', 'd.b.a.', '081131328947', '난방기', '., dba ,.', 'Co Ltd dba 7'];
  for (const x of odd) for (const items of [[x, 'space heater'], ['space heater', x, 'Quillmark Trading Inc dba Zzqx sweater']]) {
    const d = await good('check_products', { items });
    assert.equal(d.results.find((r) => r.item === 'space heater').status, 'match', x); assert.equal(d.results.length, items.length);
    if (items.length === 3) assert.equal(d.results[2].recalls[0]?.recall_number, '27004', x);
  }
  for (const x of odd) { await good('search_consumer_product_recalls', { match: [x, 'heater'] }); await good('search_fda_recalls', { match: [x, 'milk'] }); }
});
test('one entry with several names: each of them is found, alone and with the product', async () => {
  const day = (i) => new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
  const row = (n, product, firm) => ({ RecallID: n, RecallNumber: String(n), RecallDate: `${day(n - 100)}T00:00:00`, LastPublishDate: `${day(n - 100)}T00:00:00`, Title: 'Lamps and Shirts Recalled Due to Fire Hazard', Description: '', URL: 'https://www.cpsc.gov/x', Products: [{ Name: product }], Importers: [], Manufacturers: [], Distributors: [{ Name: firm }], ProductUPCs: [], Hazards: [], Remedies: [], RemedyOptions: [] });
  const rows = [row(101, 'Lamps', 'Oakmereyouxiangongsi (Oakmere Trading Co., Ltd.), dba Fernway, of China'), row(102, 'Shirts', 'Juniper Goods Co., Ltd., of China and Marlbrook Home Trading Co., Ltd., dba Zelkova, of China'), row(103, 'Lamps', 'Hollins LLC, dba Tamarack, Larkspur and Birchline, of Dayton, Ohio'), row(104, 'Shirts', 'Kestrel LLC, of Dayton, Ohio, dba Windrose')];
  use({ fetchImpl: async () => new Response(JSON.stringify(rows)) });
  const ask = async (item) => { const d = await good('check_products', { items: [item], sources: ['consumer'], days: 60 }); return [d.results[0].status, d.results[0].recalls.map((x) => x.recall_number).join()]; };
  for (const [item, id] of [['Oakmere Trading Co Ltd', 101], ['Oakmere Trading Co Ltd lamp', 101], ['Oakmere Trading Co Ltd dba Fernway', 101], ['Oakmereyouxiangongsi dba Fernway lamp', 101], ['Juniper Goods Co Ltd', 102], ['Marlbrook Home Trading Co Ltd', 102], ['Juniper Goods Co Ltd dba Zelkova', 102], ['Hollins LLC dba Larkspur', 103], ['Hollins LLC dba Larkspur lamp', 103], ['Kestrel LLC dba Windrose', 104], ['Kestrel LLC, of Dayton, Ohio, dba Windrose', 104]]) assert.deepEqual(await ask(item), ['possible_match', String(id)], item);
  for (const item of ['Hollins LLC dba Larkspur zebra', 'Larkspur Trading Inc', 'Juniper Goods Inc zebra', 'China Inc']) assert.deepEqual(await ask(item), ['no_match', ''], item);
  assert.deepEqual(await ask('Marlbrook Home Trading Co., Ltd. table lamp'), ['not_checked', ''], '7 words, and the company has a recall');
});
test('more than 6 words with a company in front: "no match" only when no recall names the company', async () => {
  const ask = async (item) => { const d = await good('check_products', { items: [item], sources: ['consumer'] }); return [d.results[0].status, /but not with this product \(27004\)/.test(d.note), d.not_checked.length]; };
  assert.deepEqual(await ask('Zelkova Widget Trading Co., Ltd. dba Fernway lamp'), ['no_match', false, 0]);
  assert.deepEqual(await ask('Zelkova Widget Goods Trading Company Inc table lamp'), ['no_match', false, 0]);
  // The company has a recall, so the product may only have another name.
  assert.deepEqual(await ask('Quillmark Trading Inc lamp'), ['no_match', true, 0]);
  assert.deepEqual(await ask('Quillmark Trading, Inc. tall white table lamp'), ['not_checked', true, 1]);
  // Not clear where the company ends, or too many words behind it.
  for (const item of ['Zelkova Limited Edition Holiday doll with blue dress', 'Zelkova Goods LP record player with two speakers', 'Zelkova & Co. LLC Zelkova & Co. LLC youth shirt', 'Zelkova Widget Trading Inc large white wood lamp stand', 'Portable white wool blanket by Quillmark Trading Inc lamp', 'Portable white wool blanket Quillmark Trading Inc dba Zelkova']) assert.deepEqual(await ask(item), ['not_checked', false, 1], item);
});
test('a long name that ends in a legal form is still "not checked" when nothing is found', async () => {
  const d = await good('check_products', { items: ['Example Portable Electric Space Heater White Inc'], sources: ['consumer'] });
  assert.equal(d.results[0].status, 'not_checked'); assert.equal(d.not_checked.length, 1);
});
test('recalls without a number, or with "N/A", are separate recalls and no link is made up', async () => {
  const day = (i) => isoDate(new Date(Date.now() - i * 864e5).toISOString()).replaceAll('-', '');
  const rows = [['N/A', 'Adult Bed Rails', 'Alpha, Inc.'], ['N/A', 'Plain tea', 'Beta Foods, LLC'], ['', 'Black tea', 'Gamma'], ['F-1', 'Green tea', 'Delta'], ['N/A', 'Plain tea', 'Beta Foods, LLC']].map(([recall_number, product_description, recalling_firm], i) => ({ recall_number, product_description, recalling_firm, report_date: day(i === 4 ? 1 : i) }));
  use({ fetchImpl: async () => new Response(JSON.stringify({ meta: { results: { total: rows.length } }, results: rows })) });
  const tea = await good('search_fda_recalls', { match: ['tea'] });
  assert.deepEqual([tea.total, tea.results.map((r) => [r.recall_number, r.firm])], [3, [[null, 'Beta Foods, LLC'], [null, 'Gamma'], ['F-1', 'Delta']]]); // the last row is the second one again
  // Each word stays with its own record.
  assert.deepEqual((await good('search_fda_recalls', { match: ['bedrails', 'Beta Foods LLC'] })).results.map((r) => [r.firm, r.matched, r.written_as]), [['Alpha, Inc.', ['bedrails'], ['Bed Rails']], ['Beta Foods, LLC', ['Beta Foods LLC'], ['Beta Foods, LLC']]]);
  const [r] = (await good('check_products', { items: ['tea'], sources: ['food'] })).results;
  assert.equal(r.recalls_found, 3); assert.deepEqual(r.recalls.map((x) => [x.recall_number, Boolean(x.url)]), [[null, false], [null, false], ['F-1', true]]);
});
test('a barcode is looked up in a device recall with a million serial numbers', async () => {
  // One string of digits and spaces, as real device recalls have it. Before, the pattern for the digits ran out of memory.
  const code_info = `${Array.from({ length: 1_000_000 }, (_, i) => 10_000_000 + i * 7).join(' ')} 081131328947`;
  const rows = [{ recall_number: 'Z-1', report_date: isoDate(new Date().toISOString()).replaceAll('-', ''), product_description: 'Infusion pump', recalling_firm: 'Example', code_info }];
  use({ fetchImpl: async () => new Response(JSON.stringify({ meta: { results: { total: 1 } }, results: rows })) });
  const d = await good('check_products', { items: ['infusion pump', '081131328947', '036000291452'], sources: ['device'] });
  assert.deepEqual(d.results.map((r) => r.status), ['match', 'match', 'no_match']);
  assert.equal((await good('search_fda_recalls', { product: 'device', match: ['081131328947'] })).total, 1);
});
test('a record that CPSC sent with the title of another recall is marked', async () => {
  const [r] = (await good('search_consumer_product_recalls', { match: ['plush rabbits', 'pool'], days: 365 })).results;
  assert.equal(r.recall_number, '27006'); assert.match(r.title_note, /title of another recall/);
  assert.equal((await good('check_products', { items: ['plush rabbit'] })).results[0].status, 'possible_match');
  assert.equal((await good('search_consumer_product_recalls', {})).results[0].title_note, null);
});
test('a list that is not complete is a fault, not an answer', async () => {
  mock.state.missing = 3;
  assert.match((await good('check_products', { items: ['garden hose'], sources: ['consumer', 'food'] })).not_checked[0], /^FDA food: openFDA food sent 2 of 5 reports\.$/);
  await bad('search_fda_recalls', {}, /sent 2 of 5 reports.*not a "no results" answer/);
  mock.state.missing = 0; resetNet(); use();
  mock.state.empty.add('api.fda.gov').add('www.saferproducts.gov');
  await bad('search_fda_recalls', {}, /empty list, which cannot be right for 90 days/); await bad('search_consumer_product_recalls', {}, /empty list/);
  assert.equal((await good('search_fda_recalls', { days: 30 })).total, 0); assert.equal((await good('search_consumer_product_recalls', { days: 30 })).total, 0);
});
test('every recall counts once, all are counted, the newest come first', async () => {
  const day = (i) => isoDate(new Date(Date.now() - i * 864e5).toISOString());
  const rows = [3, 1, 7, 5, 2, 4, 6].map((i) => ({ recall_number: `F-${i}`, report_date: day(i).replaceAll('-', ''), product_description: `${'tuvwxyz'[i - 1]} Bed Rails` }));
  use({ fetchImpl: async () => new Response(JSON.stringify({ meta: { results: { total: 9 } }, results: [...rows, rows[0], rows[1]] })) });
  const [r] = (await good('check_products', { items: ['bedrails'], sources: ['food'] })).results;
  assert.deepEqual([r.recalls_found, r.recalls.map((x) => x.recall_number)], [7, ['F-1', 'F-2', 'F-3', 'F-4', 'F-5']]);
  const d = await good('search_fda_recalls', { match: ['bedrails'], limit: 3 });
  assert.deepEqual([d.total, d.results.map((x) => x.recall_number)], [7, ['F-1', 'F-2', 'F-3']]);
});
test('more than 1,000 FDA reports are read page by page', async () => {
  const one = (i) => ({ recall_number: `F-${i}`, report_date: '20990101', product_description: i === 2100 ? 'Garden hose tea' : 'Tea' });
  const all = Array.from({ length: 2101 }, (_, i) => one(i)); const skips = [];
  use({ fetchImpl: async (u) => { const skip = Number(new URL(u).searchParams.get('skip')); skips.push(skip); return new Response(JSON.stringify({ meta: { results: { total: all.length } }, results: all.slice(skip, skip + 1000) })); } });
  assert.deepEqual((await good('search_fda_recalls', { match: ['garden hose'] })).results.map((r) => r.recall_number), ['F-2100']);
  assert.deepEqual(skips, [0, 1000, 2000]);
});
test('check_products: a source that fails turns "no match" into "not checked"', async () => {
  mock.state.down.add('api.fda.gov');
  const d = await good('check_products', { items: ['space heater', 'garden hose'] });
  assert.deepEqual(d.results.map((r) => r.status), ['match', 'not_checked']);
  assert.equal(d.not_checked.length, 2); assert.match(d.not_checked[0], /^FDA food: openFDA food answered with error 500/);
  mock.state.down.add('www.saferproducts.gov');
  await bad('check_products', { items: ['garden hose'], days: 30 }, /Nothing was checked. CPSC answered with error 500\..*not a "no results" answer/);
});
test('check_products reads each source once for the whole list, and not again for the next list', async () => {
  await good('check_products', { items: ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8', 'i9', 'j10'] });
  assert.equal(mock.seen.length, 5); // CPSC in three parts of up to 180 days
  await good('check_products', { items: ['space heater'] });
  assert.equal(mock.seen.length, 5);
  const parts = mock.seen.filter((r) => r.host === 'www.saferproducts.gov').map((r) => [r.params.get('RecallDateStart'), r.params.get('RecallDateEnd')]).sort();
  const next = (d) => isoDate(new Date(Date.parse(d) + 864e5).toISOString());
  assert.deepEqual(parts.slice(1).map((p) => p[0]), parts.slice(0, -1).map((p) => next(p[1]))); // no day is left out or asked twice
  assert.equal(Date.parse(parts.at(-1)[1]) - Date.parse(parts[0][0]), 365 * 864e5);
});
test('check_products: spellings that the matching treats as one are one item, none is lost', async () => {
  const d = await good('check_products', { items: ['Space Heater', 'space heater', 'Spáce heater'], sources: ['consumer'] });
  assert.deepEqual(d.results.map((r) => [r.item, r.status]), [['Space Heater', 'match']]);
});
test('check_products tells the user when a name is too long to match', async () => {
  const long = await good('check_products', { items: ['Example Portable Electric Space Heater 1500W White'], sources: ['consumer'] });
  assert.equal(long.results[0].status, 'not_checked'); assert.match(long.not_checked[0], /^"Example Portable.*Ask again with the brand and the product only\.$/);
  const five = await good('check_products', { items: ['Example Portable Electric Room Fan'], sources: ['consumer'] });
  assert.equal(five.results[0].status, 'no_match'); assert.match(five.note, /Try 1 to 3 words for "Example Portable/);
  assert.doesNotMatch((await good('check_products', { items: ['garden hose', 'E. Xample Recalls Girls Knit'], sources: ['consumer'] })).note, /Try 1 to 3 words/);
});
test('check_products says which items are not product names, and checks the others', async () => {
  const d = await good('check_products', { items: ['n/a', '난방기', 'space heater', 'n/a'], sources: ['consumer'] });
  assert.deepEqual(d.results.map((r) => [r.item, r.status]), [['n/a', 'not_checked'], ['난방기', 'not_checked'], ['space heater', 'match']]);
  assert.match(d.not_checked[0], /^"n\/a": not a product name/); assert.match(d.not_checked[1], /Ask again with the English name/); assert.equal(d.not_checked.length, 2);
  mock.seen.length = 0; resetNet(); use(); await bad('check_products', { items: ['unknown', '-'] }, /None of the items is a product name/); assert.equal(mock.seen.length, 0);
});
test('check_products leaves out decades-old recalls that CPSC only published again', async () => {
  assert.equal((await good('check_products', { items: ['old toy'], sources: ['consumer'] })).results[0].status, 'no_match');
});
test('check_products without FDA does not credit the FDA', async () => {
  const d = await good('check_products', { items: ['toy'], sources: ['consumer'] });
  assert.doesNotMatch(d.source + d.note, /FDA/);
});

test('consumer recalls: "announced" leaves out old recalls that were published again', async () => {
  const a = await good('search_consumer_product_recalls', {});
  assert.deepEqual(a.results.map((r) => r.recall_number), ['27001', '27002']);
  assert.deepEqual([a.results[0].announced, a.results[0].hazards], [isoDate(new Date(Date.now() - 5 * 864e5).toISOString()), ['Fire']]);
  const u = await good('search_consumer_product_recalls', { by: 'updated', match: ['toy'] });
  assert.deepEqual(u.results.map((r) => [r.recall_number, r.announced]), [['99097', '1999-04-15']]);
});
test('FDA recalls: rows, dates, shortened text, credit and limits, with and without rows', async () => {
  const d = await good('search_fda_recalls', { match: ['peanut'] });
  assert.equal(d.total, 1); assert.match(d.results[0].report_date, /^\d{4}-\d\d-\d\d$/); assert.equal(d.results[0].product.length, 603);
  for (const r of [d, await good('search_fda_recalls', { product: 'device', days: 30 })]) {
    assert.equal(r.source, 'Data provided by the U.S. Food and Drug Administration (https://open.fda.gov)');
    assert.match(r.note, /Not for emergency or public alerts, and not for tracking whether a recall has ended.*not an FDA endorsement/);
  }
  assert.equal(mock.seen[0].raw.includes('+TO+'), true);
});
test('FDA: only NOT_FOUND is an empty result, any other 404 is a fault', async () => {
  assert.equal((await good('search_fda_recalls', { product: 'device', days: 30 })).total, 0);
  resetNet(); use({ fetchImpl: async () => new Response('<html>gone</html>', { status: 404 }) });
  await bad('search_fda_recalls', { product: 'device' }, /openFDA device answered with error 502.*not a "no results" answer/);
});
test('the openFDA key goes only to openFDA and is never shown', async () => {
  use({ fdaKey: 'SECRET1' });
  await good('check_products', { items: ['peanut'], sources: ['consumer', 'food'] });
  for (const r of mock.seen) assert.equal(r.params.get('api_key'), r.host === 'api.fda.gov' ? 'SECRET1' : null);
  mock.state.down.add('api.fda.gov');
  assert.doesNotMatch(await bad('search_fda_recalls', { days: 7 }), /SECRET1/);
});
test('vehicles: newest first, ISO dates, a name without an answer is "not checked"', async () => {
  const d = await good('check_vehicle_recalls', { vehicles: [{ make: 'honda', model: 'accord', year: 2020 }, { make: 'honda', model: 'accord sport', year: 2020 }, { make: 'honda', model: 'none', year: 2020 }] });
  assert.deepEqual(d.results.map((r) => r.campaign), ['accord2', 'accord1']); assert.match(d.results[0].report_date, /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual([d.results[0].park_it, d.results[0].park_outside], [false, true]);
  assert.equal(d.not_checked.length, 1); assert.equal(d.not_checked[0], '2020 honda accord sport: NHTSA returned nothing under this name. Either there are no recalls or NHTSA uses another name. It has recalls under similar names: ACCORD (2). If one is the vehicle, ask again with that name.');
  assert.doesNotMatch(JSON.stringify(d), /does not know/);
});
const car = (make, model, year) => ({ make, model, year }); const cars = (...vehicles) => good('check_vehicle_recalls', { vehicles });
const asked = () => mock.seen.map((r) => r.params.get('model') ?? 'list');
test('vehicles: a name written with other hyphens or spaces finds its recalls', async () => {
  for (const model of ['f150', 'F 150', 'f-150']) { const d = await cars(car('ford', model, 2020)); assert.deepEqual([d.results.map((r) => [r.vehicle, r.campaign]), d.not_checked], [[['2020 FORD F-150', '20V001000']], []], model); }
});
test('vehicles: nothing under the plain name, recalls under the hybrid name: an answer that says so, not an error and not "no recalls"', async () => {
  const d = await cars(car('toyota', 'camry', 2025)); assert.deepEqual([d.total, d.results], [0, []]);
  assert.match(d.not_checked[0], /^2025 toyota camry: NHTSA returned nothing under this name\. Either there are no recalls or .* similar names: CAMRY HYBRID \(6\)\./); assert.match(d.note, /An empty list does not show that there is no recall/);
  assert.equal((await cars(car('toyota', 'camry hybrid', 2025))).total, 6);
  assert.match((await cars(car('toyota', 'zzqx', 2025))).not_checked[0], /No similar name with recalls was found\. Try the base model name/);
});
test('vehicles: recalls that NHTSA has only under a hybrid or plug-in name stand in the note, not in the list', async () => {
  for (const [v, own, want] of [[car('ford', 'escape', 2020), 2, '2020 FORD ESCAPE PHEV (25V789000)'], [car('jeep', 'wrangler', 2021), 2, '2021 JEEP WRANGLER 4XE (24V720000); 2021 JEEP WRANGLER PHEV (21V949000)'], [car('toyota', 'rav4', 2022), 1, '2022 TOYOTA RAV4 HYBRID (22V239000); 2022 TOYOTA RAV4 PRIME (22V239000, 23V478000)']]) {
    const d = await cars(v); assert.equal(d.total, own); assert.deepEqual(d.not_checked, []); assert.ok(d.note.includes(` NOT IN THE LIST: NHTSA has more recalls under hybrid or plug-in names: ${want}. If one is the vehicle, ask again with that name.`), d.note);
  }
  const plain = await cars(car('honda', 'accord', 2020)); assert.doesNotMatch(plain.note, /hybrid|undefined|\b0\b/i);
  const both = await cars(car('ford', 'escape', 2020), car('ford', 'Escape PHEV', 2020)); assert.equal(both.total, 3); assert.doesNotMatch(both.note, /hybrid/i);
});
test('vehicles: the brake recall of a Volvo plug-in, which NHTSA has under XC90PHEV only, and FUSION ENERGI', async () => {
  const d = await cars(car('volvo', 'xc90', 2022), car('ford', 'fusion', 2019)); assert.equal(d.total, 5); assert.ok(d.note.includes('under hybrid or plug-in names: 2022 VOLVO XC90PHEV (25V392000); 2019 FORD FUSION ENERGI (19V099000). If one is'), d.note); assert.deepEqual(d.not_checked, []);
  const own = await cars(car('volvo', 'XC90 PHEV', 2022)); assert.deepEqual(own.results.map((r) => [r.vehicle, r.campaign]), [['2022 VOLVO XC90PHEV', '25V392000']]); assert.match(own.note, /under the plain name of a hybrid or electric vehicle: 2022 VOLVO XC90 \(22V793000, /);
  assert.match((await cars(car('volvo', 'XC90 T8 Recharge', 2022))).not_checked[0], /similar names: XC90 \(4\), XC90PHEV \(1\)\./);
});
test('vehicles: when the other names cannot be looked up, the recalls are still there and the answer says what is missing', async () => {
  mock.state.noModels.add('ford'); mock.state.noModels.add('toyota');
  const d = await cars(car('ford', 'escape', 2020), car('toyota', 'camry', 2025)); assert.equal(d.total, 2); assert.match(d.note, /Hybrid, plug-in and plain names were not looked up for 1 vehicle\./); assert.match(d.not_checked[0], /Similar names were not looked up\./);
});
test('vehicles: after 20 seconds only the vehicles themselves are asked', async () => {
  let clock = 0; use({ now: () => clock, sleep: async (ms) => { clock += ms; }, fetchImpl: async (...a) => { clock += 9000; return fetch(...a); } });
  const d = await cars(car('ford', 'escape', 2020), car('jeep', 'wrangler', 2021), car('toyota', 'camry', 2025), car('honda', 'accord', 2020)); assert.deepEqual(asked(), ['escape', 'list', 'ESCAPE HYBRID', 'wrangler', 'camry', 'accord']); assert.match(d.not_checked[0], /Similar names were not looked up/);
  assert.equal(d.total, 6); assert.match(d.note, /not looked up for 3 vehicles\./);
});
const MB = 'mercedes-benz';
test('vehicles: Mercedes-Benz has one car under two spellings, and both are in the list', async () => {
  for (const [make, model] of [[MB, 'GLE350'], [MB, 'gle 350'], ['Mercedes', 'GLE-350'], ['mercedes benz', 'gle 350']]) {
    const d = await cars(car(make, model, 2022)); assert.deepEqual([d.total, d.not_checked], [7, []], model);
    for (const n of ['22V936000', '23V880000']) assert.ok(d.results.some((r) => r.campaign === n), `${model} ${n}`);
    assert.match(d.note, / NHTSA has recalls of one vehicle under "GLE ?350" and "GLE ?350"\. The list has both\./);
  }
  const amg = await cars(car(MB, 'amg gle 53', 2022)); assert.deepEqual([amg.total, amg.results[0].vehicle], [8, '2022 MERCEDES-BENZ AMG GLE53']); assert.doesNotMatch(amg.note, /one vehicle under/);
  assert.equal((await cars(car(MB, 'glb250', 2022))).results[0].vehicle, '2022 MERCEDES-BENZ GLB 250');
  const two = await cars(car(MB, 'gle350', 2022), car(MB, 'glb250', 2022), car('volvo', 'xc90', 2022)); assert.equal(two.note.match(/one vehicle under/g).length, 1);
  assert.doesNotMatch((await cars(car(MB, 'glb250', 2022), car(MB, 'amg gle 53', 2022))).note, /one vehicle under/);
});
test('vehicles: when one of the two spellings gets no answer, the other half is not shown as the whole', async () => {
  use({ fetchImpl: async (u, o) => (/model=GLE\+350/i.test(String(u)) ? new Response('<html>', { status: 200 }) : fetch(u, o)) });
  const d = await cars(car(MB, 'gle350', 2022), car('honda', 'accord', 2020)); assert.ok(d.results.every((r) => r.vehicle.includes('HONDA'))); assert.equal(d.not_checked.length, 1); assert.match(d.not_checked[0], /gle350: NHTSA sent a page that is not data\. Try again later\./);
});
test('vehicles: GLE and 3 Series are not names of NHTSA, the numbers are', async () => {
  const gle = (await cars(car(MB, 'GLE', 2022))).not_checked[0]; assert.match(gle, /similar names: GLE350 \(7\), GLE 450 \(1\), AMG GLE53 \(8\)\. If one is the vehicle, ask again with that name\.$/);
  assert.match((await cars(car('bmw', '3 series', 2022))).not_checked[0], /similar names: 330I \(1\)\./);
  // Nothing found at all: the advice must not send the user to a name that NHTSA does not have either.
  for (const [make, model, want] of [[MB, 'SLX', /with its number: try "GLE 350"/], ['mercedes', 'SLX 9 4MATIC', /with its number: try "GLE 350"/], ['bmw', '5 Series', /model number: try "330i"/], ['bmw', '530i xDrive', /model number: try "330i"/], ['bmw', 'X5', /base model name without a trim level/], ['toyota', '3 series', /base model name without a trim level/]]) {
    const [line] = (await cars(car(make, model, 2001))).not_checked; assert.match(line, /No similar name with recalls was found\. /, model); assert.match(line, want, model); if (!String(want).includes('base')) assert.doesNotMatch(line, /base model/);
  }
});
test('vehicles: a hybrid name leads to the recalls that NHTSA has only under the plain name', async () => {
  const d = await cars(car('jeep', 'grand cherokee 4xe', 2025)); assert.equal(d.total, 1); assert.deepEqual(d.not_checked, []);
  assert.ok(d.note.includes(' NOT IN THE LIST: NHTSA has more recalls under the plain name of a hybrid or electric vehicle: 2025 JEEP GRAND CHEROKEE (25V741000, 25V576000, 26V001000, 26V002000). Some of them can cover the hybrid or electric version too. Ask again with that name as well.'), d.note);
  assert.doesNotMatch(d.note, /under hybrid or plug-in names|looked up/);
  assert.doesNotMatch((await cars(car('jeep', 'grand cherokee 4xe', 2025), car('jeep', 'grand cherokee', 2025))).note, /NOT IN THE LIST/);
});
test('vehicles: when the time is over, the names that were found until then are still given', async () => {
  let clock = 0; const slow = (ms) => use({ now: () => clock, sleep: async (x) => { clock += x; }, fetchImpl: async (...a) => { clock += ms; return fetch(...a); } });
  slow(3500); let d = await cars(car(MB, 'gle', 2022)); assert.match(d.not_checked[0], /similar names: GLE350 \(7\)\. If one is the vehicle, ask again with that name\. There was no time to look up all similar names\.$/);
  resetNet(); clock = 0; slow(7500); d = await cars(car('toyota', 'rav4', 2022)); assert.equal(d.total, 1); assert.match(d.note, /RAV4 HYBRID \(22V239000\)\. If one is.* Hybrid, plug-in and plain names were not all looked up for 1 vehicle\./); assert.doesNotMatch(d.note, /RAV4 PRIME/);
  resetNet(); clock = 0; slow(11000); d = await cars(car(MB, 'gle', 2022)); assert.match(d.not_checked[0], /Similar names were not looked up\. NHTSA files Mercedes-Benz recalls/);
});
test('vehicles: the same name is asked once in a minute, and Mercedes-Benz under one name of the make', async () => {
  let clock = 0; use({ now: () => clock }); const d = await cars(car('mercedesbenz', 'gle 350 4matic', 2022)); assert.match(d.not_checked[0], /similar names: GLE ?350 \(7\)/i);
  const sent = mock.seen.filter((r) => r.params.has('model')).map((r) => `${r.params.get('make')}|${r.params.get('model')}`.toLowerCase()); assert.ok(sent.length > 5); assert.deepEqual(sent.filter((x) => !x.startsWith('mercedes-benz|')), []);
  assert.equal(new Set(sent).size, sent.length); mock.seen.length = 0;
  assert.deepEqual(await cars(car('mercedesbenz', 'gle 350 4matic', 2022)), d); /* "nothing" must not come back as an empty list */ assert.equal(mock.seen.filter((r) => r.params.has('model')).length, 0);
  clock += 60_000; await cars(car('mercedesbenz', 'gle 350 4matic', 2022)); assert.ok(mock.seen.filter((r) => r.params.has('model')).length > 5);
  mock.seen.length = 0; mock.state.down.add('api.nhtsa.gov'); for (const _ of [1, 2]) await bad('check_vehicle_recalls', { vehicles: [car('kia', 'rio', 2020)] }, /error 500/); assert.equal(mock.seen.length, 6); // a fault is asked again
});
test('vehicles: an error only when nothing was checked', async () => {
  await bad('check_vehicle_recalls', { vehicles: [car('-', '-', 2020)] }, /^Nothing was checked\. Give a make and a model/); assert.equal(mock.seen.length, 0);
  mock.state.html.add('api.nhtsa.gov'); await bad('check_vehicle_recalls', { vehicles: [car('honda', 'accord', 2020), car('Honda', 'accord', 2020)] }, /^Nothing was checked\. 2020 honda accord: NHTSA sent a page that is not data\. Try again later\. This does not mean there is no recall/); mock.state.html.clear();
  use({ fetchImpl: async (u, o) => (String(u).includes('model=accord') ? new Response('<html>', { status: 200 }) : fetch(u, o)) });
  const d = await cars(car('honda', 'none', 2020), car('honda', 'accord', 2020)); assert.equal(d.total, 0); assert.match(d.not_checked[0], /accord: NHTSA sent a page that is not data/); // the first one was answered
  use(); assert.match((await cars(car('-', '-', 2020), car('honda', 'accord', 2020))).not_checked[0], /not a make and a model/);
});
test('NHTSA gets at most one request per half second, other sources do not wait', async () => {
  let clock = 1000; const waits = [];
  use({ now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; } });
  await good('check_vehicle_recalls', { vehicles: ['a', 'b', 'c'].map((model) => ({ make: 'honda', model, year: 2020 })) });
  assert.deepEqual(asked(), ['a', 'list', 'A HYBRID', 'b', 'B HYBRID', 'c', 'C HYBRID']); // the list of models once
  assert.deepEqual(waits, Array(6).fill(500));
  await good('search_consumer_product_recalls', {}); assert.equal(waits.length, 6);
});
test('answers are kept for 15 minutes, faults are not kept', async () => {
  const dated = () => mock.seen.filter((r) => r.raw.includes('Date')).length; // the search by date, not the complete list after a fault
  let clock = 0; use({ now: () => clock });
  mock.state.down.add('www.saferproducts.gov'); await bad('search_consumer_product_recalls', {}); mock.state.down.clear();
  await good('search_consumer_product_recalls', {}); await good('search_consumer_product_recalls', { match: ['toy'] });
  assert.equal(dated(), 2);
  clock += 14 * 60_000; await good('search_consumer_product_recalls', {}); assert.equal(dated(), 2);
  clock += 60_000; await good('search_consumer_product_recalls', {}); assert.equal(dated(), 3);
});
test('a refusal by another source is not kept', async () => {
  let n = 0; use({ fetchImpl: async () => { n += 1; return new Response('{}', { status: 400 }); } });
  for (const _ of [1, 2]) await bad('search_federal_register', { terms: ['tariff'] }, /error 400/); assert.equal(n, 2);
});
test('vehicles: another make is still asked with a space for its hyphen', async () => { assert.equal((await cars(car('land-rover', 'range rover', 2021))).total, 1); });
test('Federal Register: type names work, any one term is enough, unknown type stops', async () => {
  const d = await good('search_federal_register', { terms: ['tariff', 'steel import'], types: ['Rule', 'PRORULE'], limit: 3 });
  assert.equal(d.total, 12); assert.deepEqual(d.results[0].agencies, ['TEST AGENCY', 'Test Agency']);
  const { params } = mock.seen[0];
  assert.deepEqual(params.getAll('conditions[type][]'), ['RULE', 'PRORULE']); assert.equal(params.get('conditions[term]'), 'tariff | "steel import"'); assert.equal(params.get('per_page'), '3');
  assert.equal((await good('search_federal_register', { terms: ['nomatch'] })).returned, 0);
  await bad('search_federal_register', { types: ['Rule', 'Law'] }, /Not a document type: "Law".*Nothing was searched/); assert.equal(mock.seen.length, 2);
});
test('contracts: new awards only, abbreviations, Defense delay, short words', async () => {
  const d = await good('search_federal_contracts', { terms: ['cyber'], agency: 'DOE', min_amount: 100000 });
  const { filters } = mock.seen[0].body;
  assert.equal(filters.time_period[0].date_type, 'new_awards_only'); assert.deepEqual(filters.agencies, [{ type: 'awarding', tier: 'toptier', name: 'Department of Energy' }]); assert.deepEqual(filters.award_amounts, [{ lower_bound: 100000 }]);
  assert.equal(d.results.length, 2); assert.equal(d.results[0].amount_usd, 250000.5); assert.equal(d.results[0].url, 'https://www.usaspending.gov/award/CONT_AWD_1');
  assert.match(d.note, /read as "Department of Energy"/);
  assert.match((await good('search_federal_contracts', { agency: 'Department of Defense' })).note, /about 90 days after they are signed/);
  await bad('search_federal_contracts', { terms: ['AI'] }, /at least 3 characters/);
  await bad('search_federal_contracts', {}, /at least one of/);
});
// Short names of agencies that pay for contracts and let others sign them. New in 0.3.6; the names were checked against the real API on 2026-12-30.
const PAY_ONLY = {
  CISA: 'Cybersecurity and Infrastructure Security Agency', 'S&T': 'Office of the Under Secretary for Science and Technology', CWMD: 'Countering Weapons of Mass Destruction', 'I&A': 'Office of Intelligence and Analysis', 'DHS Management Directorate': 'Office of the Under Secretary for Management',
  ITA: 'International Trade Administration', BIS: 'Bureau of Industry and Security', BEA: 'Bureau of Economic Analysis', EDA: 'Economic Development Administration', NTIS: 'National Technical Information Service', MBDA: 'Minority Business Development Agency',
  FinCEN: 'Financial Crime Enforcement Network', TTB: 'Alcohol and Tobacco Tax and Trade Bureau', TIGTA: 'Office of the Inspector General for Tax Administration', 'CDFI Fund': 'Community Development Financial Institutions Fund',
  ACL: 'Administration for Community Living', ASPE: 'Office of Assistant Secretary for Planning and Evaluation', OMHA: 'Office of Medicare Hearings and Appeals', NIGC: 'National Indian Gaming Commission', 'Office of Insular Affairs': 'Insular Affairs', CUPCAO: 'Central Utah Project Completion Act Office',
  DCAA: 'Defense Contract Audit Agency', DSCA: 'Defense Security Cooperation Agency', PFPA: 'Pentagon Force Protection Agency', DPAA: 'Defense Prisoner of War/Missing Personnel Office', JCS: 'Organization of the Joint Chiefs of Staff', AAFES: 'Army/Air Force Exchange Service', OLDCC: 'Office of Local Defense Community Cooperation', CAAF: 'U.S. Court of Appeals for the Armed Forces',
};
test('contracts: 29 more agencies are found by their short name as funding_agency', async () => {
  assert.equal(Object.keys(PAY_ONLY).length, 29);
  for (const [short, name] of Object.entries(PAY_ONLY)) {
    mock.seen.length = 0; resetNet(); use();
    const { note } = await good('search_federal_contracts', { funding_agency: short });
    assert.deepEqual(mock.seen[0].body.filters.agencies, [{ type: 'funding', tier: 'subtier', name }], short);
    assert.ok(note.includes(`Agency "${short}" was read as "${name}".`), note);
  }
});
test('contracts: the advice in a note can be followed with the inputs of this server', async () => {
  const names = [...AGENCIES.map((a) => a.name), ...Object.keys(PAY_ONLY), 'Office of Inspector General', 'Office of the Secretary', 'NNSA', 'VHA', 'IES', 'NTIA', 'OSHA', 'NRCS', 'usace', 'Departmnt of Energy'];
  for (const name of new Set(names)) for (const type of ['awarding', 'funding']) {
    const a = findAgency(name, type); const text = [a.notice, a.hint].join(' ');
    assert.doesNotMatch(text, /[a-z]Agency\b|daysBack|excludeIds|awardId|empty/, `${type} ${name}`);
  }
  const inputs = Object.keys(TOOLS.find((t) => t.name === 'search_federal_contracts').inputSchema.properties);
  for (const [agency, name] of [['CISA', PAY_ONLY.CISA], ['OSHA', 'Occupational Safety and Health Administration'], ['NTIA', 'National Telecommunications and Information Administration']]) {
    const { note } = await good('search_federal_contracts', { agency });
    const [, field, value] = note.match(/[Ll]eave agency out and set (\w+) to "([^"]+)"/); assert.ok(inputs.includes(field)); assert.equal(value, name);
    mock.seen.length = 0; resetNet(); use(); await good('search_federal_contracts', { [field]: value });
    assert.deepEqual(mock.seen[0].body.filters.agencies, [{ type: 'funding', tier: 'subtier', name }]);
  }
  for (const args of [{ agency: 'Department of Defense' }, { funding_agency: 'DCAA' }]) {
    const [, field, n] = (await good('search_federal_contracts', args)).note.match(/Set (\w+) to (\d+) or more/); assert.ok(inputs.includes(field)); await good('search_federal_contracts', { ...args, [field]: Number(n) });
  }
  assert.match((await good('search_federal_contracts', { agency: 'Office of Inspector General' })).note, /See awarding_agency in each result/);
  assert.match((await good('search_federal_contracts', { funding_agency: 'Office of Inspector General' })).note, /Open the url of a result to see which one pays/);
  assert.match((await good('search_federal_contracts', { funding_agency: 'NNSA' })).note, /Leave funding_agency out\. Set agency to "Department of Energy" with the keyword "89233"/);
  // Asking for both is no reason for the hint.
  assert.doesNotMatch((await good('search_federal_contracts', { agency: 'NTIA', funding_agency: 'NTIA' })).note, /signs only a small part/);
});
test('contracts: "raise limit" only where it can be raised, and words without a letter', async () => {
  assert.match((await good('search_federal_contracts', { terms: ['many'], limit: 10 })).note, /ones signed last\. Narrow the search or raise limit/);
  const top = await good('search_federal_contracts', { terms: ['many'], limit: 50 }); assert.equal(top.returned, 50); assert.match(top.note, /ones signed last\. Narrow the search to get the others/);
  mock.seen.length = 0;
  for (const args of [{ terms: ['---'] }, { terms: ['...', '---'], agency: 'NASA' }]) assert.doesNotMatch(await bad('search_federal_contracts', args, /terms has only empty entries.*Nothing was searched.*leave terms out/), /Try again later/);
  assert.doesNotMatch(await bad('search_federal_contracts', { recipient: '---' }, /recipient has no letter or digit.*leave recipient out/), /Try again later/);
  assert.equal(mock.seen.length, 0);
  assert.match((await good('search_federal_contracts', { terms: ['cyber', '---'] })).note, /Ignored 1 keyword without a letter or a digit/); assert.deepEqual(mock.seen[0].body.filters.keywords, ['cyber']);
});
test('faults of a source are errors, never empty lists', async () => {
  const calls = [['search_consumer_product_recalls', {}, 'www.saferproducts.gov'], ['search_fda_recalls', {}, 'api.fda.gov'], ['search_federal_register', {}, 'www.federalregister.gov'], ['search_federal_contracts', { terms: ['cyber'] }, 'api.usaspending.gov'], ['check_vehicle_recalls', { vehicles: [{ make: 'a', model: 'b', year: 2020 }] }, 'api.nhtsa.gov']];
  for (const kind of ['down', 'html']) for (const [name, args, host] of calls) {
    mock.state[kind].add(host);
    if (host === 'api.usaspending.gov') { // the published tool waits between its three tries
      const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, Math.min(ms, 1), ...a);
      try { await bad(name, args, /not a "no results" answer/); } finally { globalThis.setTimeout = real; }
    } else await bad(name, args, /not a "no results" answer|does not mean there is no recall/);
    mock.state[kind].clear();
  }
  use({ fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  await bad('search_consumer_product_recalls', {}, /Could not reach CPSC/);
  use({ fetchImpl: async () => { throw new DOMException('x', 'TimeoutError'); } });
  await bad('search_consumer_product_recalls', {}, /CPSC did not answer in time/);
});
test('a connection that breaks is tried once more, a time limit is not', async () => {
  // Only the search by date is counted. The complete list, which is read when it fails, is empty here.
  let n = 0; const flaky = (times, error) => use({ fetchImpl: async (...a) => { if (!String(a[0]).includes('Date')) return fetch(...a); n += 1; if (n <= times) throw error; return fetch(...a); } });
  flaky(1, new TypeError('fetch failed')); assert.equal((await good('search_consumer_product_recalls', {})).total, 2); assert.equal(n, 2);
  n = 0; resetNet(); flaky(2, new TypeError('fetch failed')); await bad('search_consumer_product_recalls', {}, /Could not reach CPSC/); assert.equal(n, 2);
  n = 0; resetNet(); flaky(1, new DOMException('x', 'TimeoutError')); await bad('search_consumer_product_recalls', {}, /did not answer in time/); assert.equal(n, 1);
});
// On December 30, 2026 CPSC answered every search by date with HTTP 200 and one record: "Error retrieving Recalls: ...".
// Up to 0.3.5 that was "no_match" for every product.
const HOST = 'www.saferproducts.gov';
const NOTE = /The search by date of CPSC is failing, so its complete list was read instead\. The newest recall in it is from \d{4}-\d\d-\d\d:/;
const cpscAsked = () => mock.seen.filter((r) => r.host === HOST).map((r) => (r.raw.includes('Date') ? 'date' : 'all'));
test('the error record of CPSC is a fault, never a recall and never "no match"', async () => {
  mock.state.cpscFault.add(HOST);
  for (const args of [{}, { match: ['heater'] }, { match: ['zzz'] }, { by: 'updated' }]) await bad('search_consumer_product_recalls', args, /CPSC answered with an error instead of recalls\. This is not a "no results" answer/);
  await bad('check_products', { items: ['zzz'], sources: ['consumer'] }, /Nothing was checked. CPSC answered with an error/);
  const d = await good('check_products', { items: ['zzz', 'peanut butter'] });
  assert.deepEqual(d.results.map((r) => r.status), ['not_checked', 'match']);
  assert.deepEqual(d.not_checked, ['CPSC: CPSC answered with an error instead of recalls.']);
});
test('the error record is not kept: the next question asks again', async () => {
  mock.state.cpscFault.add(HOST); await bad('search_consumer_product_recalls', {});
  mock.state.cpscFault.clear(); const d = await good('search_consumer_product_recalls', {});
  assert.equal(d.total, 2); assert.doesNotMatch(d.note, NOTE);
});
test('when the search by date fails, the complete list gives the same recalls', async () => {
  const questions = [['search_consumer_product_recalls', {}], ['search_consumer_product_recalls', { days: 365, limit: 50 }], ['search_consumer_product_recalls', { by: 'updated', limit: 50 }], ['search_consumer_product_recalls', { days: 1 }],
    ['search_consumer_product_recalls', { days: 365, match: ['heater', 'E Xample sweater'] }], ['check_products', { items: ['heater', 'car seat', 'zzz'], sources: ['consumer'] }], ['check_products', { items: ['heater', 'zzz'], sources: ['consumer', 'food'] }]];
  const before = []; for (const [n, a] of questions) before.push(await good(n, a));
  assert.ok(before[0].total > 0 && before[2].results.some((r) => r.recall_number === '99097'));
  for (const kind of ['cpscFault', 'timeout', 'error']) {
    resetNet(); resetLists(); mock.state.cpscFault.clear(); mock.state.cpscAll.clear(); mock.state.cpscAll.add(longList([...DATA.cpsc, { ...DATA.cpsc[0], RecallID: 9, RecallNumber: '99999', RecallDate: '2999-01-01T00:00:00', LastPublishDate: '2999-01-01T00:00:00' }])); mock.seen.length = 0;
    if (kind === 'cpscFault') { use(); mock.state.cpscFault.add(HOST); } else use({ fetchImpl: async (u, o) => { if (/saferproducts.*Date/.test(u)) { if (kind === 'error') return new Response('{}', { status: 500 }); throw new DOMException('x', 'TimeoutError'); } return fetch(u, o); } });
    for (const [i, [n, a]] of questions.entries()) {
      const d = await good(n, a); assert.deepEqual([d.total, d.results, d.not_checked], [before[i].total, before[i].results, before[i].not_checked], `${kind} ${n} ${JSON.stringify(a)}`);
      assert.match(d.note, NOTE); assert.equal(d.note.replace(/ The search by date of CPSC.*?for later ones\./, ''), before[i].note);
    }
    assert.equal(cpscAsked().filter((x) => x === 'all').length, 1, 'loaded once'); assert.ok(cpscAsked().filter((x) => x === 'date').length <= 1, 'only the first question tries the search by date');
  }
});
test('the complete list is asked for once by two questions at a time, and again after 15 minutes', async () => {
  let t = Date.now(); use({ now: () => t }); mock.state.cpscFault.add(HOST); mock.state.cpscAll.add(longList());
  await Promise.all([good('search_consumer_product_recalls', {}), good('check_products', { items: ['heater'], sources: ['consumer'] })]);
  assert.equal(cpscAsked().filter((x) => x === 'all').length, 1);
  mock.seen.length = 0; t += 14 * 60_000; await good('search_consumer_product_recalls', {}); assert.deepEqual(cpscAsked(), []);
  mock.state.cpscFault.clear(); t += 2 * 60_000; assert.doesNotMatch((await good('search_consumer_product_recalls', {})).note, NOTE); assert.deepEqual(cpscAsked(), ['date']);
});
test('a complete list that is short, old or an error is not used', async () => {
  mock.state.cpscFault.add(HOST);
  const old = longList(DATA.cpsc.filter((r) => r.RecallID > 3));
  const future = [...old, { ...DATA.cpsc[0], RecallID: 9, RecallNumber: '99999', RecallDate: '2999-01-01T00:00:00' }];
  for (const list of [DATA.cpsc, longList().slice(0, 4999), old, future, [CPSC_FAULT], [...longList(), CPSC_FAULT], { x: 1 }]) {
    resetNet(); resetLists(); use(); mock.state.cpscAll.clear(); mock.state.cpscAll.add(list);
    await bad('search_consumer_product_recalls', {}, /CPSC answered with an error instead of recalls/);
  }
});
test('what counts as an error record of CPSC', () => {
  for (const rows of [[CPSC_FAULT], [...DATA.cpsc, CPSC_FAULT], [{ ...CPSC_FAULT, RecallID: 5 }], [{ ...CPSC_FAULT, Title: null }], [{}], [null], [{ ...CPSC_FAULT, Title: 'ERROR: cannot read recalls' }]]) assert.equal(isFault(rows), true, JSON.stringify(rows).slice(0, 90));
  const real = DATA.cpsc[0];
  for (const rows of [[], DATA.cpsc, [{ ...real, RecallNumber: null }], [{ ...real, RecallID: null }], [real, { ...real, RecallID: null, RecallNumber: '' }], [{ ...real, Title: 'Terror Toys Recalled' }], [{ ...real, Title: 'Heaters Recalled; Error in Manual' }], [{ ...real, Title: null }]]) assert.equal(isFault(rows), false, JSON.stringify(rows).slice(0, 90));
});
test('bad arguments are refused before any request goes out', async () => {
  const v = { make: 'a', model: 'b', year: 2020 };
  for (const [t, a] of [['check_products', {}], ['check_products', { items: [] }], ['check_products', { items: Array(11).fill('x') }], ['check_products', { items: ['  '] }], ['check_products', { items: 'x' }], ['check_products', { items: [5] }], ['check_products', { items: ['x'], sources: ['toy'] }], ['check_products', { items: ['x'], days: 366 }],
    ['search_fda_recalls', { product: 'toy' }], ['search_fda_recalls', { limit: 0 }], ['search_fda_recalls', { limit: 51 }], ['search_fda_recalls', { x: 1 }], ['search_fda_recalls', { match: ['a'.repeat(201)] }], ['search_fda_recalls', { days: '7' }], ['search_fda_recalls', []],
    ['check_vehicle_recalls', {}], ['check_vehicle_recalls', { vehicles: [{ make: 'a', model: 'b' }] }], ['check_vehicle_recalls', { vehicles: [{ ...v, year: '2020' }] }], ['check_vehicle_recalls', { vehicles: Array(6).fill(v) }], ['check_vehicle_recalls', { vehicles: [{ ...v, vin: 'x' }] }], ['search_federal_contracts', { terms: ['cyber'], min_amount: -1 }]]) await bad(t, a);
  assert.equal(mock.seen.length, 0);
});
test('protocol errors', async () => {
  assert.equal((await rpc('tools/call', { name: 'nope' })).error.code, -32602);
  assert.equal((await rpc('nope')).error.code, -32601);
  assert.equal((await handleMessage([])).error.code, -32600);
  assert.equal(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});
test('dates', () => {
  assert.deepEqual(['20261216', '26/03/2021', '2026-12-16T00:00:00', '03/26/2021', ''].map(isoDate), ['2026-12-16', '2021-03-26', '2026-12-16', '03/26/2021', null]);
});
test('HTTP endpoint rules', async () => {
  const send = (init) => handleRequest(new Request('https://example.test/mcp', init));
  const post = (body, h = {}) => send({ method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  for (const [r, status] of [[send({ method: 'GET' }), 405], [send({ method: 'OPTIONS' }), 204], [send({ method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' }), 415], [post('{bad'), 400], [post([]), 400], [post('x'.repeat(70000)), 413], [post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'mcp-protocol-version': '1999-01-01' }), 400], [post({ jsonrpc: '2.0', method: 'notifications/initialized' }), 202]]) assert.equal((await r).status, status);
  const r = await (await post({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'check_products', arguments: { items: ['space heater'] } } })).json();
  assert.equal(r.id, 7); assert.equal(r.result.structuredContent.results[0].status, 'match');
});
const start = (env) => spawn(process.execPath, [new URL('../mcp/server.mjs', import.meta.url).pathname], { env: { ...process.env, PORT: '', MCP_TEST_UPSTREAM: mock.url, ...env } });
test('stdio process answers and survives bad input', async () => {
  const p = start({}); let out = ''; p.stdout.on('data', (d) => { out += d; });
  p.stdin.write('not json\n\n'); p.stdin.end(`${JSON.stringify({ jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name: 'search_federal_register', arguments: {} } })}\n`);
  await new Promise((r) => p.on('close', r));
  const lines = out.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[0].error.code, -32700); assert.equal(lines[1].id, 'a'); assert.equal(lines[1].result.isError, false);
});
test('with PORT the same file is an HTTP server, and it stops when asked', async () => {
  const p = start({ PORT: '18231' });
  await new Promise((r) => p.stderr.once('data', r));
  const base = 'http://127.0.0.1:18231';
  assert.equal(await (await globalThis.fetch(`${base}/health`)).text(), 'ok'); assert.equal((await globalThis.fetch(`${base}/x`)).status, 404); assert.equal((await globalThis.fetch(`${base}/mcp`)).status, 405);
  const post = (body) => globalThis.fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body });
  assert.equal((await (await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))).json()).result.tools.length, 6);
  assert.equal((await post('x'.repeat(200_000))).status, 413);
  p.kill('SIGTERM'); assert.equal(await new Promise((r) => p.on('close', r)), 0);
});
test('names, versions, limits and tool lists agree across files', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const s = JSON.parse(read('server.json')); const guide = read('mcp/README.md');
  assert.equal(s.version, SERVER.version);
  for (const f of ['README.md', 'mcp/README.md']) assert.deepEqual([...new Set([...read(f).matchAll(/mcp-(\d+\.\d+\.\d+)/g)].map((m) => m[1]))], [SERVER.version], `release link in ${f}`);
  assert.ok(s.description.length <= 100 && s.title.length <= 100); assert.ok(read('Dockerfile').includes('COPY mcp ./mcp'));
  for (const t of TOOLS) for (const f of ['README.md', 'mcp/README.md']) assert.ok(read(f).includes(`\`${t.name}\``), `${t.name} in ${f}`);
  for (const part of ['Data provided by the U.S. Food and Drug Administration (https://open.fda.gov).', 'Not for emergency alerts', 'to track the lifecycle of a recall', 'not legal notice', 'not affiliated with, approved by or endorsed by']) assert.ok(guide.includes(part), part);
  assert.match(INSTRUCTIONS, /Not for emergency alerts/);
});

// Inputs of version 0.1. People have these tools configured, so the names must keep working.
const V01 = {
  search_federal_register: { terms: ['tariff'], types: ['RULE', 'PRORULE', 'NOTICE', 'PRESDOCU'], days: 30, limit: 50 },
  search_fda_recalls: { product: 'device', match: ['pump'], days: 365, limit: 50 },
  search_consumer_product_recalls: { match: ['heater'], days: 365, limit: 50 },
  check_vehicle_recalls: { vehicles: [{ make: 'honda', model: 'accord', year: 2020 }], limit: 50 },
  search_federal_contracts: { terms: ['cyber'], min_amount: 0, agency: 'Department of Defense', days: 30, limit: 50 },
};
test('calls written for version 0.1 are still accepted', async () => { for (const [name, args] of Object.entries(V01)) await good(name, args); });
test('the changes from 0.1 listed in mcp/README.md are real', async () => {
  const cars = (n) => ({ vehicles: Array.from({ length: n }, () => ({ make: 'honda', model: 'accord', year: 2020 })) });
  await good('check_vehicle_recalls', cars(5)); await bad('check_vehicle_recalls', cars(6));
  await bad('search_federal_contracts', { min_amount: 1 }, /at least one of terms, agency, funding_agency or recipient/);
  await bad('search_fda_recalls', { match: [] }); await bad('search_fda_recalls', { match: Array(11).fill('milk') });
  const [fda, cpsc] = ['search_fda_recalls', 'search_consumer_product_recalls'].map((n) => TOOLS.find((t) => t.name === n).inputSchema.properties.days.default);
  assert.deepEqual([fda, cpsc], [90, 90]);
});

// The questions that the README files suggest have to be answerable, and example-check has to know them all.
const QUESTIONS = JSON.parse(readFileSync(new URL('../examples/questions.json', import.meta.url), 'utf8'));
const doc = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
test('every example question is listed once and stands in the files it names', () => {
  const inReadme = [...doc('README.md').split('## Tools')[1].split('\n## ')[0].matchAll(/^\| `\w+` \| (.+?) \|$/gm)].map((m) => ['README.md', m[1]]);
  const inGuide = [...doc('mcp/README.md').split('Try asking:')[1].split('\n## ')[0].matchAll(/^- "(.+)"$/gm)].map((m) => ['mcp/README.md', m[1]]);
  assert.equal(inReadme.length, TOOLS.length); assert.ok(inGuide.length >= 3);
  for (const [file, text] of [...inReadme, ...inGuide]) assert.equal(QUESTIONS.filter((q) => q.in.includes(file) && text.startsWith(q.question)).length, 1, `${file}: ${text}`);
  for (const q of QUESTIONS) { for (const file of q.in) assert.ok(doc(file).includes(q.question), `${file}: ${q.question}`); assert.ok(q.min >= 3, q.question); }
});
test('the arguments behind the example questions match the words and are accepted', async () => {
  for (const q of QUESTIONS) {
    const period = /last (\d+) days/.exec(q.question);
    if (period) assert.equal(q.args.days, Number(period[1]), q.question);
    if (/last year/.test(q.question)) assert.ok([undefined, 365].includes(q.args.days), q.question);
    const money = /\$([\d,]+)/.exec(q.question);
    assert.equal(q.args.min_amount, money ? Number(money[1].replaceAll(',', '')) : undefined, q.question);
    await good(q.tool, q.args);
  }
});
test('no example uses a word that is known to find next to nothing', () => {
  // Recalls in 365 days, measured on 2026-12-28: space heater 1, e-bike 1.
  for (const f of ['README.md', 'mcp/README.md', 'mcp/src/tools.mjs']) assert.doesNotMatch(doc(f), /"space heater"|e-bike batter/i, f);
});
