// A brand column often holds the company as an invoice or a marketplace form prints it: "Oakmere Foods Inc.". Recall
// notices write "Oakmere Foods, Inc.", "OAKMERE FOODS INCORPORATED" or only "Oakmere Foods". vendor/ ends a name at a comma
// on purpose, so the same company was not seen as the same. Here two names are compared whole, without their legal form.
// Nothing shorter or longer counts: "Oakmere Inc." is not "Oakmere Foods, Inc.".
import { companyName } from '../cpsc/names.js';
import { foreignTitle } from '../cpsc/cpsc-record.js';
import { nameParts } from './brand.js';

// How the last words of a company name say its legal form. Longest first. The value is what the form is compared by.
const FORMS = [['sadecv', 'sa'], ['incorporated', 'inc'], ['corporation', 'corp'], ['company', 'co'], ['limited', 'ltd'], ['private', 'pvt'],
  ['gmbh', 'gmbh'], ['corp', 'corp'], ['inc', 'inc'], ['llc', 'llc'], ['llp', 'llp'], ['ltd', 'ltd'], ['plc', 'plc'], ['pvt', 'pvt'], ['pte', 'pte'], ['pty', 'pty'], ['pbc', 'pbc'], ['srl', 'srl'], ['co', 'co'], ['lp', 'lp'], ['sa', 'sa']];
const MIN = 2; // "3M Company", "HP Inc.". Names are compared whole, so two letters are enough.
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

// "Oakmere Foods, Inc." -> { key: "oakmerefoods", forms: ["inc"], text: "Oakmere Foods" }. null when no name is left.
export function company(name) {
  const source = String(name ?? '');
  const words = nameParts(source);
  const forms = [];
  for (let again = true; again;) {
    again = false;
    for (const [form, short] of FORMS) {
      // "L.L.C." is three words, "S.A. de C.V." five. "Lisa" does not end in "S.A.": the form begins with a word.
      let n = 0; let key = '';
      while (n < 5 && n < words.length - 1 && key.length < form.length) { n += 1; key = words.at(-n).key + key; }
      if (key !== form) continue;
      words.length -= n; forms.push(short); again = true;
      break;
    }
  }
  const key = words.map((w) => w.key).join('');
  if (key.length < MIN || !/\p{L}/u.test(key) || key === 'the') return null;
  return { key, forms, text: source.slice(words[0].at, words.at(-1).end) };
}

// "Inc." and "LLC" behind the same name can be two companies. One form that is missing, or "Co." for "Co., Ltd.", says nothing.
const agree = (a, b) => a.every((f) => b.includes(f)) || b.every((f) => a.includes(f));

const split = (name) => companyName(name).split(/\s*\b(?:dba|d\/b\/a|doing business as)\b:?\s*/i).map((n) => n.replace(/^[\s,(]+|[\s,(]+$/g, '')).filter(Boolean);
// The company in a brand column. Of "Oakmere Inc. dba Fernway" the first name: a record with both names has both.
export const companyOf = (brand) => company(split(brand)[0]);
// The whole names of companies and brands in a record. The store that sold the product (Retailers) is not one of them.
function namesIn(source, r) {
  if (source === 'consumer') {
    const before = foreignTitle(r) ? null : /^(.*?)\s+(?:Recalls?|Expands|Reannounces)\b/i.exec(String(r.Title ?? '').trim())?.[1];
    return [...(before ? [['title', before]] : []), ...[['Manufacturers', 'manufacturers'], ['Importers', 'importers'], ['Distributors', 'distributors']].flatMap(([k, field]) => (r[k] ?? []).flatMap((m) => split(m.Name).map((n) => [field, n])))];
  }
  return [...split(r.recalling_firm).map((n) => ['firm', n]), ...['brand_name', 'manufacturer_name'].flatMap((k) => list(r.openfda?.[k]).flatMap((v) => split(v).map((n) => [`openfda.${k}`, n])))];
}
// "Distributed by Oakmere Foods, Inc., Ohio" in the description of an FDA record: the names that stand before a legal form.
const IN_TEXT = /,\s*(?=(?:inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|lp|l\.p)\b)|\s+(?=(?:inc|incorporated|llc|l\.l\.c|ltd|corp|corporation)\b)/gi;
const FORM_AT = /^[,\s]\s*((?:inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|lp|l\.p)\b\.?(?:,?\s*(?:ltd|limited|inc|llc)\b\.?)?)/i;

// brands: [company()], the ones that are looked for. -> Map(key -> Map(record number -> [{ field, text, forms }]))
export function companyIndex(source, raws, brands) {
  const keys = new Map(); for (const c of brands) keys.set(c.key, Math.max(keys.get(c.key) ?? 0, nameParts(c.text).length + 2)); // "JCrew" can be two words in the recall
  const found = new Map();
  if (!keys.size) return found;
  const put = (key, n, hit) => { if (!found.has(key)) found.set(key, new Map()); const at = found.get(key); if (!at.has(n)) at.set(n, []); at.get(n).push(hit); };
  const most = Math.max(...keys.values());
  raws.forEach((r, n) => {
    for (const [field, text] of namesIn(source, r)) { const c = company(text); if (c && keys.has(c.key)) put(c.key, n, { field, text, forms: c.forms }); }
    if (source === 'consumer') return;
    const text = String(r.product_description ?? '');
    for (const m of text.matchAll(IN_TEXT)) {
      const words = nameParts(text.slice(Math.max(0, m.index - 120), m.index)); const shift = Math.max(0, m.index - 120);
      let key = '';
      for (let i = 1; i <= words.length && i <= most; i += 1) {
        const w = words.at(-i); key = w.key + key;
        if (!keys.has(key) || !/[\p{Lu}\p{N}]/u.test(w.text)) continue;
        const form = FORM_AT.exec(text.slice(m.index)); const whole = text.slice(shift + w.at, m.index + form[0].length);
        put(key, n, { field: 'productDescription', text: whole, forms: company(whole)?.forms ?? [] });
      }
    }
  });
  return found;
}

// The best of the names of one record for this brand. sure: no other legal form stands behind the name.
export function sameCompany(index, brand, n) {
  const hits = (brand && index.get(brand.key)?.get(n)) ?? [];
  const hit = hits.find((h) => agree(brand.forms, h.forms)) ?? hits[0];
  return hit ? { field: hit.field, text: hit.text, sure: agree(brand.forms, hit.forms) } : null;
}
