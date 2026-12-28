// The same brand, written with other dots, spaces, hyphens, apostrophes or "&": "J Crew" and "JCrew" for "J. Crew",
// "Dr Scholls" for "Dr. Scholl's", "Black and Decker" for "BLACK+DECKER". Nothing else is taken as the same: no typing
// errors, no shorter or longer names. Used only when the text does not have the brand as the user wrote it.

import { FIRST } from '../cpsc/compounds.js';

const WORD = /\d+(?:[.,]\d+)+[\p{L}\p{N}\p{M}]*|[\p{L}\p{N}\p{M}]+(?:['\u2018\u2019\u02BC][\p{L}\p{N}\p{M}]+)*|[&+]/gu;
// "1.5oz" stays "1.5oz", so that it is not "15 oz".
const JOIN = /^[\s.\-\u2010-\u2015]{0,3}$/; // what may stand between two parts of one name. A comma or a bracket ends the name.
const MIN = 3; // "G E" would find any "g" before an "e"
const MOST_PARTS = 6;
const SENTENCES = new Set(['title', 'products.name', 'productDescription']); // the other fields hold only names
// For a short list: a text that does not even have the letters of a key in a row needs no closer look.
const FEW = 40;
const FRONT = new Set(FIRST); // "corn", "eye", "power": words that stand in front of a name of two words
const pair = (a, b) => FRONT.has(a.key) && /^\p{L}{3,}$/u.test(b.text) && /^\p{L}+$/u.test(a.text);
const squash = (s) => (/[^\x00-\x7F]/.test(s) ? plain(s) : s.toLowerCase()).replace(/[&+]/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '');
const marked = (w) => /[\p{Lu}\p{N}]/u.test(w) || ['&', '+', 'and'].includes(w);

const plain = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const part = (w) => (w === '&' || w === '+' ? 'and' : plain(w).replace(/['\u2018\u2019\u02BC]/g, ''));
export const nameParts = (text) => [...String(text ?? '').matchAll(WORD)].map((m) => ({ text: m[0], key: part(m[0]), at: m.index, end: m.index + m[0].length }));

// "J. Crew" -> "jcrew". null when too little is left to compare.
export function brandKey(brand) {
  const key = nameParts(brand).map((w) => w.key).join('');
  return key.length >= MIN && /\p{L}/u.test(key) ? key : null;
}

// Initials are not a word: "C.A.M.P." is "CAMP" but not "Camp", and "Ace" is not "A.C.E.".
const initials = (text) => { const w = nameParts(text); return w.length > 1 && w.every((x) => x.key.length === 1); };
const small = (text) => /\p{Ll}/u.test(text);
export const sameWriting = (brand, text) => initials(brand) === initials(text) || !small(initials(brand) ? text : brand);

// The keys to look for, ready for writtenBrands().
export const wantedKeys = (keys) => { const all = new Set(keys); let longest = 0; for (const k of all) longest = Math.max(longest, k.length); return { all, longest, few: all.size <= FEW ? [...all].map(squash) : null }; };

// fields: [[name, text], ...]. -> Map(key -> [{ field, text }]), one entry for each way it is written.
export function writtenBrands(fields, { all, longest, few }) {
  const found = new Map();
  if (!all.size) return found;
  for (const [field, value] of fields) {
    const source = String(value ?? '');
    if (few) { const row = squash(source); if (!few.some((k) => row.includes(k))) continue; }
    const words = nameParts(source);
    for (let i = 0; i < words.length; i += 1) {
      let key = '';
      for (let n = 0; n < MOST_PARTS && i + n < words.length; n += 1) {
        const w = words[i + n];
        if (n && !JOIN.test(source.slice(words[i + n - 1].end, w.at))) break;
        // In a sentence, two words that make one name are both written with a capital or a digit: "The One", not "the one".
        // Written small, only two words that commonly make a name: "corn starch", "eye drops".
        if (n && SENTENCES.has(field) && !(marked(w.text) && marked(words[i].text)) && !(n === 1 && pair(words[i], w))) break;
        key += w.key;
        if (key === 'sade' && n === 2) break; // the legal form "S.A. de C.V." is not "Sade"
        if (key.length > longest + 1) break;
        // "H &" is not "Hand", "A New" is not "Anew", "Vitamin E" is not "Vitamine".
        if (['&', '+'].includes(w.text) || ['&', '+'].includes(words[i].text)) continue;
        if (n && (/^a$/i.test(words[i].text) && /^\s/.test(source.slice(words[i].end)))) break;
        if (n && w.key.length === 1 && !words.slice(i, i + n).every((x) => x.key.length === 1)) continue;
        const owner = /['\u2018\u2019\u02BC]s$/i.test(w.text) ? key.slice(0, -1) : null; // "J. Crew's"
        for (const k of [key, owner]) {
          if (!k || !all.has(k)) continue;
          const text = source.slice(words[i].at, k === owner ? w.end - 2 : w.end);
          if (!found.has(k)) found.set(k, []);
          if (!found.get(k).some((x) => x.text === text)) found.get(k).push({ field, text });
        }
      }
    }
  }
  return found;
}

const joined = (words) => words.map((w) => w.key).join('');
const EDGE = /^[\s\-\u2010-\u2015|:;,/.]+|[\s\-\u2010-\u2015|:;,/(]+$/gu;
export const modelLike = (s) => /\d/.test(s) && !/\s/.test(s) && s.replace(/[^\p{L}\p{N}]/gu, '').length >= 4; // "KX-200"

// Sellers write the brand into the name again: "J. Crew wool sweater" next to the brand "J Crew". No recall has these
// words in a row, so the name without the brand is looked for as well. -> "wool sweater", or null when the name does
// not begin or end with the brand of this row, or when nothing is left that could be a product.
export function besideBrand(name, brand) {
  const key = joined(nameParts(brand));
  const words = nameParts(name);
  if (!key || !/\p{L}/u.test(key) || words.length < 2) return null;
  for (let n = 1; n < words.length; n += 1) {
    let rest = null;
    if (joined(words.slice(0, n)) === key) rest = name.slice(words[n - 1].end);
    else if (joined(words.slice(-n)) === key) rest = name.slice(0, words.at(-n).at).replace(/\s+(?:by|from)\s*$/i, '');
    if (rest === null) continue;
    rest = rest.replace(EDGE, '');
    return (/\p{L}{3}/u.test(rest) || modelLike(rest)) && !/^(?:and|the|for|with)$/i.test(rest) ? rest : null;
  }
  return null;
}
