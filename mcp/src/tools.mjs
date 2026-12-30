// Tool definitions and what each tool does. The matching is the code of the SignalData Lab tools (vendor/).
import { compileKeywords } from '../vendor/cpsc/match.js';
import { normalize as cpscRow } from '../vendor/cpsc/main.js';
import { normalize as fdaRow } from '../vendor/fda/main.js';
import { check, formsOf, readInput } from '../vendor/products/main.js';
import { SOURCES } from '../vendor/products/sources.js';
import { run as vehicleRun } from '../vendor/vehicle/main.js';
import { isComplete, nameId, readVehicle, vehicleId } from '../vendor/vehicle/names.js';
import { run as contractRun } from '../vendor/contracts/main.js';
import { readTypes, searchTerm } from '../vendor/register/terms.js';
import { NAMES, readList } from './lists.mjs';
import { fetch, now } from './net.mjs';

// Credit line as openFDA words it: https://open.fda.gov/terms/
export const OPENFDA_CREDIT = 'Data provided by the U.S. Food and Drug Administration (https://open.fda.gov)';
// openFDA's own limits on this data set: https://open.fda.gov/apis/food/enforcement/
export const FDA_LIMITS = 'FDA data is updated weekly. Not for emergency or public alerts, and not for tracking whether a recall has ended. Not medical advice and not an FDA endorsement.';
const NOT_SAFE = 'No match does not show that a product is safe.';
const CPSC = 'U.S. Consumer Product Safety Commission (CPSC)';
const NHTSA = 'National Highway Traffic Safety Administration (NHTSA)';
const LONG_TEXT = 600;
const ALL = 100_000; // recalls per product that check() may return
const SHOWN = 5; // recalls per item in an answer of check_products
const OTHER_NAMES_MS = 20_000; // no new question about other names of a vehicle after this time: AI clients wait about a minute for a tool

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const str = { type: ['string', 'null'] };
const strings = { type: 'array', items: { type: 'string' } };
const words = (description, max = 10) => ({ type: 'array', minItems: 1, maxItems: max, items: { type: 'string', minLength: 1, maxLength: 200 }, description });
const days = (def, max) => ({ type: 'integer', minimum: 1, maximum: max, default: def, description: `How many days to look back (1-${max}).` });
const limit = { type: 'integer', minimum: 1, maximum: 50, default: 10, description: 'Most results to return (1-50).' };
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const output = (itemProps) => ({
  type: 'object',
  properties: {
    source: { type: 'string', description: 'Where the data comes from.' },
    total: { type: ['integer', 'null'], description: 'Matches found before the limit. Null if the source does not say.' },
    returned: { type: 'integer', description: 'Number of results in this answer.' },
    note: { type: 'string', description: 'What this answer does and does not show. Pass it on to the user.' },
    not_checked: { ...strings, description: 'What could not be checked. Never report these as having no recalls.' },
    results: { type: 'array', items: { type: 'object', properties: itemProps } },
  },
  required: ['source', 'total', 'returned', 'note', 'not_checked', 'results'],
});
const WRITTEN_AS = { ...strings, description: 'How the recall writes it, when it does not have your words as you gave them: ["J. Crew ... Sweaters"] for "J Crew sweater", ["J. Crew Group, LLC"] for "J Crew Group LLC". Empty otherwise.' };
const PRODUCT_LEVEL = { type: ['string', 'null'], enum: ['exact', 'possible', null], description: '"exact": the words are in the title, the product name or the product description, or the model or UPC is listed. "possible": a person should look. It is a related form ("carseat" for "car seat"), another spelling, a company, a brand and a product that stand apart in the recall, or a word outside those fields, such as "milk" in the reason "undeclared milk".' };
const BRAND_FIRST = 'With a brand, put the brand first: "J Crew sweater". For all recalls of one company, give its name alone: "Giant Bicycle Inc". For one kind of product of a company, add it: "Giant Bicycle Inc bicycle".';
const LEVEL = { type: ['string', 'null'], enum: ['exact', 'possible', null], description: '"exact": the word, phrase, model or code is in the record. "possible": a related form such as "carseat" for "car seat"; a person should look.' };

export const TOOLS = [
  {
    name: 'check_products',
    title: 'Check a product list for recalls',
    description: 'Check up to 10 products at once against U.S. consumer product recalls (CPSC) and FDA food, drug and device recalls. '
      + 'Use it for a shop catalogue, an inventory or a shopping list: each item gets its own answer with the matching recalls and the text that matched. '
      + `An item can be a product name, a brand with a product, a company, a model or a UPC. Short names find more: "peanut butter", not a full listing title. ${BRAND_FIRST} `
      + 'It does not cover vehicles (use check_vehicle_recalls) or meat and poultry (USDA), and it cannot show that a product is safe.',
    inputSchema: schema({
      items: words('1 to 10 product names, companies, models or UPC codes, e.g. ["dresser", "J Crew sweater", "081131328947"].'),
      sources: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'string', enum: ['consumer', 'food', 'drug', 'device'] }, default: ['consumer', 'food', 'drug'], description: 'Which recall sets to search. "consumer" is CPSC, the others are FDA.' },
      days: days(365, 365),
    }, ['items']),
    outputSchema: output({
      item: { type: 'string' },
      status: { type: 'string', enum: ['match', 'possible_match', 'no_match', 'not_checked'], description: '"no_match" only covers the sources and days that were searched. For "not_checked", the list not_checked says why.' },
      recalls_found: { type: 'integer' },
      recalls: { type: 'array', description: 'Up to 5, exact matches first, then newest.', items: { type: 'object', properties: { source: { type: 'string' }, recall_number: { ...str, description: 'Null when the FDA has not given a number yet.' }, date: str, title: str, level: PRODUCT_LEVEL, found_in: str, matched_text: { ...str, description: 'The words in the recall. "J. Crew ... Sweaters": both parts are there, but not next to each other.' }, url: str } } },
    }),
    annotations: READ_ONLY,
  },
  {
    name: 'search_consumer_product_recalls',
    title: 'Search consumer product recalls',
    description: 'Search U.S. Consumer Product Safety Commission recalls (toys, appliances, furniture, e-bikes and similar), newest first. '
      + 'Use it for one product type or a hazard such as "lithium-ion battery". Do not use it for food, medicine or medical devices (use search_fda_recalls) or for cars (use check_vehicle_recalls).',
    inputSchema: schema({
      match: words(`Words or phrases. A recall that has any one of them is returned. ${BRAND_FIRST} Omit for all recalls.`),
      by: { type: 'string', enum: ['announced', 'updated'], default: 'announced', description: '"announced": recalls first announced in this period. "updated": also old recalls that CPSC published again, some of them decades old.' },
      days: days(90, 365),
      limit,
    }),
    outputSchema: output({ recall_number: str, announced: str, updated: str, title: str, products: strings, hazards: strings, remedies: strings, upcs: strings, level: LEVEL, matched: strings, written_as: WRITTEN_AS, title_note: str, url: str }),
    annotations: READ_ONLY,
  },
  {
    name: 'search_fda_recalls',
    title: 'Search FDA recalls',
    description: 'Search FDA food, drug or medical device recall reports, newest first. Use it to see whether a product type has recent FDA recalls and why. '
      + 'Reports can appear days or weeks after a company announces a recall and are updated weekly. Do not use it for emergency or public alerts, to track whether a recall has ended, or for medical advice.',
    inputSchema: schema({
      product: { type: 'string', enum: ['food', 'drug', 'device'], default: 'food', description: 'Which FDA report set to search.' },
      match: words(`Words, phrases or product codes (UPC, NDC). A report that has any one of them is returned. ${BRAND_FIRST} Omit for all reports.`),
      days: days(90, 365),
      limit,
    }),
    outputSchema: output({ recall_number: str, classification: str, status: str, report_date: str, firm: str, product: str, reason: str, distribution: str, level: LEVEL, matched: strings, written_as: WRITTEN_AS }),
    annotations: READ_ONLY,
  },
  {
    name: 'check_vehicle_recalls',
    title: 'Check vehicle recalls',
    description: 'List NHTSA safety recall campaigns for up to 5 vehicles by make, model and model year, newest first, with the defect, risk and remedy. '
      + 'It covers the model, not one car: it cannot say whether a specific vehicle (VIN) is affected or already repaired. Not for bulk lookups. NHTSA files some recalls only under the name of the hybrid or plug-in ("ESCAPE PHEV"), and some recalls of hybrids only under the plain name ("GRAND CHEROKEE" for the 4xe): the note and not_checked give such names. Ask again with that name when it is the vehicle.',
    inputSchema: schema({
      vehicles: {
        type: 'array', minItems: 1, maxItems: 5, description: 'Vehicles to check. Use the base model name without a trim level. Mercedes-Benz and the BMW 3 and 5 Series need the model number: "GLE 350", "330i". For a hybrid or plug-in, start with the base name too: the answer gives the name that NHTSA uses.',
        items: schema({
          make: { type: 'string', minLength: 1, maxLength: 60, description: 'Manufacturer, e.g. "honda".' },
          model: { type: 'string', minLength: 1, maxLength: 60, description: 'Model, e.g. "accord".' },
          year: { type: 'integer', minimum: 1950, maximum: 2100, description: 'Four-digit model year.' },
        }, ['make', 'model', 'year']),
      },
      limit: { ...limit, default: 20 },
    }, ['vehicles']),
    outputSchema: output({ vehicle: { type: 'string' }, campaign: str, report_date: str, component: str, summary: str, consequence: str, remedy: str, park_it: { type: ['boolean', 'null'] }, park_outside: { type: ['boolean', 'null'] } }),
    annotations: READ_ONLY,
  },
  {
    name: 'search_federal_register',
    title: 'Search the Federal Register',
    description: 'Search U.S. rules, proposed rules, notices and presidential documents, newest first. Use it for regulatory changes, comment deadlines and effective dates. '
      + 'Do not use it for state law, court decisions, bills in Congress, or as legal notice. Returns titles, short abstracts and links, not full text.',
    inputSchema: schema({
      terms: words('Words or phrases. A document that has any one of them is returned. Omit for all documents.'),
      types: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'string', minLength: 1, maxLength: 40 }, description: 'RULE, PRORULE, NOTICE or PRESDOCU. The names ("Rule", "Proposed Rule") work too. Omit for all types.' },
      days: days(30, 365),
      limit,
    }),
    outputSchema: output({ title: str, type: str, document_number: str, publication_date: str, effective_on: str, comments_close_on: str, agencies: strings, abstract: str, url: str }),
    annotations: READ_ONLY,
  },
  {
    name: 'search_federal_contracts',
    title: 'Search new federal contracts',
    description: 'Find U.S. federal contract awards signed in the last N days from USAspending.gov, newest first. Use it for sales leads, competitor awards and agency spending. '
      + 'Changes to older contracts are left out. Defense contracts appear about 90 days after signing. It does not list open bids or grants.',
    inputSchema: schema({
      terms: words('Search words of 3 letters or more, e.g. "cybersecurity". An award that has any one of them is returned.'),
      agency: { type: 'string', minLength: 2, maxLength: 120, description: 'Agency that signs the contract. Names and common abbreviations work, e.g. "Department of Energy" or "NASA". Some agencies pay but let others sign: see funding_agency.' },
      funding_agency: { type: 'string', minLength: 2, maxLength: 120, description: 'Agency that pays, when it is not the one that signs. Use it instead of agency for CISA, OSHA, FinCEN, DCAA, NRCS and other parts of departments whose contracts are signed by another office.' },
      recipient: { type: 'string', minLength: 3, maxLength: 120, description: 'Company that receives the contract.' },
      min_amount: { type: 'integer', minimum: 0, maximum: 1_000_000_000_000, default: 0, description: 'Smallest award in U.S. dollars.' },
      days: days(30, 365),
      limit,
    }),
    outputSchema: output({ award_id: str, recipient: str, amount_usd: { type: ['number', 'null'] }, awarding_agency: str, awarding_sub_agency: str, signed: str, start: str, end: str, description: str, url: str }),
    annotations: READ_ONLY,
  },
];

// 20261216, 16/12/2026 or 2026-12-16T00:00:00 -> 2026-12-16. Anything else passes through unchanged.
export function isoDate(v) {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v);
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(s) ?? /^(\d{4})-(\d{2})-(\d{2})T/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s); // NHTSA uses DD/MM/YYYY
  if (m && Number(m[2]) <= 12) return `${m[3]}-${m[2]}-${m[1]}`;
  return s;
}
const val = (v) => (v === undefined || v === null || v === '' ? null : String(v));
const cut = (v) => { const s = val(v); return s && s.length > LONG_TEXT ? `${s.slice(0, LONG_TEXT)}...` : s; };
const sentence = (e) => `${String(e.message).replace(/[.\s]+$/, '')}.`;
const upstream = (e) => new Error(`${sentence(e)} This is not a "no results" answer. Try again later.`);
const answer = (source, total, results, note, notChecked = []) => ({ source, total, returned: results.length, note, not_checked: notChecked, results });

const sameWord = (x) => x.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[\u2018\u2019\u02BC]/g, "'").replace(/\s+/g, ' ').toLowerCase();
const asWritten = (x) => (!x.apart ? x.matchedText : x.apart.last ? `${x.apart.rest} ... ${x.apart.first}` : `${x.apart.first} ... ${x.apart.rest}`);
// CPSC's search by date failed, and the recalls come out of its complete list. That list can be older than the search.
const fromAll = (rows) => (rows?.newest ? ` The search by date of CPSC is failing, so its complete list was read instead. The newest recall in it is from ${rows.newest}: check https://www.cpsc.gov/Recalls for later ones.` : '');
const newestFirst = (a, b) => String(b.date).localeCompare(String(a.date)) || String(b.recallNumber).localeCompare(String(a.recallNumber));
// The answers of check(), one per id, exact matches first. The matching itself reads "Oakmere Foods Inc" as a product name and as
// a company, with or without a product behind it. Up to 0.3.0 this file asked for the company in a second row.
const byId = (results) => new Map(results.map((r) => [r.id, { status: r.status, elsewhere: r.sameCompanyOnly ?? [], recalls: [...r.recalls].sort((a, b) => (b.match === 'match') - (a.match === 'match') || newestFirst(a, b)) }]));
// "No match" for "Oakmere Inc lamp" must not hide that Oakmere has recalls: the user may have another word for the product.
const otherProducts = (item, l) => ` "${item.slice(0, 60)}": ${l.length} recall${l.length === 1 ? ' names' : 's name'} "${l[0].company}", but not with this product (${l.slice(0, 3).map((x) => x.recallNumber ?? 'no number yet').join(', ')}${l.length > 3 ? ', ...' : ''}). Look at ${l.length === 1 ? 'it' : 'them'} if the product can have another name: ask again with the company alone.`;
const sameCompany = (recalls) => formsOf(recalls).map(([given, all]) => ` "${given}" and ${all.slice(0, 3).map((w) => `"${w}"`).join(', ')} can be different companies: the legal form or the country is not the same.`).join('');

const CODE_WORD = /^(?:upc|ean|gtin|ndc)(?:\s*(?:code|no\.?|number|#))?\s*[:#]?\s*(?=\d)/i; // "UPC 0 81131 32894 7"

async function checkProducts({ items, sources, days: daysBack }) {
  // The matching treats "Café" and "cafe" as one name. So does this list, which keeps the first.
  const seen = new Set();
  const list = items.filter((x) => !seen.has(sameWord(x)) && seen.add(sameWord(x)));
  const read = list.map((item) => { try { return readInput({ products: [item.replace(CODE_WORD, '')] }).products[0]; } catch { return null; } }); // null: "n/a", "unknown", "-"
  if (!read.some(Boolean)) throw new Error('Nothing was checked. None of the items is a product name, a model or a UPC.');
  const wanted = [...new Set(sources)];
  const settled = await Promise.allSettled(wanted.map((source) => readList(source, daysBack)));
  const failed = settled.flatMap((s, i) => (s.status === 'rejected' ? [{ source: wanted[i], why: sentence(s.reason) }] : []));
  if (failed.length === wanted.length) throw new Error(`Nothing was checked. ${failed.map((f) => f.why).join(' ')} This is not a "no results" answer. Try again later.`);
  const lists = new Map(settled.flatMap((s, i) => (s.status === 'fulfilled' ? [[wanted[i], s.value]] : [])));
  const job = readInput({ products: read.flatMap((p, i) => (p ? [{ id: String(i), name: p.name, upc: p.upc }] : [])), sources: [...lists.keys()], daysBack, maxRecallsPerProduct: ALL });
  const found = byId((await check(job, { read: async (source) => lists.get(source) })).results);
  const label = Object.fromEntries(wanted.map((s) => [SOURCES[s], NAMES[s]]));
  const why = [];
  const results = list.map((item, i) => {
    const r = found.get(String(i));
    const recalls = (r?.recalls ?? []).slice(0, SHOWN).map((x) => ({
      source: label[x.source], recall_number: x.recallNumber, date: x.date, title: x.title, level: x.match === 'match' ? 'exact' : 'possible', found_in: x.foundIn, matched_text: asWritten(x), url: x.url,
    }));
    let status = r?.status ?? 'not_checked';
    if (status === 'not_checked') {
      why.push(`"${item.slice(0, 60)}": ${!read[i] ? 'not a product name, a model or a UPC' : read[i].notEnglish ? 'the U.S. lists are in English. Ask again with the English name' : r?.elsewhere.length ? 'more than 6 words. Ask again with the company alone' : 'more than 6 words are rarely found in this order. Ask again with the brand and the product only'}.`);
    } else if (status === 'no_match' && failed.length) status = 'not_checked'; // "no match" would claim more than was looked at
    return { item, status, recalls_found: r?.recalls.length ?? 0, recalls };
  });
  const long = results.filter((r, i) => r.status === 'no_match' && !(read[i].two || read[i].inName) && r.item.split(/\s+/).length > 4).map((r) => `"${r.item.slice(0, 60)}"`);
  const names = wanted.map((s) => NAMES[s]).join(', ');
  const usesFda = wanted.some((s) => s !== 'consumer');
  return answer(
    [wanted.includes('consumer') && CPSC, usesFda && OPENFDA_CREDIT].filter(Boolean).join('; '),
    results.filter((r) => r.recalls_found).length, results,
    `Recalls of the last ${daysBack} days in ${names}. ${NOT_SAFE} A match is by text: compare brand, model and dates before you act. Many recalls list no UPC, so also check by name.${fromAll(lists.get('consumer'))}${sameCompany([...found.values()].flatMap((r) => r.recalls.slice(0, SHOWN)))}${results.map((r, i) => (r.recalls_found || !found.get(String(i))?.elsewhere.length ? '' : otherProducts(r.item, found.get(String(i)).elsewhere))).join('')}${long.length ? ` The words have to appear in this order, so a long name rarely matches. Try 1 to 3 words for ${long.join(', ')}.` : ''}${usesFda ? ` ${FDA_LIMITS}` : ''}`,
    [...failed.map((f) => `${NAMES[f.source]}: ${f.why}`), ...why],
  );
}

// The records that have one of the words. Then those that write it another way: "J. Crew" and "Sweaters" for "J Crew sweater",
// "Oakmere Foods, Inc." for "Oakmere Foods Inc". -> { rows, hint }
async function search(source, raws, match, toRow) {
  const compiled = compileKeywords(match);
  const rows = raws.map((r) => ({ ...toRow(r, compiled), writtenAs: [] }));
  if (!compiled.length) return { rows, hint: '' };
  const usable = match.filter((name) => { try { return readInput({ products: [{ name }] }); } catch { return false; } });
  const added = [];
  if (usable.length) {
    const { results } = await check(readInput({ products: usable.map((name, i) => ({ id: String(i), name })), sources: [source], maxRecallsPerProduct: ALL }), { read: async () => raws });
    const rowOf = new Map(raws.map((r, i) => [r, rows[i]])); // by record: some recalls have no number
    for (const { id, recalls } of results) {
      const word = compiled.find((c) => sameWord(c.keyword) === sameWord(usable[id]))?.keyword;
      for (const x of recalls.filter((y) => y.apart || y.byCompany || y.writtenAs.length)) {
        const row = rowOf.get(x.raw);
        if (!word || row.matchedKeywords.includes(word)) continue;
        row.matchedKeywords.push(word);
        row.writtenAs.push(asWritten(x));
        row.matchLevel ??= 'possible';
        added.push(x);
      }
    }
  }
  return { rows: rows.filter((r) => r.matchedKeywords.length), hint: sameCompany(added) };
}
const newest = (rows, key) => rows.sort((a, b) => String(b[key]).localeCompare(String(a[key])));

// NHTSA answers a vehicle without recalls and a name that it does not use in the same way. The answer must not decide which one it is.
const hint = ({ make, model }) => {
  const [maker, own] = nameId(readVehicle({ make, model })).split('|');
  if (maker === 'mercedesbenz') return 'NHTSA files Mercedes-Benz recalls under the model with its number: try "GLE 350", not "GLE" or "GLE 350 4MATIC".';
  if (maker === 'bmw' && /^[35]\d*\p{L}/u.test(own)) return 'NHTSA files recalls of the BMW 3 and 5 Series under the model number: try "330i", not "3 Series" or "330i xDrive".';
  return 'Try the base model name without a trim level.';
};
const noResults = (v) => {
  const similar = v.similarNames;
  const names = similar?.map((v) => `${v.model} (${v.campaigns})`) ?? [];
  return `NHTSA returned nothing under this name. Either there are no recalls or NHTSA uses another name. ${names.length ? `It has recalls under similar names: ${names.join(', ')}. If one is the vehicle, ask again with that name.${similar.cut ? ' There was no time to look up all similar names.' : ''}` : `${similar ? 'No similar name with recalls was found.' : 'Similar names were not looked up.'} ${hint(v)}`}`;
};
// The list is complete for the names that were given. NHTSA files some recalls only under the name of the hybrid or plug-in, and some
// recalls of hybrids only under the plain name.
const campaigns = (found) => found.map((v) => `${v.modelYear} ${v.make} ${v.model} (${v.campaignNumbers.slice(0, SHOWN).join(', ')}${v.campaignNumbers.length > SHOWN ? ` and ${v.campaignNumbers.length - SHOWN} more` : ''})`).join('; ');
const otherNames = (found, plain, unknown) => [
  found.length && ` NOT IN THE LIST: NHTSA has more recalls under hybrid or plug-in names: ${campaigns(found)}. If one is the vehicle, ask again with that name.`,
  plain.length && ` NOT IN THE LIST: NHTSA has more recalls under the plain name of a hybrid or electric vehicle: ${campaigns(plain)}. Some of them can cover the hybrid or electric version too. Ask again with that name as well.`,
  unknown && ` Hybrid, plug-in and plain names were not${plain.length || found.length ? ' all' : ''} looked up for ${unknown} vehicle${unknown === 1 ? '' : 's'}.`,
].filter(Boolean).join('');

// NHTSA has "GLE350" and "GLE 350" as two names of one car, with different recalls. Without this the list looks like two cars.
const twoSpellings = (rows) => {
  const cars = new Map();
  for (const r of rows) cars.set(nameId(r), (cars.get(nameId(r)) ?? new Set()).add(r.model));
  return [...cars.values()].map((names) => [...names]).filter((models) => models.length > 1)
    .map((models) => ` NHTSA has recalls of one vehicle under ${models.map((m) => `"${m}"`).join(' and ')}. The list has both.`).join('');
};

const RUN = {
  check_products: checkProducts,

  async search_consumer_product_recalls(a) {
    const raws = await readList('consumer', a.days, { by: a.by }).catch((e) => { throw upstream(e); });
    const { rows, hint } = await search('consumer', raws, a.match, (r, words) => cpscRow(r, words, { soften: true }));
    newest(rows, a.by === 'updated' ? 'lastPublishDate' : 'recallDate');
    const results = rows.slice(0, a.limit).map((r) => ({
      recall_number: val(r.recallNumber), announced: isoDate(r.recallDate), updated: isoDate(r.lastPublishDate), title: cut(r.title),
      products: r.products.map((p) => p.name).filter(Boolean).slice(0, 10), hazards: r.hazards.map(cut), remedies: r.remedies.map(cut), upcs: r.upcs.slice(0, 20),
      level: r.matchLevel, matched: r.matchedKeywords, written_as: r.writtenAs, title_note: val(r.titleNote), url: val(r.url),
    }));
    return answer(CPSC, rows.length, results, `Recalls ${a.by === 'updated' ? 'announced or published again' : 'announced'} in the last ${a.days} days. ${NOT_SAFE}${fromAll(raws)}${hint}`);
  },

  async search_fda_recalls(a) {
    const raws = await readList(a.product, a.days).catch((e) => { throw upstream(e); });
    const { rows, hint } = await search(a.product, raws, a.match, (r, words) => fdaRow(r, a.product, words, { names: true }));
    newest(rows, 'reportDate');
    return answer(OPENFDA_CREDIT, rows.length, rows.slice(0, a.limit).map((r) => ({
      recall_number: val(r.recallNumber), classification: val(r.classification), status: val(r.status), report_date: isoDate(r.reportDate), firm: val(r.firm),
      product: cut(r.productDescription), reason: cut(r.reasonForRecall), distribution: cut(r.distributionPattern), level: r.matchLevel, matched: r.matchedKeywords, written_as: r.writtenAs,
    })), `FDA ${a.product} recall reports of the last ${a.days} days. ${NOT_SAFE}${hint} ${FDA_LIMITS}`);
  },

  async check_vehicle_recalls(a) {
    const vehicles = a.vehicles.map((v) => ({ make: v.make, model: v.model, modelYear: v.year }));
    if (!vehicles.some((v) => isComplete(readVehicle(v)))) throw new Error('Nothing was checked. Give a make and a model, for example "honda" and "accord".');
    const until = now() + OTHER_NAMES_MS;
    const rows = await vehicleRun({ vehicles }, { mayAsk: () => now() < until });
    const notChecked = rows.skippedVehicles.map((v) => {
      const name = `${v.modelYear} ${v.make} ${v.model}`;
      if (v.reason === 'no results') return `${name}: ${noResults(v)}`;
      if (v.reason === 'incomplete') return `${name}: not a make and a model.`;
      return `${name}: ${/^NHTSA \d+/.test(v.error) ? `NHTSA answered with error ${v.error.match(/\d+/)[0]}` : sentence(new Error(v.error)).slice(0, -1)}. Try again later.`;
    });
    const different = new Set(vehicles.map((v) => vehicleId(readVehicle(v)))).size;
    if (rows.skippedVehicles.length === different && rows.skippedVehicles.every((v) => v.reason !== 'no results')) throw new Error(`Nothing was checked. ${notChecked.join(' ')} This does not mean there is no recall. A VIN can be checked at https://www.nhtsa.gov/recalls.`);
    const all = rows.map((r) => ({
      vehicle: `${r.modelYear} ${r.make} ${r.model}`, campaign: val(r.campaignNumber), report_date: isoDate(r.reportReceivedDate), component: val(r.component),
      summary: cut(r.summary), consequence: cut(r.consequence), remedy: cut(r.remedy), park_it: r.parkIt, park_outside: r.parkOutside,
    })).sort((p, q) => String(q.report_date).localeCompare(String(p.report_date)));
    return answer(NHTSA, all.length, all.slice(0, a.limit), `Recalls for the model and year, not for one car. An empty list does not show that there is no recall. NHTSA can use another name.${twoSpellings(rows)}${otherNames(rows.underHybridNames, rows.underPlainNames, rows.hybridsUnknown)} Check a VIN at https://www.nhtsa.gov/recalls.`, notChecked);
  },

  async search_federal_register(a) {
    const { types, unknown } = readTypes(a.types);
    if (unknown.length) throw new Error(`Not a document type: ${unknown.map((x) => `"${x}"`).join(', ')}. Use RULE, PRORULE, NOTICE or PRESDOCU. Nothing was searched.`);
    const qs = new URLSearchParams({ per_page: String(a.limit), order: 'newest', 'conditions[publication_date][gte]': new Date(Date.now() - a.days * 86_400_000).toISOString().slice(0, 10) });
    for (const t of types) qs.append('conditions[type][]', t);
    if (a.terms) qs.set('conditions[term]', searchTerm(a.terms));
    for (const f of ['title', 'type', 'abstract', 'document_number', 'html_url', 'publication_date', 'agencies', 'effective_on', 'comments_close_on']) qs.append('fields[]', f);
    const res = await fetch(`https://www.federalregister.gov/api/v1/documents.json?${qs}`).catch((e) => { throw upstream(e); });
    if (!res.ok) throw upstream(new Error(`FederalRegister.gov answered with error ${res.status}`));
    const d = await res.json();
    return answer('FederalRegister.gov', Number.isInteger(d.count) ? d.count : null, (d.results ?? []).map((x) => ({
      title: val(x.title), type: val(x.type), document_number: val(x.document_number), publication_date: val(x.publication_date), effective_on: val(x.effective_on), comments_close_on: val(x.comments_close_on),
      agencies: (x.agencies ?? []).map((g) => g.name ?? g.raw_name).filter(Boolean), abstract: cut(x.abstract), url: val(x.html_url),
    })), `Documents of the last ${a.days} days. Unofficial web edition: check the official edition on govinfo.gov before relying on a document.`);
  },

  async search_federal_contracts(a) {
    if (!a.terms && !a.agency && !a.funding_agency && !a.recipient) throw new Error('Give at least one of terms, agency, funding_agency or recipient.');
    const rows = await contractRun({ daysBack: a.days, keywords: a.terms, agency: a.agency, fundingAgency: a.funding_agency, recipient: a.recipient, minAmount: a.min_amount, limit: a.limit, newAwardsOnly: true })
      .catch((e) => { throw /^(USAspending needs keywords|terms has only|recipient has no) /.test(e.message) ? e : upstream(e); });
    return answer('USAspending.gov', null, rows.map((r) => ({
      award_id: val(r.awardId), recipient: val(r.recipient), amount_usd: Number.isFinite(r.awardAmountUsd) ? r.awardAmountUsd : null, awarding_agency: val(r.awardingAgency), awarding_sub_agency: val(r.awardingSubAgency),
      signed: isoDate(r.signedDate), start: isoDate(r.startDate), end: isoDate(r.endDate), description: cut(r.description), url: val(r.url),
    })), [`Awards signed in the last ${a.days} days. Agencies report late, so recent weeks are incomplete.`, ...rows.notices].join(' '));
  },
};

// Checks arguments against the JSON Schema subset used above and fills in the defaults.
export function checkArgs(rule, value, path = 'arguments') {
  const fail = (why) => { throw new Error(`${path} ${why}`); };
  if (rule.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('must be an object');
    for (const key of Object.keys(value)) if (!Object.hasOwn(rule.properties, key)) fail(`has an unknown field "${key.slice(0, 40)}"`);
    const out = {};
    for (const [key, sub] of Object.entries(rule.properties)) {
      const v = value[key];
      if (v !== undefined && v !== null) out[key] = checkArgs(sub, v, path === 'arguments' ? key : `${path}.${key}`);
      else if (rule.required.includes(key)) fail(`needs "${key}"`);
      else out[key] = sub.default;
    }
    return out;
  }
  if (rule.type === 'array') {
    if (!Array.isArray(value)) fail('must be a list');
    if (value.length < rule.minItems || value.length > rule.maxItems) fail(`must have ${rule.minItems} to ${rule.maxItems} entries`);
    return value.map((v, i) => checkArgs(rule.items, v, `${path}[${i}]`));
  }
  if (rule.type === 'integer') {
    if (!Number.isInteger(value) || value < rule.minimum || value > rule.maximum) fail(`must be a whole number from ${rule.minimum} to ${rule.maximum}`);
    return value;
  }
  if (typeof value !== 'string') fail('must be text');
  const text = value.trim();
  if (text.length < (rule.minLength ?? 0)) fail(rule.minLength > 1 ? `must have at least ${rule.minLength} characters` : 'must not be empty');
  if (rule.maxLength && text.length > rule.maxLength) fail(`must be at most ${rule.maxLength} characters`);
  if (rule.enum && !rule.enum.includes(text)) fail(`must be one of: ${rule.enum.join(', ')}`);
  return text;
}

export async function callTool(tool, rawArgs) {
  return RUN[tool.name](checkArgs(tool.inputSchema, rawArgs ?? {}));
}
