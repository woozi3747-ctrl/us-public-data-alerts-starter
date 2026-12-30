// Reads the recall lists from the two agencies. A list counts as read only when it is complete:
// anything else throws, so that a fault is never reported as "no recall".
import { FAULT, isFault } from '../cpsc/cpsc-record.js';
import { hasKey, rowId } from '../fda/save.js';

const DAY = 86_400_000;
export const SOURCES = {
  consumer: 'CPSC consumer products',
  food: 'FDA food',
  drug: 'FDA drugs',
  device: 'FDA medical devices',
};
// Both agencies publish every week. A window this long without a single recall is a fault of the source.
const NEVER_EMPTY_DAYS = 60;
const CPSC_CHUNK_DAYS = 180;
const FDA_PAGE = 1000;
const FDA_MAX_SKIP = 25_000; // limit of the API

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);

async function getJson(url, name, { fetchImpl, sleep, timeoutMs }) {
  let problem;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) await sleep(attempt * 3000);
    try {
      const res = await fetchImpl(url, { headers: { accept: 'application/json', 'user-agent': 'us-recall-check-product-list/0.1' }, signal: AbortSignal.timeout(timeoutMs) });
      const text = await res.text();
      let body = null;
      try { body = JSON.parse(text); } catch { /* handled below */ }
      // CPSC reports a fault with HTTP 200 and one record. It is asked again, like any other fault.
      const fault = res.ok && Array.isArray(body) && isFault(body);
      if (res.ok && body !== null && !fault) return body;
      // openFDA answers "no matches" with a 404 and this code. Any other 404 is a fault.
      if (res.status === 404 && body?.error?.code === 'NOT_FOUND') return { results: [], meta: { results: { total: 0 } } };
      problem = fault ? FAULT : res.ok ? `${name} sent a page that is not data` : `${name} answered with error ${res.status}`;
      if (res.status >= 400 && res.status < 500 && ![404, 408, 429].includes(res.status)) break;
    } catch (e) {
      problem = e?.name === 'TimeoutError' ? `${name} did not answer in time` : `could not reach ${name}`;
    }
  }
  throw new Error(problem);
}

async function readCpsc(from, to, net) {
  const rows = [];
  for (let start = from; start <= to; start += CPSC_CHUNK_DAYS * DAY) {
    const end = Math.min(start + (CPSC_CHUNK_DAYS - 1) * DAY, to);
    const body = await getJson(`https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallDateStart=${ymd(start)}&RecallDateEnd=${ymd(end)}`, 'CPSC', net);
    if (!Array.isArray(body)) throw new Error('CPSC sent an answer in an unknown form');
    rows.push(...body);
  }
  return rows;
}

async function readFda(kind, from, to, net) {
  const search = `report_date:[${ymd(from).replaceAll('-', '')}+TO+${ymd(to).replaceAll('-', '')}]`;
  const rows = [];
  let total = null;
  for (let skip = 0; skip <= FDA_MAX_SKIP; skip += FDA_PAGE) {
    const body = await getJson(`https://api.fda.gov/${kind}/enforcement.json?search=${search}&limit=${FDA_PAGE}&skip=${skip}&sort=report_date:desc`, 'openFDA', net);
    if (!Array.isArray(body.results)) throw new Error('openFDA sent an answer in an unknown form');
    total ??= body.meta?.results?.total ?? null;
    rows.push(...body.results);
    if (body.results.length < FDA_PAGE || (total !== null && rows.length >= total)) break;
  }
  if (total !== null && rows.length < total) throw new Error(`openFDA sent ${rows.length} of ${total} reports`);
  return rows;
}

// -> { rows: raw records without repeats, from, to }
export async function readSource(source, daysBack, options = {}) {
  const net = { fetchImpl: options.fetch ?? globalThis.fetch, sleep: options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), timeoutMs: options.timeoutMs ?? 60_000 };
  const to = options.now ?? Date.now();
  const from = to - daysBack * DAY;
  const raw = source === 'consumer' ? await readCpsc(from, to, net) : await readFda(source, from, to, net);
  if (!raw.length && daysBack >= NEVER_EMPTY_DAYS) throw new Error(`${SOURCES[source]}: the list came back empty, which cannot be right for ${daysBack} days`);
  const key = source === 'consumer' ? ['RecallNumber'] : ['recall_number'];
  const seen = new Set();
  // The FDA also writes "N/A" for a number that is not given yet. Two of them are two recalls, not one.
  return raw.map((r) => (source !== 'consumer' && r.recall_number && !/\d/.test(r.recall_number) ? { ...r, recall_number: '' } : r)).filter((r) => { const k = rowId(r, hasKey(r, key) ? key : ['']); return !seen.has(k) && seen.add(k); });
}
