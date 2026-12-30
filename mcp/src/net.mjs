// Every request to a government API goes through this fetch().
//   - a time limit per request, shorter than the time an AI client waits for a tool
//   - a small memory cache, so that ten questions about the same period are one request
//   - a pause between requests to NHTSA, which asks not to be used for bulk lookups. "Nothing under this name" is kept for a minute,
//     because one question about a vehicle leads to the same name in several ways
// No Node-only imports.
import { FAULT, isFault } from '../vendor/cpsc/cpsc-record.js';

export const VERSION = '0.3.6';
const MINUTE = 60_000;
const CACHE_MS = 15 * MINUTE;
const NOTHING_MS = MINUTE; // NHTSA answers HTTP 400 for a name without recalls
const CACHE_BYTES = 48 * 1024 * 1024;
const TIMEOUT_MS = { 'www.saferproducts.gov': 25_000, 'api.usaspending.gov': 15_000 };
const DEFAULT_TIMEOUT_MS = 12_000;
const GAP_MS = { 'api.nhtsa.gov': 500 };
const NAMES = {
  'www.saferproducts.gov': 'CPSC', 'api.fda.gov': 'openFDA', 'api.nhtsa.gov': 'NHTSA',
  'api.usaspending.gov': 'USAspending', 'www.federalregister.gov': 'FederalRegister.gov',
};

const defaults = () => ({
  upstream: null, // test hook: send everything to this address instead
  fetchImpl: (...a) => globalThis.fetch(...a),
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  fdaKey: globalThis.process?.env?.OPENFDA_API_KEY || null,
});
let cfg = defaults();
const cache = new Map(); // url -> { text, status, at }, oldest first
let cacheBytes = 0;
const nextSlot = new Map(); // host -> time from which the next request may go out

export function configure(options = {}) { cfg = { ...defaults(), ...options }; }
export const now = () => cfg.now();
export function resetNet() { cfg = defaults(); cache.clear(); cacheBytes = 0; nextSlot.clear(); }

function drop(key) { cacheBytes -= cache.get(key).text.length; cache.delete(key); }
function remember(key, text, status = 200) {
  if (text.length > CACHE_BYTES / 4) return;
  if (cache.has(key)) drop(key);
  cache.set(key, { text, status, at: cfg.now() });
  cacheBytes += text.length;
  while (cacheBytes > CACHE_BYTES) drop(cache.keys().next().value);
}

async function waitForSlot(host) {
  const gap = GAP_MS[host];
  if (!gap) return;
  const now = cfg.now();
  const at = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, at + gap);
  if (at > now) await cfg.sleep(at - now);
}

const jsonResponse = (text, status = 200) => new Response(text, { status, headers: { 'content-type': 'application/json' } });

export async function fetch(address, init = {}) {
  const url = new URL(String(address));
  const { host } = url;
  const name = NAMES[host];
  if (!name) throw new Error(`Unexpected address: ${host}`);
  const key = String(url);
  const isGet = (init.method ?? 'GET') === 'GET';
  const hit = isGet && cache.get(key);
  if (hit) {
    if (cfg.now() - hit.at < (hit.status === 200 ? CACHE_MS : NOTHING_MS)) return jsonResponse(hit.text, hit.status);
    drop(key);
  }
  await waitForSlot(host);
  // Added to the end as text: openFDA reads "+" in a search as a space, and rewriting the address could change that.
  const secret = host === 'api.fda.gov' && cfg.fdaKey ? `&api_key=${encodeURIComponent(cfg.fdaKey)}` : '';
  const target = `${cfg.upstream ? `${cfg.upstream}/${host}${key.slice(url.origin.length)}` : key}${secret}`;
  let res;
  let text;
  for (let first = true; ; first = false) {
    try {
      res = await cfg.fetchImpl(target, {
        ...init,
        headers: { ...init.headers, accept: 'application/json', 'user-agent': `us-public-data-mcp/${VERSION}` },
        signal: AbortSignal.timeout(TIMEOUT_MS[host] ?? DEFAULT_TIMEOUT_MS),
      });
      text = await res.text();
      break;
    } catch (e) {
      if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new Error(`${name} did not answer in time`);
      // A connection that was kept open can be closed by the other side while a long list is compared. One new try is enough.
      if (!first || !isGet) throw new Error(`Could not reach ${name}`);
      await waitForSlot(host);
    }
  }
  if (res.ok) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`${name} sent a page that is not data`); }
    // CPSC reports a fault with HTTP 200. It must not be kept, and it must not read as a recall.
    if (name === 'CPSC' && Array.isArray(data) && isFault(data)) throw new Error(FAULT);
    if (isGet) remember(key, text);
    return jsonResponse(text);
  }
  // openFDA says "no matches" with a 404 and this code. Any other 404 is a fault and must not read as "no recalls".
  if (res.status === 404 && host === 'api.fda.gov' && !text.includes('"NOT_FOUND"')) return jsonResponse('{}', 502);
  if (isGet && res.status === 400 && host === 'api.nhtsa.gov') remember(key, text, 400);
  return jsonResponse(text, res.status);
}
