// "J Crew sweater" in one box: a recall says "J. Crew" and "sweater", but not one after the other, so the whole
// name is in no recall. This finds the recalls that start with the first words of the name (as a brand does: at the
// start of the title, of the product, of the firm) and name the rest as the product. Never more than a possible match.
// "sweater J Crew", with the brand behind, is read as well, by a stricter rule: see lastCuts().
import { FIRST } from '../cpsc/compounds.js';
import { matchFields } from '../cpsc/match.js';
import { companyName } from '../cpsc/names.js';
import { foreignTitle } from '../cpsc/cpsc-record.js';
import { modelLike, nameParts, sameWriting, writtenBrands } from './brand.js';

const MOST_WORDS = 6; // of a name; longer ones are not looked up at all
const MOST_FIRST = 4; // words of the brand
const HEAD = 160; // an FDA description goes on with sizes, codes and ingredients
const REST = /\b(?:ingredients?|contains?|packaged|packed|net|upc|keep|distributed|manufactured|mfg|made)\b/i;
const JOIN = /^[\s.\-\u2010-\u2015&+]{0,3}$/;
const LEGAL = /[\s,]+(?:inc|incorporated|llc|l\.l\.c|ltd|limited|co|corp|corporation|company|group|holdings?|international|industries|usa|u\.s\.a|us|u\.s|\(usa\)|\(u\.s\.\)|lp|gmbh|products|brands|stores?)\.?$/i;
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

// One of these at the start of the name of a company ("Baby Trend", "Whole Foods") says nothing about a brand, unless
// it is the whole name. The list is the one of the published recall tools: a fixed list, so that the answer for a
// product does not depend on which other recalls are in the days searched. (Up to 0.2.4: every word that the recalls write small.)
export const EVERYDAY = new Set([...FIRST, ...`
the my our your one two three first second new old next best better good great big small little tiny mini large long short
super ultra pro plus max total all every only just simply once go get make made more daily true real pure natural nature nature's organic fresh raw
healthy health vital vitamin herbal herb quality premium classic original traditional american national general global universal
international united direct express rapid quick fast easy smart modern advanced precision unique creative original perfect ideal
golden gold silver crystal pink purple gray grey orange bright clear dark royal king queen prime top tops capital central
north south east west northern southern eastern western pacific atlantic city town country valley hill mountain lake river ocean island
spring summer autumn fall winter morning day today sunny farm farms field ranch forest woodland plant tree flower rose leaf seed seeds
food foods kitchen dining restaurant market store shop retail produce grocery bakery baking snack candy fruit vegetable nut nuts
kid kids child children family men women mens womens girl girls boy boys mom dad infant toddler pet pets animal
home house living life lifestyle comfort sensory sleep dream dreams happy joy fun game games play toys outdoor outdoors sport sports active fitness bike bikes
tool tools gear auto motor electric electronic electronics power energy light lighting solar audio video digital tech technology
care medical dental pharma pharmacy drug beauty skin body hair wellness design designs style fashion wear craft crafts supply supplies trading pack
base case chain leading residential recreational commercial professional sweet soft middle liquid wild free
`.trim().split(/\s+/)].map((w) => nameParts(w).map((x) => x.key).join('')));

const core = (name) => { let s = String(name ?? '').trim(); for (let was = ''; s !== was;) { was = s; s = s.replace(LEGAL, '').replace(/[\s,]+$/, ''); } return s; };
const firms = (names) => names.flatMap((n) => companyName(n).split(/\s*\b(?:dba|d\/b\/a)\b:?\s*/i)).map(core).filter(Boolean);
const head = (text) => { const s = String(text ?? '').slice(0, HEAD); const m = REST.exec(s); return m && m.index > 0 ? s.slice(0, m.index) : s; };

// Where a brand stands first. firm: the name of a company, whole.
const always = () => true;
const beforeRecalls = (tail) => /^(?:[\s,]+(?:inc|llc|ltd|co|corp|usa|us)\.?)*\s+(?:Recalls?|Expands|Reannounces)\b/i.test(tail);
const asBrand = (tail) => /^\s*(?:[\u00AE\u2122]|\(R\)|brand\b)/i.test(tail);
function starts(source, r) {
  if (source === 'consumer') {
    const title = foreignTitle(r) ? '' : String(r.Title ?? '');
    const after = /\bRecalls?\b(?:\s+(?:of|to\s+\w+|over|about|more|than|certain|some|one|two|\w*illion|[\d,.]+))*\s+/i.exec(title);
    return [
      { text: title, own: beforeRecalls },
      ...[after ? title.slice(after.index + after[0].length) : '', ...(r.Products ?? []).map((p) => p.Name)].map((text) => ({ text, own: always })),
      ...firms(['Manufacturers', 'Importers', 'Distributors'].flatMap((k) => (r[k] ?? []).map((m) => m.Name))).map((text) => ({ text, firm: true, own: always })),
    ];
  }
  const text = String(r.product_description ?? '');
  const own = /\bbrand\s*(?:name)?\s*:\s*/i.exec(text);
  return [
    { text, own: asBrand }, { text: own ? text.slice(own.index + own[0].length) : '', own: always },
    ...list(r.openfda?.brand_name).map((t) => ({ text: t, own: always })),
    ...firms([r.recalling_firm, ...list(r.openfda?.manufacturer_name)]).map((t) => ({ text: t, firm: true, own: always })),
  ];
}
// Where the recall names the product.
const products = (source, r) => (source === 'consumer'
  ? [...(foreignTitle(r) ? [] : [['title', r.Title]]), ...(r.Products ?? []).flatMap((p) => [['products.name', p.Name], ['products.type', p.Type]])]
  : [['productDescription', head(r.product_description)]]);

// -> [{ first, rest, key }], every way to cut the name in two
export const isProduct = (rest) => (/\p{L}{3}/u.test(rest) || modelLike(rest)) && !/^(?:and|the|for|with)$/i.test(rest);
const wordsOf = (name) => { const w = String(name ?? '').split(/\s+/).filter(Boolean); return w.length > MOST_WORDS ? [] : w; };
const keyOf = (text) => nameParts(text).map((w) => w.key).join('');
export function cuts(name) {
  const words = wordsOf(name);
  const out = [];
  for (let n = 1; n < words.length && n <= MOST_FIRST; n += 1) {
    const first = words.slice(0, n).join(' '); const rest = words.slice(n).join(' ');
    const key = keyOf(first);
    if (key.length < 2 || !/\p{L}/u.test(key) || !isProduct(rest)) continue;
    out.push({ first, rest, key });
  }
  return out;
}

// "sweater J Crew", "sweater by J Crew": the last words as the brand. In English the last word of a name is mostly the
// product ("milk chocolate"), so words of the everyday list are never read as a brand here, and firstWords() has to say `own`.
export function lastCuts(name) {
  const words = wordsOf(name);
  const out = [];
  for (let n = 1; n < words.length && n <= MOST_FIRST; n += 1) {
    if (/^[-\u2010-\u2015|:;/]+$/.test(words.at(-n))) break; // "red lamp - Oakmere": the brand ends at the dash
    const first = words.slice(-n).join(' ');
    const rest = words.slice(0, -n).join(' ').replace(/\s+(?:by|from)$/i, '').replace(/[\s,;:|/\-\u2010-\u2015]+$/u, '');
    const key = keyOf(first);
    if (key.length < 3 || !/\p{L}/u.test(key) || !isProduct(rest) || /^(?:by|from|and|or|for|with|of|in)\b/i.test(first) || nameParts(first).every((w) => EVERYDAY.has(w.key))) continue;
    out.push({ first, rest, key, last: true });
  }
  return out;
}

// keys: the brands that are looked for. -> Map(key -> Map(record number -> [{ text: how the record writes it, own }]))
// own: safe enough for a brand that the user wrote behind the product. In the CPSC list every place but the start of a title
// without "Recalls"; in the FDA lists the label, "Brand:", the company, and a description that says "brand" or has the sign.
// Many FDA descriptions begin with the product itself ("Eye Drops, sterile"), so their start alone is not enough.
export function firstWords(source, raws, keys) {
  const found = new Map();
  if (!keys.size) return found;
  raws.forEach((r, n) => {
    for (const { text, firm, own } of starts(source, r)) {
      const words = nameParts(String(text ?? '').slice(0, 120)).slice(0, MOST_FIRST + 2);
      let key = '';
      for (let i = 0; i < words.length; i += 1) {
        if (i && !JOIN.test(text.slice(words[i - 1].end, words[i].at))) break;
        key += words[i].key;
        const owner = /['\u2018\u2019\u02BC]s$/i.test(words[i].text) ? key.slice(0, -1) : null;
        for (const k of [key, owner]) {
          if (!k || !keys.has(k)) continue;
          const written = text.slice(words[0].at, k === owner ? words[i].end - 2 : words[i].end);
          if (k.length === 2 && /\p{Ll}/u.test(written)) continue; // "GE", "LG", but not "My"
          if (firm && i < words.length - 1 && words.slice(0, i + 1).every((w) => EVERYDAY.has(w.key))) continue;
          if (!found.has(k)) found.set(k, new Map());
          const ways = found.get(k).get(n) ?? [];
          const alone = Boolean(own?.(text.slice(words[i].end)));
          const same = ways.find((w) => w.text === written);
          if (same) same.own ||= alone; else found.get(k).set(n, [...ways, { text: written, own: alone }]);
        }
      }
    }
  });
  return found;
}

// Does this record name the rest as its product? -> { field, text } or null
export function namesRest(source, raw, compiled, wanted, rest) {
  const fields = products(source, raw);
  if (source === 'consumer' && modelLike(rest)) fields.push(...(raw.Products ?? []).map((p) => ['products.model', p.Model]), ['description', raw.Description]);
  // "carseat" for "car seat", but not "milkfat" for "milk": of one word only the whole word counts here.
  const all = matchFields(compiled, fields).matchReasons.filter((r) => r.level === 'exact' || /[\s-]/.test(rest));
  const hit = all.find((r) => r.level === 'exact') ?? all[0];
  if (hit) return { field: hit.field, text: hit.matchedText, given: true };
  for (const ways of writtenBrands(fields, wanted).values()) for (const w of ways) if (sameWriting(rest, w.text)) return { ...w, given: false };
  return null;
}
