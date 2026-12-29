// A brand column often holds the company as an invoice or a marketplace form prints it: "Oakmere Foods Inc.". Recall
// notices write "Oakmere Foods, Inc.", "OAKMERE FOODS INCORPORATED" or only "Oakmere Foods". vendor/ ends a name at a comma
// on purpose, so the same company was not seen as the same. Here two names are compared whole, without their legal form.
// Nothing shorter or longer counts: "Oakmere Inc." is not "Oakmere Foods, Inc.".
import { companyName } from '../cpsc/names.js';
import { foreignTitle } from '../cpsc/cpsc-record.js';
import { EVERYDAY, isProduct } from './apart.js';
import { nameParts } from './brand.js';

// How the last words of a company name say its legal form. Longest first. What follows is what the form is compared by.
const FORMS = [['sadecv', 'sa'], ['incorporated', 'inc'], ['corporation', 'corp'], ['company', 'co'], ['limited', 'ltd'], ['private', 'pvt'],
  ['gmbh', 'gmbh'], ['corp', 'corp'], ['inc', 'inc'], ['llc', 'llc'], ['llp', 'llp'], ['ltd', 'ltd'], ['plc', 'plc'], ['pvt', 'pvt'], ['pte', 'pte'], ['pty', 'pty'], ['pbc', 'pbc'], ['srl', 'srl'], ['co', 'co'], ['lp', 'lp'], ['sa', 'sa']];
// What may stand behind the legal form: "Oakmere Inc., USA", "Oakmere Co., Inc., The". It is not part of the name. Behind
// anything else it is ("Fernway USA"). The value is what the country is compared by; an article says nothing.
const TAILS = { the: null, usa: 'us', us: 'us', unitedstates: 'us', unitedstatesofamerica: 'us', canada: 'ca', mexico: 'mx', puertorico: 'pr', china: 'cn', prchina: 'cn', hongkong: 'hk', taiwan: 'tw', japan: 'jp', korea: 'kr', southkorea: 'kr', india: 'in', vietnam: 'vn', thailand: 'th', uk: 'gb', unitedkingdom: 'gb', ireland: 'ie', germany: 'de', france: 'fr', italy: 'it', spain: 'es', netherlands: 'nl', switzerland: 'ch', israel: 'il', australia: 'au' };
// "CoLTD" is how "Co.,LTD" looks when a list has lost its commas and dots.
const GLUED_FORMS = [['coltd', 'ltd', 'co'], ['pvtltd', 'ltd', 'pvt']];
const ALL_FORMS = [...GLUED_FORMS, ...FORMS];
const TAIL_WORDS = 4;
const MIN = 2; // "3M Company", "HP Inc.". Names are compared whole, so two letters are enough.
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

// "NorthPeak RxLLC" is "NorthPeak Rx LLC": a form in capitals right behind a small letter is a word of its own.
const GLUED = /\p{Ll}(LLC|LTD|INC|CORP)$/u;
const apartWords = (words) => words.flatMap((w) => {
  const n = GLUED.exec(w.text)?.[1].length;
  return n ? [{ text: w.text.slice(0, -n), key: w.key.slice(0, -n), at: w.at, end: w.end - n }, { text: w.text.slice(-n), key: w.key.slice(-n), at: w.end - n, end: w.end }] : [w];
});

const joined = (words) => words.map((w) => w.key).join('');
// Takes the legal forms from the end of the words. -> ["ltd", "co"]
function takeForms(words, known) {
  const forms = [];
  for (let again = true; again;) {
    again = false;
    for (const [form, ...short] of known) {
      // "L.L.C." is three words, "S.A. de C.V." five. "Lisa" does not end in "S.A.": the form begins with a word.
      let n = 0; let key = '';
      while (n < 5 && n < words.length - 1 && key.length < form.length) { n += 1; key = words.at(-n).key + key; }
      if (key !== form) continue;
      words.length -= n; forms.push(...short); again = true;
      break;
    }
  }
  return forms;
}

function read(words, known) {
  let tail = null;
  let forms = [];
  // Before the form, because "U.S.A." ends like "S.A.".
  for (let n = 1; n <= TAIL_WORDS && n < words.length - 1 && !tail; n += 1) {
    const end = joined(words.slice(-n));
    if (!Object.hasOwn(TAILS, end)) continue;
    const before = words.slice(0, -n);
    forms = takeForms(before, known);
    if (!forms.length) continue;
    const old = [...words]; takeForms(old, known); // the name as versions before 0.2.7 read it
    tail = { whole: joined(old), ...(TAILS[end] ? { place: TAILS[end] } : {}) };
    words.length = before.length;
  }
  if (!tail) forms = takeForms(words, known);
  return { key: joined(words), forms, tail };
}
// "Oakmere Foods, Inc., USA" -> { key: "oakmerefoods", forms: ["inc"], text: "Oakmere Foods", place: "us", whole: "oakmerefoodsincusa" }.
// place and whole only when something stands behind the legal form. null when no name is left.
// v7: only when 0.2.7 read this name in another way: its key there.
export function company(name) {
  const source = String(name ?? '');
  const given = nameParts(source);
  const words = apartWords(given);
  const glued = words.length > given.length || words.some((w) => GLUED_FORMS.some(([form]) => w.key === form));
  const { key, forms, tail } = read(words, ALL_FORMS);
  if (key.length < MIN || !/\p{L}/u.test(key) || key === 'the') return null;
  return { key, forms, text: source.slice(words[0].at, words.at(-1).end), ...tail, ...(glued ? { v7: read(given, FORMS).key } : {}) };
}

// "Inc." and "LLC" behind the same name can be two companies. One form that is missing, or "Co." for "Co., Ltd.", says nothing.
// The same for the country behind the form: "Inc., USA" and "Ltd., India" can be two, "Inc., USA" and "Inc." are one.
const agree = (a, b) => (a.forms.every((f) => b.forms.includes(f)) || b.forms.every((f) => a.forms.includes(f))) && (!a.place || !b.place || a.place === b.place);

const parts = (name, by) => name.split(by).map((n) => n.replace(/^[\s,(]+|[\s,(]+$/g, '')).filter(Boolean);
const DBA = /\s*\b(?:dba|d\/b\/a|doing business as)\b:?\s*/i;
const DOTTED = /\s*\bd\.\s?b\.\s?a\b\.?:?\s*/i; // up to 0.2.7 "Oakmere, Inc. d.b.a. Fernway" was one long name
// The names that one entry holds. -> [[name, how 0.2.7 read it when that was another way]]
const split = (name) => parts(companyName(name), DBA).flatMap((n) => {
  const names = parts(n, DOTTED);
  return names[0] === n ? [[n]] : names.map((x) => [x, { v7: read(nameParts(n), FORMS).key }]);
});
// Up to 0.2.10 one entry was read as one name, or as the names around a "dba". CPSC also writes, in one entry,
//   "Oakmere Co., Ltd., of China and Juniper Trading Co., Ltd., dba Fernway"    two companies
//   "Oakmereyouxiangongsi (Oakmere Trading Co., Ltd.), dba Fernway"             one company in two languages
//   "Oakmere LLC, of Dayton, Ohio, dba Fernway"                                 the place before the "dba"
//   "Oakmere LLC, dba Fernway, Juniper and Marlbrook"                           several second names
// -> { firsts, others }: every name in the entry, before and behind the "dba". split() stays as it is, these come on top.
const FORM_WORD = '\\b(?:inc|incorporated|llc|ltd|limited|co|corp|corporation|company)\\b\\.?';
const HAS_FORM = new RegExp(FORM_WORD, 'i');
const AND = new RegExp(`(?<=${FORM_WORD}(?:,?\\s+of\\s+[^,()]+?(?:,\\s*[^,()]+?)?)?)\\s+(?:and|or)\\s+(?!(?:sons?|daughters?|brothers|associates|affiliates|subsidiaries)\\b)`, 'i');
const OF = new RegExp(`(?<=${FORM_WORD}),?\\s+of\\s+(?=[^,()]+${FORM_WORD}(?:,?\\s*${FORM_WORD})*\\s*$)`, 'i'); // "Oakmere Inc., of Juniper Trading Co., Ltd."
const eachFirm = (text) => text.split(AND).flatMap((n) => n.split(OF));
const BRACKET = /^(.*?)\s*\(([^()]+)\)\s*$/;
const bare = (name) => {
  const out = name.replace(/,\s+of\s.*$/i, '').replace(/\s+of\s+\p{Lu}[^,()]*,\s*\p{Lu}[^,()]*$/u, '').replace(new RegExp(`(?<=${FORM_WORD})\\s+of\\s+[^()]*$`, 'i'), '');
  const [, before, last] = /^(.*),\s*([^,]+)$/.exec(out) ?? []; // "Fernway Official, China."
  return (last && TAILS[joined(nameParts(last))] !== undefined ? before : out).replace(/^[\s,"]+|[\s,"]+$/g, '');
};
const segments = (name) => parts(String(name ?? ''), DBA).flatMap((n) => parts(n, DOTTED));
export function namesOfEntry(name) {
  const [first = '', ...more] = segments(name);
  const firsts = eachFirm(first).map(bare).flatMap((n) => { const m = BRACKET.exec(n); return m && HAS_FORM.test(m[2]) ? [m[1], m[2]].map(bare) : [n]; });
  const others = more.flatMap((n) => eachFirm(n)).map(bare).flatMap((n) => [n, ...n.split(HAS_FORM.test(n) ? /\s+or\s+/i : /\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/i).filter((x) => x !== n && !/^an?\s/.test(x))]);
  return { firsts: firsts.filter(Boolean), others: others.filter(Boolean) };
}
// Those that split() does not give. A lone everyday word ("Home" of "Home and Garden") is no company.
const extraNames = (name) => {
  const have = new Set(split(name).map((n) => companyIn(n)?.key));
  const { firsts, others } = namesOfEntry(name);
  return [...firsts, ...others].flatMap((n) => { const c = company(n); if (!c || weak(c, '') || have.has(c.key)) return []; have.add(c.key); return [[n, { extra: true }]]; });
};
const companyIn = ([name, more]) => { const c = company(name); return c && { ...c, ...more }; };
// The company in a brand column. Of "Oakmere Inc. dba Fernway" the first name: a record with both names has both.
export const companyOf = (brand) => { const [first] = split(brand); return first ? companyIn(first) : null; };
// The other names in a brand column: "Fernway". An everyday word or two letters alone say too little to stand for a company.
export const otherCompanies = (brand) => split(brand).slice(1).map(companyIn).filter((c) => c && !weak(c, ''));
const weak = (c, rest) => { const name = nameParts(c.text); return c.key.length < 3 || (name.every((w) => EVERYDAY.has(w.key)) && (Boolean(rest) || name.length < 2)); };
// The whole names of companies and brands in a record. The store that sold the product (Retailers) is not one of them.
function namesIn(source, r) {
  if (source === 'consumer') {
    const before = foreignTitle(r) ? null : /^(.*?)\s+(?:Recalls?|Expands|Reannounces)\b/i.exec(String(r.Title ?? '').trim())?.[1];
    return [...(before ? [['title', [before]]] : []), ...[['Manufacturers', 'manufacturers'], ['Importers', 'importers'], ['Distributors', 'distributors']].flatMap(([k, field]) => (r[k] ?? []).flatMap((m) => [...split(m.Name), ...extraNames(m.Name)].map((n) => [field, n])))];
  }
  return [...[...split(r.recalling_firm), ...extraNames(r.recalling_firm)].map((n) => ['firm', n]), ...['brand_name', 'manufacturer_name'].flatMap((k) => list(r.openfda?.[k]).flatMap((v) => split(v).map((n) => [`openfda.${k}`, n])))];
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
    for (const [field, name] of namesIn(source, r)) { const c = companyIn(name); if (c && keys.has(c.key)) put(c.key, n, { ...c, field, text: name[0] }); }
    if (source === 'consumer') return;
    const text = String(r.product_description ?? '');
    for (const m of text.matchAll(IN_TEXT)) {
      const words = nameParts(text.slice(Math.max(0, m.index - 120), m.index)); const shift = Math.max(0, m.index - 120);
      let key = '';
      for (let i = 1; i <= words.length && i <= most; i += 1) {
        const w = words.at(-i); key = w.key + key;
        if (!keys.has(key) || !/[\p{Lu}\p{N}]/u.test(w.text)) continue;
        const form = FORM_AT.exec(text.slice(m.index)); const whole = text.slice(shift + w.at, m.index + form[0].length);
        put(key, n, { forms: [], ...company(whole), field: 'productDescription', text: whole });
      }
    }
  });
  return found;
}

// "Oakmere Inc" and "Oakmere Inc red kettle" in one box. -> { company, first, rest } or null; rest is '' when the company stands alone.
// clear: "Inc", "LLC", "Ltd" say that this is a company. "Company", "Limited", "LP" and "SA" also stand in names of
// products ("Limited Edition", "LP player").
const CLEAR = /\b(?:inc|incorporated|llc|l\.l\.c|ltd|corp|corporation|gmbh|llp|pty|pvt)\b/i;
export function companyFirst(name) {
  const words = String(name ?? '').split(/\s+/).filter(Boolean);
  for (let n = words.length; n >= 2; n -= 1) {
    if (!/[\p{L}\p{N}]/u.test(words[n - 1])) continue; // the dash in "Oakmere Inc. - kettle"
    const first = words.slice(0, n).join(' ');
    const found = companyOf(first);
    // "Oakmere & Co. LLC Oakmere & Co. shirt": the name stands twice, so it is not clear where it ends.
    const twice = () => { for (let m = 2; m < n; m += 1) { const c = companyOf(words.slice(0, m).join(' ')); if (c?.forms.length && c.key !== found.key) return true; } return false; };
    if (found?.forms.length) return { company: found, first, clear: CLEAR.test(first) && !twice(), rest: words.slice(n).join(' ').replace(/^[\s\-\u2010-\u2015|:;,/]+/u, '') };
  }
  return null;
}

// "Space heater by Oakmere Inc": the company can begin later than the box does. -> every shorter name with this end
export function laterCompanies(first) {
  const words = String(first ?? '').split(/\s+/).filter(Boolean);
  return words.slice(1).flatMap((_, i) => { const c = companyOf(words.slice(i + 1).join(' ')); return c?.forms.length && !weak(c, '') ? [c] : []; });
}

// "Oakmere Inc dba Fernway oat bran" in one box: nothing says where the second name ends. Every cut is kept, the longest name
// first, and the recall decides: one that says "Oakmere, Inc., dba Fernway" makes "oat bran" the product. A legal form behind
// the second name settles it for every recall. These are the rules of alias() in the fifth edition of the published recall tools.
// -> { first, cuts: [{ company, rest, weak }], sure } or null when there is no "dba".
// rest is '' when nothing is left but words that a shop puts behind its own name ("Fernway Direct", "Fernway Official Store").
// weak: the name alone is not enough when the recall does not have the first one ("Small" of "Small Lamp").
const MOST_CUTS = 8;
const SHOP = /^(?:(?:official|direct|online|outlet|store|shop|usa?)(?:[\s.\-]+|$))+$/i;
export function alias(name) {
  let names = split(name); let late = false;
  if (names.length < 2) { // "Oakmere LLC, of Dayton, Ohio, dba Fernway": the place hid the "dba"
    if (segments(name).length < 2) return null;
    const { firsts, others } = namesOfEntry(name);
    if (!firsts.length || !others.length) return null;
    names = [[firsts[0]], [segments(name).at(-1)]]; late = true;
  }
  const last = names.at(-1)[0]; const words = last.split(/\s+/); const cuts = [];
  for (let n = Math.min(words.length, MOST_CUTS); n >= 1; n -= 1) {
    if (!/[\p{L}\p{N}]/u.test(words[n - 1])) continue; // the dash in "Fernway - oat bran"
    const found = company(words.slice(0, n).join(' '));
    const left = words.slice(n).join(' ').replace(/^[\s\-\u2010-\u2015|:;,/)]+/u, ''); const rest = SHOP.test(left) ? '' : left;
    if (found) cuts.push({ company: found, rest, weak: weak(found, rest) });
  }
  const then = companyFirst(last);
  // The most words that the product can have. The second name takes at least one.
  const product = then && isProduct(then.rest) ? then.rest.split(/\s+/).length : words.length - 1;
  return { first: companyIn(names[0]), cuts, sure: then && isProduct(then.rest) ? then : null, product, ...(late ? { late } : {}) };
}
// The other names that a record itself gives to this company. -> Set of keys
export function otherNames(source, raw, c) {
  const out = new Set();
  for (const name of entriesIn(source, raw)) {
    const all = split(name).map(companyIn).filter(Boolean);
    if (all.length > 1 && all[0].key === c.key) for (const x of all.slice(1)) out.add(x.key);
    const { firsts, others } = namesOfEntry(name);
    if (firsts.some((n) => company(n)?.key === c.key)) for (const n of others) { const x = company(n); if (x && !weak(x, '')) out.add(x.key); }
  }
  return out;
}
const entriesIn = (source, r) => (source === 'consumer' ? ['Manufacturers', 'Importers', 'Distributors'].flatMap((k) => (r[k] ?? []).map((m) => m.Name)) : [r.recalling_firm, ...['brand_name', 'manufacturer_name'].flatMap((k) => list(r.openfda?.[k]))]);

// The best of the names of one record for this brand. sure: no other legal form or country stands behind the name.
// rule: the version from which on this is found, when it is a late one: 10 because the entry holds several names, 8 because of "d.b.a." or a glued form,
// 7 because of the words behind a legal form.
const v7Of = (c) => c.v7 ?? c.key;
export function sameCompany(index, brand, n) {
  const hits = (brand && index.get(brand.key)?.get(n)) ?? [];
  const hit = hits.find((h) => agree(brand, h)) ?? hits[0];
  if (!hit) return null;
  const in7 = hits.filter((h) => !h.extra && v7Of(h) === v7Of(brand));
  const rule = hits.every((h) => h.extra) ? 10 : !in7.length ? 8 : in7.some((h) => h.whole === brand.whole) ? null : 7;
  return { field: hit.field, text: hit.text, sure: agree(brand, hit), ...(rule ? { rule } : {}) };
}
