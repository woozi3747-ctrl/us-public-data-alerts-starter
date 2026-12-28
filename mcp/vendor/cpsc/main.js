import { fetch } from '../../src/net.mjs'; // added by tools/sync-vendor.mjs
// US Product Recall Change Alert
// Fetches new/updated CPSC recalls (public domain data) and matches them
// against a seller's product keywords, so recalled items can be pulled fast.
//
// Input:
// {
//   "daysBack": 7,                       // look-back window in days
//   "keywords": ["stroller", "battery"], // product keywords to match (empty = all)
//   "onlyNew": true,                     // use LastPublishDate (new + published again)
//   "maxRecallAgeDays": 365,             // leave out recalls announced longer ago (empty = keep all)
//   "matchMode": "word"                  // "word" (default), "exact" or "contains"
// }
// Output: array of normalized recall records with matched keywords and reasons.
// The array has a `notices` property: sentences for the status message of the run.

import { foreignTitle, link } from './cpsc-record.js';
import { compileKeywords, matchFields } from './match.js';
import { addNames, companyName, levelOf } from './names.js';
import { softenNegated } from './negated.js';
import { hasKey, rowId } from './save.js';

const BASE = 'https://www.saferproducts.gov/RestWebServices/Recall';

const DAY = 24 * 60 * 60 * 1000;

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

// Whole days between the day of the recall and today (UTC), the same way `daysBack`
// is counted. NaN when CPSC gives no usable date.
const ageInDays = (recallDate, now) => Math.round((Date.parse(isoDate(now)) - Date.parse(String(recallDate ?? '').slice(0, 10))) / DAY);

function readMaxAge(value) {
  if (value === undefined || value === null || value === '') return null;
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1) throw new Error('maxRecallAgeDays must be a whole number of days, 1 or more. Leave it empty to keep all recalls.');
  return days;
}

// CPSC has sent records with the title of another recall. A keyword found only in such a title is no more than "possible".
function softenTitle(found) {
  const matchReasons = found.matchReasons.map((m) => (m.field === 'title' ? { ...m, level: 'possible' } : m));
  return { ...found, matchReasons, matchLevel: levelOf(matchReasons) };
}

export function normalize(r, compiled, { soften = false } = {}) {
  const products = (r.Products || []).map((p) => ({
    name: p.Name || null,
    description: p.Description || null,
    model: p.Model || null,
    type: p.Type || null,
  }));
  // CPSC returns UPCs in their own top-level list, not inside Products.
  const upcs = (r.ProductUPCs || []).map((u) => u.UPC).filter(Boolean).map(String);
  const hazards = (r.Hazards || []).map((h) => h.Name).filter(Boolean);
  const remedies = (r.Remedies || []).map((x) => x.Name).filter(Boolean);
  const manufacturers = (r.Manufacturers || []).map((m) => m.Name).filter(Boolean);
  const retailers = (r.Retailers || []).map((x) => x.Name).filter(Boolean);
  const importers = (r.Importers || []).map((x) => x.Name).filter(Boolean);
  const distributors = (r.Distributors || []).map((x) => x.Name).filter(Boolean);
  const wrongTitle = foreignTitle(r);

  const fields = [
    ['title', r.Title],
    ...products.flatMap((p) => [
      ['products.name', p.name], ['products.model', p.model],
      ['products.type', p.type], ['products.description', p.description],
    ]),
    ...upcs.map((u) => ['upcs', u]),
    ...manufacturers.map((m) => ['manufacturers', m]),
    ...hazards.map((h) => ['hazards', h]),
    ['description', r.Description],
  ];
  let found = matchFields(compiled, fields);
  if (soften) {
    found = softenNegated(found, compiled, fields);
    if (wrongTitle) found = softenTitle(found);
    found = addNames(found, compiled, [...importers.map((n) => ['importers', companyName(n)]), ...distributors.map((n) => ['distributors', companyName(n)])]);
  }
  const { matchedKeywords, matchLevel, matchReasons } = found;

  return {
    recallId: r.RecallID,
    recallNumber: r.RecallNumber,
    title: r.Title,
    recallDate: r.RecallDate,
    lastPublishDate: r.LastPublishDate,
    url: link(r.URL) ?? r.URL,
    description: r.Description,
    consumerContact: r.ConsumerContact || null,
    products,
    upcs,
    hazards,
    remedies,
    manufacturers,
    retailers,
    matchedKeywords,
    matchLevel,
    matchReasons,
    // CPSC republishes old recalls; flag truly new ones by recall date.
    isNewRecall: Date.now() - new Date(r.RecallDate).getTime() < 90 * 24 * 60 * 60 * 1000,
    // New fields go to the end, so that the columns of existing exports keep their order.
    importers,
    distributors,
    titleNote: wrongTitle ? 'CPSC sent this record with the title of another recall. Go by products and url.' : null,
  };
}

export async function run(input = {}) {
  const daysBack = Math.min(Math.max(input.daysBack ?? 7, 1), 365);
  const compiled = compileKeywords(input.keywords, input.matchMode);
  const onlyNew = input.onlyNew !== false;
  const maxAge = readMaxAge(input.maxRecallAgeDays);

  const end = new Date();
  const start = new Date(end.getTime() - daysBack * 24 * 60 * 60 * 1000);
  const dateParams = onlyNew
    ? `LastPublishDateStart=${isoDate(start)}&LastPublishDateEnd=${isoDate(end)}`
    : `RecallDateStart=${isoDate(start)}&RecallDateEnd=${isoDate(end)}`;

  const url = `${BASE}?format=json&${dateParams}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'recall-alert/0.6' } });
  if (!res.ok) throw new Error(`CPSC API ${res.status}`);
  const records = await res.json();
  if (!Array.isArray(records)) throw new Error('Unexpected CPSC API response');

  const exclude = new Set((input.excludeIds || []).map(String));
  const seen = new Set();
  let out = records.map((r) => normalize(r, compiled, { soften: input.matchMode !== 'exact' }))
    .filter((r) => { const id = String(r.recallNumber ?? r.recallId); if (exclude.has(id)) return false; const key = rowId(r, hasKey(r, ['recallNumber']) ? ['recallNumber'] : ['recallId']); return !seen.has(key) && seen.add(key); });
  if (compiled.length > 0) out = out.filter((r) => r.matchedKeywords.length > 0);

  // A recall without a usable date is kept: we cannot tell that it is old.
  const notices = [];
  const older = (days) => out.filter((r) => ageInDays(r.recallDate, end) > days);
  if (maxAge !== null) {
    const old = new Set(older(maxAge));
    out = out.filter((r) => !old.has(r));
    if (old.size) notices.push(`Left out ${old.size} ${old.size === 1 ? 'recall' : 'recalls'} announced more than ${maxAge} days ago.`);
  } else {
    const old = older(365).length;
    if (old) notices.push(`${old} of ${out.length} results ${old === 1 ? 'is an old recall' : 'are old recalls'}: announced more than a year ago, but published by CPSC in this window. To leave them out, set maxRecallAgeDays to 365.`);
  }
  out.sort((a, b) => String(b.lastPublishDate).localeCompare(String(a.lastPublishDate)));
  return Object.assign(out, { notices });
}
