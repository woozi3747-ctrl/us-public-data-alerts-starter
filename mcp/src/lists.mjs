// Reads the recall lists of CPSC and the FDA for one period. A list counts as read only when it is complete.
// Anything else throws, so that a fault is never reported as "no recall".
import { hasKey, rowId } from '../vendor/cpsc/save.js';
import { fetch } from './net.mjs';

const DAY = 86_400_000;
// Both agencies publish every week. A longer period without a single recall is a fault of the source.
const NEVER_EMPTY_DAYS = 60;
// A year in one request has taken CPSC more than 30 seconds. The parts are asked for side by side.
const CPSC_PART_DAYS = 180;
const FDA_PAGE = 1000;
const FDA_MAX_SKIP = 25_000; // limit of the API
export const NAMES = { consumer: 'CPSC', food: 'FDA food', drug: 'FDA drug', device: 'FDA device' };

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

async function cpsc(from, to, by) {
  const field = by === 'updated' ? 'LastPublishDate' : 'RecallDate';
  const parts = [];
  for (let a = from; a <= to; a += CPSC_PART_DAYS * DAY) parts.push([a, Math.min(a + (CPSC_PART_DAYS - 1) * DAY, to)]);
  const lists = await Promise.all(parts.map(async ([a, b]) => {
    const res = await fetch(`https://www.saferproducts.gov/RestWebServices/Recall?format=json&${field}Start=${day(a)}&${field}End=${day(b)}`);
    if (!res.ok) throw new Error(`CPSC answered with error ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error('CPSC sent an answer in an unknown form');
    return rows;
  }));
  return lists.flat();
}

async function fda(kind, from, to) {
  const [a, b] = [from, to].map((ms) => day(ms).replaceAll('-', ''));
  const rows = [];
  let total = null;
  for (let skip = 0; skip <= FDA_MAX_SKIP; skip += FDA_PAGE) {
    const res = await fetch(`https://api.fda.gov/${kind}/enforcement.json?search=report_date:[${a}+TO+${b}]&limit=${FDA_PAGE}&skip=${skip}&sort=report_date:desc`);
    if (res.status === 404) break; // net.mjs lets only a real "no matches" through as 404
    if (!res.ok) throw new Error(`openFDA ${kind} answered with error ${res.status}`);
    const body = await res.json();
    if (!Array.isArray(body.results)) throw new Error(`openFDA ${kind} sent an answer in an unknown form`);
    total ??= body.meta?.results?.total ?? null;
    rows.push(...body.results);
    if (body.results.length < FDA_PAGE || (total !== null && rows.length >= total)) break;
  }
  if (total !== null && rows.length < total) throw new Error(`openFDA ${kind} sent ${rows.length} of ${total} reports`);
  return rows;
}

// source: consumer, food, drug or device. by: 'announced' or 'updated', for consumer only. -> raw records, none twice
export async function readList(source, daysBack, { now = Date.now(), by = 'announced' } = {}) {
  const from = now - daysBack * DAY;
  const raw = source === 'consumer' ? await cpsc(from, now, by) : await fda(source, from, now);
  if (!raw.length && daysBack >= NEVER_EMPTY_DAYS) throw new Error(`${NAMES[source]} sent an empty list, which cannot be right for ${daysBack} days`);
  // The FDA leaves the number empty, or writes "N/A", until a recall has one. Two of them are two recalls, not one.
  const rows = raw.map((r) => (r.recall_number && !/\d/.test(r.recall_number) ? { ...r, recall_number: '' } : r));
  const seen = new Set();
  return rows.filter((r) => {
    const key = ['RecallNumber', 'RecallID', 'recall_number'].find((k) => hasKey(r, [k]));
    const id = rowId(r, [key ?? '']);
    return !seen.has(id) && seen.add(id);
  });
}
