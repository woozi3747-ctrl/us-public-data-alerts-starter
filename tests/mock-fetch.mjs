// Replaces fetch with the made-up responses in tests/fixtures/responses.json.
import { readFileSync } from 'node:fs';

const { routes } = JSON.parse(readFileSync(new URL('./fixtures/responses.json', import.meta.url), 'utf8'));
export const requests = [];

globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  requests.push(body ? { url, body } : { url });
  const hit = routes.find((r) => url.startsWith(r.url) && (r.page === undefined || r.page === body?.page));
  if (!hit) throw new Error(`no fixture for ${url}`);
  return new Response(JSON.stringify(hit.json), { status: hit.status ?? 200 });
};
