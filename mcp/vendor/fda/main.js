import { fetch } from '../../src/net.mjs'; // added by tools/sync-vendor.mjs
// FDA Food & Drug Recall Alert
// Recent FDA enforcement reports (recalls) from openFDA, matched against
// product keywords. Public domain data, no API key required for low volume.
//
// Input: { "daysBack": 30, "categories": ["food","drug"], "keywords": [], "matchMode": "word" }

import { compileKeywords, matchFields } from './match.js';
import { addNames } from './names.js';
import { hasKey, rowId } from './save.js';

const BASE = 'https://api.fda.gov';

function ymd(d) {
  return d.toISOString().slice(0, 10).replaceAll('-', '');
}

async function fetchCategory(category, start, end) {
  const search = `report_date:[${ymd(start)}+TO+${ymd(end)}]`;
  const rows = [];
  // openFDA pages with limit+skip; follow pages instead of truncating at 1,000.
  for (let skip = 0; skip <= 25000; skip += 1000) {
    const url = `${BASE}/${category}/enforcement.json?search=${search}&limit=1000&skip=${skip}&sort=report_date:desc`;
    const res = await fetch(url, { headers: { 'User-Agent': 'fda-recall-alert/0.6' } });
    if (res.status === 404) break; // openFDA returns 404 when no (more) matches
    if (!res.ok) throw new Error(`openFDA ${category} ${res.status}`);
    const body = await res.json();
    const page = body.results || [];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows;
}

const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

// Names that openFDA adds to some drug records. The text of a recall can leave out the ingredient ("Systane" for
// hypromellose) or misspell it ("DOXOrubin"). The names come from the drug label, not from the recall.
const LABEL_NAMES = ['brand_name', 'generic_name', 'substance_name', 'manufacturer_name'];

export function normalize(r, category, compiled, { names = false } = {}) {
  let found = matchFields(compiled, [
    ['productDescription', r.product_description],
    ['firm', r.recalling_firm],
    ['reasonForRecall', r.reason_for_recall],
    ['codeInfo', r.code_info],
    ['moreCodeInfo', r.more_code_info],
    // Harmonized openFDA identifiers, present on some drug records only.
    ...list(r.openfda?.upc).map((u) => ['openfda.upc', u]),
    ...list(r.openfda?.package_ndc).map((u) => ['openfda.package_ndc', u]),
    ...list(r.openfda?.product_ndc).map((u) => ['openfda.product_ndc', u]),
  ]);
  if (names) found = addNames(found, compiled, LABEL_NAMES.flatMap((f) => list(r.openfda?.[f]).map((v) => [`openfda.${f}`, v])));
  const { matchedKeywords, matchLevel, matchReasons } = found;
  return {
    category,
    recallNumber: r.recall_number,
    classification: r.classification, // Class I = most serious
    status: r.status,
    reportDate: r.report_date,
    recallInitiationDate: r.recall_initiation_date,
    firm: r.recalling_firm,
    productDescription: r.product_description,
    productQuantity: r.product_quantity || null,
    reasonForRecall: r.reason_for_recall,
    distributionPattern: r.distribution_pattern || null,
    codeInfo: r.code_info || null,
    moreCodeInfo: r.more_code_info || null,
    voluntaryMandated: r.voluntary_mandated || null,
    matchedKeywords,
    matchLevel,
    matchReasons,
  };
}

export async function run(input = {}) {
  const daysBack = Math.min(Math.max(input.daysBack ?? 30, 1), 365);
  const categories = (input.categories?.length ? input.categories : ['food', 'drug'])
    .filter((c) => ['food', 'drug', 'device'].includes(c));
  const compiled = compileKeywords(input.keywords, input.matchMode);

  const end = new Date();
  const start = new Date(end.getTime() - daysBack * 24 * 60 * 60 * 1000);

  const all = [];
  for (const category of categories) {
    const rows = await fetchCategory(category, start, end);
    all.push(...rows.map((r) => normalize(r, category, compiled, { names: input.matchMode !== 'exact' })));
  }
  const exclude = new Set((input.excludeIds || []).map(String));
  const seen = new Set();
  let out = (compiled.length ? all.filter((r) => r.matchedKeywords.length > 0) : all)
    .filter((r) => { const id = `${r.category}:${r.recallNumber}`; if (hasKey(r, ['recallNumber']) && (exclude.has(id) || exclude.has(String(r.recallNumber)))) return false; const key = rowId(r, ['category', 'recallNumber']); return !seen.has(key) && seen.add(key); });
  out.sort((a, b) => String(b.reportDate).localeCompare(String(a.reportDate)));
  return out;
}
