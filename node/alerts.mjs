#!/usr/bin/env node
// Watch five keyless U.S. government data sources from one script.
// No dependencies. Node 18 or newer. Same commands and output as python/alerts.py:
//
//   node node/alerts.mjs federal-register --term tariff --type RULE --days 14
//   node node/alerts.mjs fda --product food --match peanut --match milk
//   node node/alerts.mjs cpsc --match battery --days 30
//   node node/alerts.mjs nhtsa --vehicle "honda,accord,2020"
//   node node/alerts.mjs usaspending --term cybersecurity --min-amount 100000
//
// Exit codes: 0 = done, 1 = request failed, 2 = bad arguments,
// 3 = done, but at least one vehicle could not be checked.

import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const USER_AGENT = 'us-public-data-alerts-starter/1.0';
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const FR_TYPES = ['RULE', 'PRORULE', 'NOTICE', 'PRESDOCU'];
const FR_FIELDS = ['title', 'type', 'abstract', 'document_number', 'html_url',
  'publication_date', 'agencies', 'effective_on', 'comments_close_on'];
const SPENDING_FIELDS = ['Award ID', 'Recipient Name', 'Award Amount', 'Awarding Agency',
  'Awarding Sub Agency', 'Base Obligation Date', 'Start Date', 'End Date', 'Description',
  'generated_internal_id'];

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const iso = (date) => date.toISOString().slice(0, 10);
const daysBefore = (date, days) => new Date(date.getTime() - days * 86400000);

// GET (or POST when body is given) and decode JSON. Retries 429 and 5xx twice.
export async function getJson(url, body, retryDelay = 1000) {
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  const where = url.split('?')[0];
  for (let attempt = 1; ; attempt += 1) {
    let res;
    try {
      res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(90000),
      });
    } catch (err) {
      if (attempt === 3) throw new ApiError(null, `Could not reach ${where}: ${err.cause?.message ?? err.message}`);
    }
    if (res?.ok) return res.json();
    if (res && (!RETRY_STATUS.has(res.status) || attempt === 3)) {
      throw new ApiError(res.status, `HTTP ${res.status} from ${where}: ${(await res.text()).slice(0, 200)}`);
    }
    await sleep(retryDelay * attempt);
  }
}

// True if any word or phrase appears as whole words. The last word may also be a
// regular plural: charger/chargers, watch/watches, battery/batteries.
export function matches(words, ...texts) {
  if (!words?.length) return true;
  const haystack = texts.filter(Boolean).join(' ').toLowerCase();
  return words.some((word) => {
    const parts = word.toLowerCase().split(/\s+/).filter(Boolean)
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!parts.length) return false;
    const last = parts.pop();
    parts.push(/[^aeiou]y$/.test(last) ? `${last.slice(0, -1)}(?:y|ies)` : `${last}(?:s|es)?`);
    return new RegExp(`(?<![a-z0-9])${parts.join('[\\s-]+')}(?![a-z0-9])`).test(haystack);
  });
}

const record = (source, id, date, title, summary, url, details) => ({
  source, id, date: date ?? null, title: title ?? null, summary: summary ?? null, url: url ?? null, details,
});
const names = (items) => (items ?? []).map((i) => i.Name).filter(Boolean);

// --- One generator per source. Newest records come first where the API can sort. ---

async function* federalRegister(opts, today) {
  const params = new URLSearchParams({
    per_page: '100', order: 'newest', 'conditions[publication_date][gte]': iso(daysBefore(today, opts.days)),
  });
  for (const t of opts.types ?? []) params.append('conditions[type][]', t);
  const terms = (opts.terms ?? []).map((t) => t.trim()).filter(Boolean);
  // A space means AND and "|" means OR. Quote phrases only: quoting a single
  // word switches off matching of its other forms.
  if (terms.length) params.set('conditions[term]', terms.map((t) => (t.includes(' ') ? `"${t}"` : t)).join(' | '));
  for (const f of FR_FIELDS) params.append('fields[]', f);
  let url = `https://www.federalregister.gov/api/v1/documents.json?${params}`;
  while (url) {
    const body = await getJson(url);
    for (const r of body.results ?? []) {
      yield record('federal-register', r.document_number, r.publication_date, r.title, r.abstract, r.html_url, {
        type: r.type ?? null,
        agencies: (r.agencies ?? []).map((a) => a.name).filter(Boolean),
        effective_on: r.effective_on ?? null,
        comments_close_on: r.comments_close_on ?? null,
      });
    }
    url = body.next_page_url;
  }
}

async function* fda(opts, today) {
  const ymd = (d) => iso(d).replaceAll('-', '');
  const base = `https://api.fda.gov/${opts.product}/enforcement.json`;
  const window = `report_date:[${ymd(daysBefore(today, opts.days))}+TO+${ymd(today)}]`;
  for (let skip = 0; skip <= 25000; skip += 1000) {
    let body;
    try {
      body = await getJson(`${base}?search=${window}&limit=1000&skip=${skip}&sort=report_date:desc`);
    } catch (err) {
      if (err.status === 404) return; // openFDA answers 404 when nothing matches
      throw err;
    }
    const rows = body.results ?? [];
    for (const r of rows) {
      if (!matches(opts.match, r.product_description, r.recalling_firm, r.reason_for_recall)) continue;
      yield record('fda', `${opts.product}:${r.recall_number}`,
        r.report_date.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3'), r.product_description, r.reason_for_recall,
        `${base}?search=recall_number:%22${r.recall_number}%22`, {
          classification: r.classification ?? null,
          status: r.status ?? null,
          firm: r.recalling_firm ?? null,
          distribution: r.distribution_pattern ?? null,
        });
    }
    if (rows.length < 1000) return;
  }
}

// CPSC reports a fault with HTTP 200 and one record (seen December 30, 2026). Read as a recall, it looks like "no recalls".
const cpscFault = (rows) => !Array.isArray(rows) || rows.some((r) => /^\s*error\b.*\brecalls?\b/i.test(r?.Title ?? ''))
  || (rows.length > 0 && rows.every((r) => !(r?.RecallNumber || r?.RecallID)));

async function* cpsc(opts, today) {
  const rows = await getJson('https://www.saferproducts.gov/RestWebServices/Recall?format=json'
    + `&LastPublishDateStart=${iso(daysBefore(today, opts.days))}&LastPublishDateEnd=${iso(today)}`);
  if (cpscFault(rows)) throw new ApiError(null, 'CPSC answered with an error instead of recalls. This does not mean that there are none. Try again later.');
  const stamp = (r) => String(r.LastPublishDate);
  rows.sort((a, b) => (stamp(a) < stamp(b) ? 1 : stamp(a) > stamp(b) ? -1 : 0));
  for (const r of rows) {
    const products = names(r.Products);
    if (!matches(opts.match, r.Title, r.Description, ...products, ...names(r.Manufacturers))) continue;
    yield record('cpsc', String(r.RecallNumber), stamp(r).slice(0, 10), r.Title, r.Description, r.URL, {
      recall_date: String(r.RecallDate).slice(0, 10),
      products,
      hazards: names(r.Hazards),
      remedies: names(r.Remedies),
      upcs: (r.ProductUPCs ?? []).map((u) => u.UPC).filter(Boolean),
    });
  }
}

// NHTSA compares names to the letter: "f150" gets the same HTTP 400 as a car that does not exist, "F-150" has recalls.
export function spellings(name) {
  const forms = [
    name.replaceAll(' ', '-'), // cr v -> cr-v
    name.replace(/(?<=\p{L})(?=[0-9])/gu, '-'), // f150 -> f-150
    name.replace(/(?<=\p{L})(?=[0-9])/gu, ' '), // model3 -> model 3
    name.replaceAll('-', ' '), // silverado-1500 -> silverado 1500
    name.replace(/[ -]/g, ''), // rav-4 -> rav4
  ];
  return [...new Set(forms)].filter((form) => form !== name);
}
// The same letters and digits: "F-150" and "f150" are one name, "F-250" is another.
const lettersAndDigits = (name) => String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const sameName = (a, b) => lettersAndDigits(a) === lettersAndDigits(b);
const NOTHING_FOUND = 'NHTSA has nothing under this name. Either the vehicle has no recalls or NHTSA writes the name differently. '
  + 'Hybrids and plug-ins can have a name and recalls of their own, such as CAMRY HYBRID.';
const MERCEDES_HINT = ' NHTSA has this make as MERCEDES-BENZ and files recalls under the number of the model: GLE350, not GLE.';

// Mercedes-Benz stands under two spellings with different recalls. 2022: "GLE350" has three and "GLE 350" has four others,
// one of them for the fuel pump. It is one car, so both have to be read.
export function twins(make, model) {
  if (!sameName(make, 'mercedes-benz')) return [];
  const forms = ['', ' '].map((gap) => model.replace(/(?<=\p{L})[ -]?(?=[0-9])/u, gap));
  return [...new Set(forms)].filter((form) => form !== model);
}

// The rows under exactly this name, or null if NHTSA answers with HTTP 400.
async function recallsUnder(make, model, year) {
  try {
    return (await getJson(`https://api.nhtsa.gov/recalls/recallsByVehicle?${new URLSearchParams({ make, model, modelYear: year })}`)).results ?? [];
  } catch (err) {
    if (err.status !== 400) throw err;
    return null;
  }
}

async function vehicleRecalls(make, model, year) {
  // Another spelling counts only if NHTSA's own name is the same, so another model never slips in.
  const sameCar = (r) => sameName(r.Make, make) && sameName(r.Model, model);
  const asked = new Set();
  const maker = sameName(make, 'mercedes-benz') ? 'mercedes-benz' : make;
  // The twins come first: "AMG GLE 53" is AMG GLE53 at NHTSA, and spellings() changes every space or none.
  const models = [...new Set([...twins(maker, model), ...spellings(model)])];
  const others = [...models.map((m) => [maker, m]), ...spellings(maker).map((m) => [m, model])].slice(0, 4);
  for (const [i, [mk, md]] of [[maker, model], ...others].entries()) {
    asked.add(`${mk}|${md}`);
    const rows = await recallsUnder(mk, md, year);
    if (!rows || (i > 0 && !(rows.length && rows.every(sameCar)))) continue;
    // A failed request ends in an error here: half of the recalls must not look like all of them.
    for (const form of twins(mk, md).filter((f) => !asked.has(`${mk}|${f}`))) {
      const more = await recallsUnder(mk, form, year) ?? [];
      rows.push(...more.filter(sameCar)); // search() drops a campaign that is under both
    }
    return rows;
  }
  throw new ApiError(400, NOTHING_FOUND + (/^mercedes/i.test(make) ? MERCEDES_HINT : ''));
}

async function* nhtsa(opts, today, notChecked) {
  for (const [make, model, year] of opts.vehicles) {
    const vehicle = `${make} ${model} ${year}`;
    let rows;
    try {
      rows = await vehicleRecalls(make, model, year);
    } catch (err) {
      // An unknown make/model/year and a vehicle without recalls both give an HTTP 400 here.
      // Report it: "could not check" must never look like "no recalls".
      notChecked.push({ vehicle, error: err.message });
      continue;
    }
    for (const r of rows) {
      const [day, month, yyyy] = r.ReportReceivedDate.split('/'); // day first
      const campaign = r.NHTSACampaignNumber;
      yield record('nhtsa', `${campaign}|${make}|${model}|${year}`.toLowerCase(), `${yyyy}-${month}-${day}`,
        r.Component, r.Summary, `https://api.nhtsa.gov/recalls/campaignNumber?campaignNumber=${campaign}`, {
          vehicle,
          campaign,
          consequence: r.Consequence ?? null,
          remedy: r.Remedy ?? null,
          park_it: r.parkIt ?? null,
          park_outside: r.parkOutSide ?? null,
        });
    }
  }
}

async function* usaspending(opts, today) {
  const filters = {
    award_type_codes: ['A', 'B', 'C', 'D'], // contracts
    // Without new_awards_only, old contracts that were merely modified come back too.
    time_period: [{ start_date: iso(daysBefore(today, opts.days)), end_date: iso(today), date_type: 'new_awards_only' }],
  };
  if (opts.terms?.length) filters.keywords = opts.terms;
  if (opts.min_amount) filters.award_amounts = [{ lower_bound: opts.min_amount }];
  if (opts.agency) filters.agencies = [{ type: 'awarding', tier: 'toptier', name: opts.agency }];
  for (let page = 1; page <= 50; page += 1) {
    const body = await getJson('https://api.usaspending.gov/api/v2/search/spending_by_award/', {
      filters, fields: SPENDING_FIELDS, limit: 100, page, sort: 'Base Obligation Date', order: 'desc', subawards: false,
    });
    const rows = body.results ?? [];
    for (const r of rows) {
      const uid = r.generated_internal_id; // "Award ID" is not unique across agencies
      yield record('usaspending', uid, r['Base Obligation Date'], r['Recipient Name'], r.Description,
        `https://www.usaspending.gov/award/${uid}`, {
          award_id: r['Award ID'] ?? null,
          amount_usd: r['Award Amount'] ?? null,
          agency: r['Awarding Agency'] ?? null,
          sub_agency: r['Awarding Sub Agency'] ?? null,
          start_date: r['Start Date'] ?? null,
          end_date: r['End Date'] ?? null,
        });
    }
    if (rows.length < 100) return;
  }
}

export const SOURCES = { 'federal-register': federalRegister, fda, cpsc, nhtsa, usaspending };

// Returns { records, stopped_at_limit, not_checked }, skipping ids in `seen`.
export async function search(source, opts, { seen = [], limit = 20, today = new Date() } = {}) {
  const day = new Date(`${iso(today)}T00:00:00Z`);
  const done = new Set(seen);
  const result = { records: [], stopped_at_limit: false, not_checked: [] };
  for await (const item of SOURCES[source](opts, day, result.not_checked)) {
    if (done.has(item.id)) continue;
    if (result.records.length === limit) { result.stopped_at_limit = true; break; }
    done.add(item.id);
    result.records.push(item);
  }
  return result;
}

// --- Command line ---

class UsageError extends Error {}

export function parseVehicle(text) {
  const parts = String(text).split(',').map((p) => p.trim());
  if (parts.length !== 3 || !parts.every(Boolean) || !/^\d{4}$/.test(parts[2])) {
    throw new UsageError('--vehicle: use "make,model,year", for example "honda,accord,2020"');
  }
  return parts;
}

function whole(name, text, low, high) {
  const value = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!(value >= low && value <= high)) throw new UsageError(`--${name}: must be a whole number from ${low} to ${high}`);
  return value;
}

function oneOf(name, values, allowed) {
  for (const v of values ?? []) if (!allowed.includes(v)) throw new UsageError(`--${name}: choose from ${allowed.join(', ')}`);
  return values;
}

const text = { type: 'string' };
const many = { type: 'string', multiple: true };
const SHARED = { limit: { ...text, default: '20' }, format: { ...text, default: 'text' }, state: text };
const DAYS = { days: { ...text, default: '30' } };
const OPTIONS = {
  'federal-register': { ...SHARED, ...DAYS, term: many, type: many },
  fda: { ...SHARED, ...DAYS, product: { ...text, default: 'food' }, match: many },
  cpsc: { ...SHARED, ...DAYS, match: many },
  nhtsa: { ...SHARED, vehicle: many },
  usaspending: { ...SHARED, ...DAYS, term: many, 'min-amount': { ...text, default: '0' }, agency: text },
};

export function parseCommand(argv) {
  const [source, ...rest] = argv;
  if (!Object.hasOwn(OPTIONS, source ?? '')) throw new UsageError(`first argument must be one of: ${Object.keys(OPTIONS).join(', ')}`);
  let v;
  try {
    v = parseArgs({ args: rest, options: OPTIONS[source], strict: true }).values;
  } catch (err) { throw new UsageError(err.message); }
  if (source === 'nhtsa' && !v.vehicle) throw new UsageError('--vehicle is required');
  oneOf('format', [v.format], ['text', 'jsonl']);
  return {
    source,
    limit: whole('limit', v.limit, 1, 1000),
    format: v.format,
    state: v.state,
    opts: {
      days: v.days === undefined ? undefined : whole('days', v.days, 1, 365),
      terms: v.term,
      types: oneOf('type', v.type, FR_TYPES),
      product: v.product === undefined ? undefined : oneOf('product', [v.product], ['food', 'drug', 'device'])[0],
      match: v.match,
      vehicles: v.vehicle?.map(parseVehicle),
      min_amount: v['min-amount'] === undefined ? undefined : whole('min-amount', v['min-amount'], 0, 1e12),
      agency: v.agency,
    },
  };
}

export async function main(argv) {
  let cmd;
  try { cmd = parseCommand(argv); } catch (err) { console.error(`error: ${err.message}`); return 2; }
  const { source, state: file, limit } = cmd;
  let state = {};
  let result;
  try {
    if (file && existsSync(file)) state = JSON.parse(readFileSync(file, 'utf8'));
    result = await search(source, cmd.opts, { seen: state[source], limit });
  } catch (err) { console.error(`error: ${err.message}`); return 1; }
  for (const r of result.records) {
    console.log(cmd.format === 'jsonl' ? JSON.stringify(r)
      : `${r.date}  ${r.id}\n  ${(r.title ?? '').split(/\s+/).join(' ').trim().slice(0, 160)}\n  ${r.url}`);
  }
  if (file) {
    state[source] = [...(state[source] ?? []), ...result.records.map((r) => r.id)];
    writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 1)}\n`);
    renameSync(`${file}.tmp`, file);
  }
  const more = result.stopped_at_limit ? `, stopped at --limit ${limit}, more are available` : '';
  console.error(`${source}: ${result.records.length} ${file ? 'new record(s)' : 'record(s)'}${more}`);
  for (const m of result.not_checked) console.error(`COULD NOT CHECK ${m.vehicle} (this does not mean no recalls): ${m.error}`);
  return result.not_checked.length ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
