// US Recall Check for Product Lists
// Checks each product of a list against CPSC and FDA recalls. One result per product.
//
// Input: see .actor/input_schema.json. Output of run(): { results, summary }.
// The matching code in vendor/ is the one of the published recall tools of SignalData Lab.
import { compileKeywords, matchFields } from '../cpsc/match.js';
import { normalize as normalizeCpsc } from '../cpsc/main.js';
import { foreignTitle } from '../cpsc/cpsc-record.js';
import { companyName } from '../cpsc/names.js';
import { normalize as normalizeFda } from '../fda/main.js';
import { brandKey, modelLike, sameWriting, wantedKeys, writtenBrands } from './brand.js';
import { companyIndex, otherNames, sameCompany } from './company.js';
import { cuts, firstWords, isProduct, lastCuts, namesRest } from './apart.js';
import { candidates, fold } from './index-terms.js';
import { readProducts } from './products.js';
import { SOURCES, readSource } from './sources.js';

const MAX_DAYS = 1095;
const TEXT = 500;
const MAX_RECALLS = 100_000; // the paid web tool stops at 50; on a device nothing has to be cut
export const NOT_ENGLISH = 'The U.S. recall lists are in English, so this name cannot be found in them. Use the English name.';
export const STATUSES = ['match', 'possible_match', 'other_brand', 'not_checked', 'no_match'];

const iso = (v) => { const s = String(v ?? ''); const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(s); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
const cut = (v) => { const s = v === undefined || v === null || v === '' ? null : String(v); return s && s.length > TEXT ? `${s.slice(0, TEXT)}...` : s; };

// Every text the vendor code looks at, in one string.
const cpscText = (r) => [
  r.Title, r.Description, ...(r.Products ?? []).flatMap((p) => [p.Name, p.Model, p.Type, p.Description]),
  ...(r.ProductUPCs ?? []).map((u) => u.UPC), ...(r.Manufacturers ?? []).map((m) => m.Name), ...(r.Hazards ?? []).map((h) => h.Name),
  ...(r.Importers ?? []).map((m) => m.Name), ...(r.Distributors ?? []).map((m) => m.Name),
];
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const fdaText = (r) => [
  r.product_description, r.recalling_firm, r.reason_for_recall, r.code_info, r.more_code_info,
  ...list(r.openfda?.upc), ...list(r.openfda?.package_ndc), ...list(r.openfda?.product_ndc),
  ...['brand_name', 'generic_name', 'substance_name', 'manufacturer_name'].flatMap((k) => list(r.openfda?.[k])),
];

// Names outside the text of the recall that can be the brand: 459 of 576 CPSC records name no manufacturer, and most
// of those name the importer. -> the search terms that stand there as whole words.
const companies = (source, raw) => (source === 'consumer'
  ? [['Importers', 'importers'], ['Distributors', 'distributors']].flatMap(([k, field]) => (raw[k] ?? []).map((m) => [field, companyName(m.Name)]))
  : ['brand_name', 'manufacturer_name'].flatMap((k) => list(raw.openfda?.[k]).map((v) => [`openfda.${k}`, v])));
const brandsOf = (source, raw, compiled) => new Set(matchFields(compiled, companies(source, raw)).matchReasons.filter((r) => r.level === 'exact').map((r) => r.keyword));
// Where a brand or a name is looked up again when it is written another way. Not in running text such as the description.
export const nameFields = (source, raw) => [
  ...(source === 'consumer'
    ? [...(foreignTitle(raw) ? [] : [['title', raw.Title]]), ...(raw.Products ?? []).map((p) => ['products.name', p.Name]), ...(raw.Manufacturers ?? []).map((m) => ['manufacturers', companyName(m.Name)])]
    : [['productDescription', raw.product_description], ['recallingFirm', raw.recalling_firm]]),
  ...companies(source, raw),
];
// Fields that versions before 0.2.2 did not read.
const ADDED_FIELDS = /^(?:importers|distributors|openfda\.(?:brand|generic|substance|manufacturer)_name)$/;

function toRecord(source, raw, compiled) {
  if (source === 'consumer') {
    const r = normalizeCpsc(raw, compiled, { soften: true });
    return { reasons: r.matchReasons, recall: { raw, source: SOURCES[source], recallNumber: r.recallNumber ? String(r.recallNumber) : null, date: iso(r.recallDate), title: cut(r.title), product: cut((raw.Products ?? []).map((p) => p.Name).filter(Boolean).join('; ')), reason: cut(r.hazards.join('; ')), remedy: cut(r.remedies.join('; ')), classification: null, url: r.url || null } };
  }
  const r = normalizeFda(raw, source, compiled, { names: true });
  const number = r.recallNumber ? String(r.recallNumber) : null;
  return { reasons: r.matchReasons, recall: { raw, source: SOURCES[source], recallNumber: number, date: iso(r.reportDate), title: cut(r.productDescription), product: null, reason: cut(r.reasonForRecall), remedy: null, classification: r.classification || null, url: number ? `https://api.fda.gov/${source}/enforcement.json?search=recall_number:%22${encodeURIComponent(number)}%22` : null } };
}

// Where the recall says what the product is. A name that is only found elsewhere (in the hazard, in the
// reason, in the name of the firm) is a weaker sign: "milk" in "undeclared milk" is not a milk recall.
const NAMES_THE_PRODUCT = new Set(['title', 'products.name', 'products.type', 'products.model', 'productDescription']);
const LOT_FIELDS = new Set(['codeInfo', 'moreCodeInfo']);
const looksLikeModel = (s) => /\d/.test(s) && s.replace(/[^\p{L}\p{N}]/gu, '').length >= 4;

const STRONG = 3;
const POSSIBLE = 2;
const OTHER_BRAND = 1;

function rate(kind, term, reason, hasBrand, brandFound) {
  const exact = reason.level === 'exact';
  if (kind === 'upc') return exact ? STRONG : POSSIBLE;
  if (kind === 'brand') return POSSIBLE;
  let level = exact ? STRONG : POSSIBLE;
  const modelLike = kind === 'model' || (!term.includes(' ') && looksLikeModel(term));
  if (modelLike) {
    // A short model such as "500", or one that is only in a list of lot numbers, is often a coincidence.
    if (!looksLikeModel(term) || LOT_FIELDS.has(reason.field)) level = POSSIBLE;
    if (hasBrand && !brandFound) level = POSSIBLE;
  } else {
    if (!NAMES_THE_PRODUCT.has(reason.field)) level = POSSIBLE;
    if (hasBrand && !brandFound) level = OTHER_BRAND;
  }
  return level;
}

// "Oakmere LLC" in the recall for "Oakmere Inc." of the user can be another company, so a person should look. A UPC counts by itself.
const capped = (level, kind, brand) => (brand && !brand.sure && kind !== 'upc' ? Math.min(level, POSSIBLE) : level);

const readDays = (v) => {
  if (v === undefined || v === null || v === '') return 365;
  if (!Number.isInteger(v) || v < 1 || v > MAX_DAYS) throw new Error(`daysBack must be a whole number from 1 to ${MAX_DAYS}. Nothing was checked.`);
  return v;
};
const readMax = (v) => {
  if (v === undefined || v === null || v === '') return 5;
  if (!Number.isInteger(v) || v < 1 || v > MAX_RECALLS) throw new Error(`maxRecallsPerProduct must be a whole number from 1 to ${MAX_RECALLS}. Nothing was checked.`);
  return v;
};

// Reads the input without any request, so that a wrong input costs no time.
export function readInput(input = {}) {
  const { products, duplicates } = readProducts(input);
  const daysBack = readDays(input.daysBack);
  const max = readMax(input.maxRecallsPerProduct);
  const asked = input.sources?.length ? [...new Set(input.sources)] : ['consumer', 'food', 'drug'];
  const wrong = asked.filter((s) => !(s in SOURCES));
  if (wrong.length) throw new Error(`Unknown source: ${wrong.join(', ')}. Use consumer, food, drug or device. Nothing was checked.`);
  const ignore = new Set((input.ignoreRecallNumbers ?? []).map((x) => String(x).trim().toLowerCase()).filter(Boolean));
  return { products, duplicates, daysBack, max, sources: asked, ignore };
}

// -> [[what the user wrote, [how the recalls write it]]], for the recalls that are shown.
export function writingsOf(recalls) {
  const out = new Map();
  for (const { given, recall } of recalls.filter((x) => x.match !== 'other_brand').flatMap((x) => x.writtenAs ?? [])) { const all = out.get(given) ?? new Map(); if (!all.has(recall.toLowerCase())) all.set(recall.toLowerCase(), recall); out.set(given, all); }
  return [...out].map(([given, all]) => [given, [...all.values()]]);
}
// The same for a company with another legal form: "Oakmere Inc." -> ["Oakmere, LLC"]. It can be somebody else.
export function formsOf(recalls) {
  const out = new Map();
  for (const { given, recall } of recalls.flatMap((x) => x.otherForm ?? [])) out.set(given, (out.get(given) ?? new Map()).set(recall.toLowerCase(), recall));
  return [...out].map(([given, all]) => [given, [...all.values()]]);
}
// The same for names whose two parts stand apart: "J Crew sweater" -> [["J. Crew", "Sweaters"]].
export function partsOf(recalls) {
  const out = new Map();
  for (const { given, first, rest } of recalls.flatMap((x) => x.apart ?? [])) out.set(given, (out.get(given) ?? new Map()).set(`${first}\n${rest}`.toLowerCase(), [first, rest]));
  return [...out].map(([given, all]) => [given, [...all.values()]]);
}
// "bedrail" also finds "Bed Rails", "bedrails" also "Bed Rail". For names only: "Fernmoor" is not the brand "Fernmoors".
const pluralKeys = (key) => (!key ? [] : /[^s]s$/.test(key) && key.length > 4 ? [key, key.slice(0, -1)] : [key, `${key}s`]);

export async function check(job, options = {}) {
  const { products, daysBack, max, sources, ignore } = job;
  const now = options.now ?? Date.now();

  // One term can belong to several products. The matching reports a term once, in its first spelling.
  const terms = new Map(); // folded -> first spelling
  const term = (v) => { const f = fold(v).trim(); if (!terms.has(f)) terms.set(f, v); return terms.get(f); };
  const users = new Map(); // term -> [[product, kind]]
  for (const p of products) {
    const kinds = [['upc', p.upc], ['model', p.model], ['name', p.name], ['rest', p.rest], ['brand', p.brand]].filter(([, v]) => v);
    for (const [kind, v] of kinds) {
      const t = term(v);
      if (!users.has(t)) users.set(t, []);
      users.get(t).push([p, kind]);
    }
  }
  const compiled = compileKeywords([...terms.values()]);
  // The brand and the name are also looked up in another writing: "J Crew" for "J. Crew", "bedrails" for "Bed Rail".
  const brandKeys = new Map(products.map((p) => [p, [brandKey(p.brand)].filter(Boolean)]));
  const nameKeys = new Map(products.map((p) => [p, [p.name, p.rest].filter(Boolean).map((given) => ({ given, keys: pluralKeys(brandKey(given)) }))]));
  const wanted = wantedKeys([...[...brandKeys.values()].flat(), ...[...nameKeys.values()].flat().flatMap((w) => w.keys)]);

  // "J Crew sweater" or "sweater J Crew" in one box: the brand and the product stand apart in the recall.
  const twoParts = new Map(products.filter((p) => !p.brand).map((p) => [p, [...cuts(p.name), ...lastCuts(p.name)]]).filter(([, c]) => c.length));
  const firstKeys = new Set([...twoParts.values()].flat().map((c) => c.key));
  const restOf = new Map(); // rest -> ready to be looked for
  const readyRest = (rest) => { if (!restOf.has(rest)) restOf.set(rest, [compileKeywords([rest]), wantedKeys(pluralKeys(brandKey(rest)))]); return restOf.get(rest); };

  const settled = await Promise.allSettled(sources.map((s) => (options.read ?? readSource)(s, daysBack, { ...options, now })));
  const failed = settled.flatMap((s, i) => (s.status === 'rejected' ? [{ source: SOURCES[sources[i]], problem: s.reason.message }] : []));
  if (failed.length === sources.length) throw new Error(`No recall list could be read: ${failed.map((f) => `${f.source} (${f.problem})`).join('; ')}. Nothing was checked and no product was charged. Try again later.`);

  const found = new Map(products.map((p) => [p, []]));
  const unclear = new Set(); // rows in which a company of the lists begins later than the row: "heater by Oakmere Inc"
  const elsewhere = new Map(); // row -> the recalls that have the company, but not the product behind it
  const notThis = (p, w, raw, source) => elsewhere.set(p, [...(elsewhere.get(p) ?? []), { company: w.text, recall: toRecord(source, raw, []).recall }]);
  const recordsRead = {};
  settled.forEach((s, i) => {
    if (s.status === 'rejected') return;
    const source = sources[i];
    const raws = s.value.filter((r) => !ignore.has(String(r.RecallNumber ?? r.recall_number ?? '').toLowerCase()));
    recordsRead[SOURCES[source]] = s.value.length;
    const texts = raws.map((r) => fold((source === 'consumer' ? cpscText(r) : fdaText(r)).filter(Boolean).join('\n')));
    const written = raws.map((r) => writtenBrands(nameFields(source, r), wanted));
    const otherWriting = (keys, given, n) => keys.flatMap((k) => written[n].get(k) ?? []).find((w) => sameWriting(given, w.text)) ?? null;
    const holders = new Map(); // key -> the numbers of the records that have it
    written.forEach((m, n) => { for (const k of m.keys()) holders.set(k, [...(holders.get(k) ?? []), n]); });
    const note = (given, w) => (w?.sure ? [{ given, recall: w.text }] : []);
    const firms = companyIndex(source, raws, products.flatMap((p) => [p.company ?? p.inName?.company, ...p.others, ...(p.later ?? []), ...(p.two ? [p.two.first, ...p.two.cuts.map((t) => t.company)] : [])]).filter(Boolean));
    for (const p of products) if (p.later?.some((c) => firms.get(c.key)?.size)) unclear.add(p);
    // The second name of a company with two, in the brand column. Up to 0.2.8 only the first one was looked for.
    const secondIn = (p, n) => { for (const x of p.others) { const c = sameCompany(firms, x, n); if (c) return { ...c, rule: Math.max(c.rule ?? 0, 9) }; } return null; };
    // How this record writes the brand when it does not have it as given: other dots and spaces, or another legal form.
    const brandIn = (p, n) => { const w = otherWriting(brandKeys.get(p), p.brand, n); if (w) return { ...w, sure: true }; const c = sameCompany(firms, p.company, n) ?? secondIn(p, n); return c && { ...c, company: true }; };
    // What the answer says about it. byCompany: a version before 0.2.6 did not find this. rule 7 to 10: nor did one before 0.2.7, 0.2.8, 0.2.9 or 0.2.11.
    const about = (given, w, byRest = false, rule = 0) => ({ ...(w && !w.sure ? { otherForm: { given, recall: w.text } } : {}), ...(w?.company || byRest ? { byCompany: true } : {}), ...(w?.rule || rule ? { rule: Math.max(w?.rule ?? 0, rule) } : {}) });
    const aboutRow = (p, w, byRest) => about(p.brand, w, byRest, !byRest ? 0 : p.company.v7 ? 8 : p.company.whole ? 7 : 0);
    const seen = new Set(); // "record product" pairs that the search terms found
    const withBrand = new Set(); // pairs in which the brand stands as the user wrote it
    for (const [n, some] of candidates(texts, compiled)) {
      const { reasons, recall } = toRecord(source, raws[n], some);
      if (!reasons.length) continue;
      const brands = brandsOf(source, raws[n], some);
      const hits = new Map(); // product -> [[kind, reason]]
      for (const reason of reasons) {
        for (const [p, kind] of users.get(reason.keyword)) {
          if (!hits.has(p)) hits.set(p, []);
          hits.get(p).push([kind, reason]);
        }
      }
      for (const [p, all] of hits) {
        const inText = all.some(([kind, r]) => kind === 'brand' && r.level === 'exact');
        const asGiven = inText || all.some(([kind, r]) => kind === 'brand' && brands.has(r.keyword));
        if (asGiven) withBrand.add(`${n} ${p.position}`);
        const other = p.brand && !asGiven ? brandIn(p, n) : null;
        const brandFound = asGiven || Boolean(other);
        // "Joyin 16154": a number that was cut out of the name says nothing in a recall of somebody else.
        const own = all.filter(([kind]) => (kind === 'rest' ? brandFound || !modelLike(p.rest) : kind !== 'brand' || !(p.name || p.model || p.upc)))
          .map(([kind, r]) => [kind === 'rest' ? 'name' : kind, r, kind === 'rest']);
        if (!own.length) continue;
        const rated = own.map(([kind, r, rest]) => ({ kind, r, rest, level: capped(rate(kind, r.keyword, r, Boolean(p.brand), brandFound), kind, other) })).sort((a, b) => b.level - a.level || Number(a.rest) - Number(b.rest)); // the whole name before the name without its brand
        const best = rated[0];
        seen.add(`${n} ${p.position}`);
        found.get(p).push({
          level: best.level,
          recall: { match: best.level === STRONG ? 'match' : best.level === POSSIBLE ? 'possible_match' : 'other_brand', ...recall, matchedOn: [...new Set(rated.filter((x) => x.level === best.level).map((x) => x.kind))], matchedText: best.r.matchedText, foundIn: best.r.field, context: best.r.snippet, brandFound: p.brand ? brandFound : null, byAddedName: ADDED_FIELDS.test(best.r.field) || (asGiven && !inText), writtenAs: note(p.brand, other), ...(rated.every((x) => x.rest) ? { withoutBrand: p.rest } : {}), ...aboutRow(p, other, p.restByCompany && rated.every((x) => x.rest)) },
        });
      }
    }
    // Recalls that the search terms did not find, because the name (or a brand without a name) is written another way.
    // Never more than possible.
    for (const p of products) {
      const byName = Boolean(p.name);
      if (!byName && (!p.brand || p.model || p.upc)) continue;
      for (const { given, keys } of byName ? nameKeys.get(p) : [{ given: p.brand, keys: brandKeys.get(p) }]) {
        for (const n of new Set(keys.flatMap((k) => holders.get(k) ?? []))) {
          const pair = `${n} ${p.position}`;
          const w = seen.has(pair) ? null : otherWriting(keys, given, n);
          if (!w) continue;
          const brand = byName && p.brand && !withBrand.has(pair) ? brandIn(p, n) : null;
          const brandFound = !byName || withBrand.has(pair) || Boolean(brand);
          if (given === p.rest && modelLike(p.rest) && !brandFound) continue;
          const level = p.brand && !brandFound ? OTHER_BRAND : POSSIBLE;
          const { recall } = toRecord(source, raws[n], []);
          found.get(p).push({ level, recall: { match: level === POSSIBLE ? 'possible_match' : 'other_brand', ...recall, matchedOn: [byName ? 'name' : 'brand'], matchedText: w.text, foundIn: w.field, context: w.text, brandFound: p.brand ? brandFound : null, byAddedName: false, writtenAs: [...note(given, { ...w, sure: true }), ...note(p.brand, brand)], ...(byName && given === p.rest ? { withoutBrand: p.rest } : {}), ...aboutRow(p, brand, p.restByCompany && given === p.rest) } });
          seen.add(pair);
        }
      }
    }
    // The names whose two parts stand apart in one recall. With the brand behind, only where a brand stands for certain.
    const firsts = firstWords(source, raws, firstKeys);
    for (const [p, some] of twoParts) {
      for (const c of some) {
        for (const [n, ways] of firsts.get(c.key) ?? []) {
          const pair = `${n} ${p.position}`;
          const first = seen.has(pair) ? null : ways.find((w) => (!c.last || w.own) && sameWriting(c.first, w.text))?.text;
          if (!first) continue;
          const rest = namesRest(source, raws[n], ...readyRest(c.rest), c.rest);
          if (!rest) continue;
          seen.add(pair);
          const { recall } = toRecord(source, raws[n], []);
          found.get(p).push({ level: POSSIBLE, recall: { match: 'possible_match', ...recall, matchedOn: ['name'], matchedText: rest.text, foundIn: rest.field, context: `${first} ... ${rest.text}`, brandFound: null, byAddedName: false, writtenAs: [], apart: { given: p.name, first, rest: rest.text, ...(c.last ? { last: true } : {}) } } });
        }
      }
    }
    // Last, a row with only a company in it, or a company in the one box: "Oakmere Foods Inc." for "Oakmere Foods, Inc.".
    // With a product behind the company, the recall has to name that product as well.
    for (const p of products) {
      const alone = p.company && !p.name && !p.model && !p.upc;
      const one = alone ? { company: p.company, first: p.brand, rest: '' } : p.inName;
      if (!one) continue;
      const asked = [one.company, ...(alone ? p.others : [])];
      for (const n of new Set(asked.flatMap((c) => [...(firms.get(c.key)?.keys() ?? [])]))) {
        const pair = `${n} ${p.position}`;
        if (seen.has(pair)) continue;
        const w = { ...(sameCompany(firms, one.company, n) ?? secondIn(p, n)), company: true };
        const rest = one.rest ? namesRest(source, raws[n], ...readyRest(one.rest), one.rest) : null;
        if (one.rest && !rest) { notThis(p, w, raws[n], source); continue; }
        seen.add(pair);
        const { recall } = toRecord(source, raws[n], []);
        const at = rest ? { matchedText: rest.text, foundIn: rest.field, context: `${w.text} ... ${rest.text}`, writtenAs: [], apart: { given: p.name, first: w.text, rest: rest.text } } : { matchedText: w.text, foundIn: w.field, context: w.text, writtenAs: note(one.first, w) };
        found.get(p).push({ level: POSSIBLE, recall: { match: 'possible_match', ...recall, matchedOn: [alone ? 'brand' : 'name'], brandFound: alone ? true : null, byAddedName: false, ...at, ...about(one.first, w, false, alone ? 0 : one.company.v7 ? 8 : 7) } });
      }
    }
    // "Oakmere Inc dba Fernway lamp" in the one box. A recall of Oakmere is left out only when it is certain that "lamp" is the
    // product, and it has none: the recall itself gives "Fernway" as the other name, or the user wrote a legal form there.
    for (const p of products) {
      const a = p.two;
      if (!a) continue;
      const product = (n, t) => (isProduct(t.rest) ? namesRest(source, raws[n], ...readyRest(t.rest), t.rest) : null);
      for (const n of new Set([a.first, ...a.cuts.map((t) => t.company)].flatMap((c) => [...(firms.get(c?.key)?.keys() ?? [])]))) {
        const pair = `${n} ${p.position}`;
        if (seen.has(pair)) continue;
        let w = a.first && sameCompany(firms, a.first, n); let rest = null; let by = null;
        if (w) {
          const others = otherNames(source, raws[n], a.first);
          const cut = a.sure ?? a.cuts.find((t) => others.has(t.company.key));
          for (const t of cut ? [cut] : a.cuts) { rest = product(n, t); if (rest) { by = t; break; } }
          if (cut && isProduct(cut.rest) && !rest) { notThis(p, w, raws[n], source); continue; }
          // Up to 0.2.8 the first name was found only with a legal form behind it.
          w = { ...w, rule: a.first.forms.length ? Math.max(w.rule ?? 0, a.first.v7 ? 8 : 7) : Math.max(w.rule ?? 0, 9) };
        } else {
          by = a.cuts.find((t) => !t.weak && (w = sameCompany(firms, t.company, n)));
          if (!by) continue;
          if (isProduct(by.rest)) { rest = product(n, by); if (!rest) { notThis(p, w, raws[n], source); continue; } } else if (by.rest) continue;
          w = { ...w, rule: Math.max(w.rule ?? 0, 9) };
        }
        if (a.late) w = { ...w, rule: 10 };
        const { recall } = toRecord(source, raws[n], []);
        const names = rest ? p.name.slice(0, p.name.lastIndexOf(by.rest)).replace(/[\s\-\u2010-\u2015|:;,/]+$/u, '') : p.name; // without the product
        const at = rest ? { matchedText: rest.text, foundIn: rest.field, context: `${w.text} ... ${rest.text}`, writtenAs: [], apart: { given: p.name, first: w.text, rest: rest.text } } : { matchedText: w.text, foundIn: w.field, context: w.text, writtenAs: note(p.name, w) };
        found.get(p).push({ level: POSSIBLE, recall: { match: 'possible_match', ...recall, matchedOn: ['name'], brandFound: null, byAddedName: false, ...at, ...about(names, { ...w, company: true }) } });
      }
    }
  });

  const from = iso(new Date(now - daysBack * 86_400_000).toISOString());
  const to = iso(new Date(now).toISOString());
  const results = products.map((p) => {
    const hits = found.get(p).sort((a, b) => b.level - a.level || String(b.recall.date).localeCompare(String(a.recall.date)) || String(b.recall.recallNumber).localeCompare(String(a.recall.recallNumber)));
    const warnings = [...p.warnings];
    // Seven words with a company in front are not one long name. When no recall names this company, that is an answer. When one
    // does, but not with this product, the user may only have another word for it, so a long row stays "not checked".
    const longName = p.longName && !(p.companyAndShort && !elsewhere.has(p) && !unclear.has(p));
    const nothingToSearch = p.empty || ((longName || p.notEnglish) && !p.model && !p.upc);
    if (longName) warnings.push(`The name has more than 6 words. A recall has to contain them in this order, so it is rarely found. Use a short name such as "space heater".${nothingToSearch ? '' : ' The other fields were checked.'}`);
    if (p.notEnglish) warnings.push(`${NOT_ENGLISH}${nothingToSearch ? '' : ' The other fields were checked.'}`);
    if (p.empty) warnings.push('No usable name, model, UPC or brand is left in this row.');
    warnings.push(...writingsOf(hits.map((h) => h.recall)).map(([given, all]) => `"${given}" is also written ${all.slice(0, 3).map((w) => `"${w}"`).join(', ')} in the recalls. It was taken as the same name.`));
    warnings.push(...formsOf(hits.map((h) => h.recall)).map(([given, all]) => `The recalls name ${all.slice(0, 3).map((w) => `"${w}"`).join(', ')}. The name is that of "${given}", the legal form or the country is not. Check that it is the same company.`));
    warnings.push(...partsOf(hits.map((h) => h.recall)).map(([given, all]) => `Some recalls do not have "${given}" as one name. They say ${all.slice(0, 3).map(([a, b]) => `"${a}" and "${b}"`).join(', or ')} apart from each other.`));
    // "No match" for "Oakmere Inc lamp" must not hide that Oakmere has a recall: the user may have another word for the product.
    const rest = hits.length ? [] : (elsewhere.get(p) ?? []).sort((a, b) => String(b.recall.date).localeCompare(String(a.recall.date)) || String(b.recall.recallNumber).localeCompare(String(a.recall.recallNumber)));
    if (rest.length) warnings.push(`The recalls name "${rest[0].company}" ${rest.length === 1 ? 'once' : `${rest.length} times`}, but not with this product: ${rest.slice(0, 3).map((x) => x.recall.recallNumber ?? x.recall.title).join(', ')}${rest.length > 3 ? ' and others' : ''}. Look at them if the product can have another name.`);
    let status;
    if (hits.length) status = hits[0].recall.match;
    else status = failed.length || nothingToSearch ? 'not_checked' : 'no_match';
    return {
      status,
      position: p.position, id: p.id, name: p.name, brand: p.brand, model: p.model, upc: p.upc,
      recallsFound: hits.length, matches: hits.filter((h) => h.level === STRONG).length, possibleMatches: hits.filter((h) => h.level === POSSIBLE).length, newestRecallDate: hits.map((h) => h.recall.date).filter(Boolean).sort().at(-1) ?? null,
      recalls: hits.slice(0, max).map((h) => h.recall),
      searchedFrom: from, searchedTo: to,
      sourcesChecked: sources.map((s) => SOURCES[s]).filter((s) => s in recordsRead),
      sourcesNotChecked: failed.map((f) => f.source),
      warnings,
      ...(rest.length ? { sameCompanyOnly: rest.map((x) => ({ company: x.company, recallNumber: x.recall.recallNumber, date: x.recall.date, url: x.recall.url })) } : {}),
      // A result is charged only when every source was read and there was something to search for.
      charged: !failed.length && status !== 'not_checked',
    };
  });
  const counts = Object.fromEntries(STATUSES.map((s) => [s, results.filter((r) => r.status === s).length]));
  return {
    results,
    summary: {
      products: results.length, ...counts, duplicatesRemoved: job.duplicates, searchedFrom: from, searchedTo: to, recallsRead: recordsRead,
      sourcesNotChecked: failed.map((f) => `${f.source}: ${f.problem}`),
      note: 'A match is by text. Compare brand, model, dates and lot codes with the recall notice before you act. "no_match" does not show that a product is safe. Vehicles, meat, poultry and egg products are not covered. FDA data: https://open.fda.gov, updated weekly, not for emergency alerts.',
    },
  };
}

export const run = (input, options) => check(readInput(input), options);
