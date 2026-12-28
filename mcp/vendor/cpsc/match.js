// Keyword and product-code matching shared by the recall tools.
// Keep this file identical in every tool that uses it (npm test checks it).
//
// Every hit has a level:
//   exact     the whole word, phrase, model or full product code is in the text
//   possible  a solid compound ("buttermilk" for "milk", "carseat" for "car seat")
//             or a shortened UPC. A person should look at these.
//
// matchMode "word" (default)
//   - whole words: "car" matches "car" and "cars", not "carbon" or "scar"
//   - phrases accept a space, hyphen or line break between words
//   - simple English plurals match both ways on the last word
//   - keywords with 8+ digits and nothing else (UPC, EAN, GTIN, NDC) match as
//     codes: spaces, hyphens and leading zeros are ignored on both sides
//   - plus the possible matches described above
// matchMode "exact"
//   - the same without possible matches
// matchMode "contains"
//   - any substring matches; every hit is level "possible"

import { FIRST, SECOND, NOT_THE_SAME } from './compounds.js';

const CODE_PREFIX = /^(?:upc|ean|gtin|ndc)(?:\s*(?:code|no\.?|number|#))?\s*[:#]?\s*(?=\d)/i;
const SEP = '[\\s\\-\\u2010-\\u2015]';
const EDGE_L = '(?<![\\p{L}\\p{N}])';
const EDGE_R = '(?![\\p{L}\\p{N}])';
const SNIPPET_PAD = 40;

const FIRST_RE = `(?:${FIRST.join('|')})`;
const SECOND_RE = `(?:${SECOND.join('|')})`;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');

// Lower-case and strip accents, keeping a map back to the original offsets.
function fold(text) {
  let out = '';
  const map = [];
  let i = 0;
  for (const ch of text) {
    const f = ch.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[\u2018\u2019\u02BC]/g, "'").toLowerCase();
    for (let k = 0; k < f.length; k += 1) map.push(i);
    out += f;
    i += ch.length;
  }
  map.push(text.length);
  return { out, map };
}

// Regex source for the last word of a phrase, with its plural and singular.
function lastWord(w) {
  const base = escapeRe(w);
  if (!/^\p{L}{3,}$/u.test(w)) return base;
  const forms = new Set([w]);
  if (/[^aeiou]o$/.test(w)) forms.add(`${w}s`).add(`${w}es`);
  else if (/[^aeiou]y$/.test(w)) forms.add(`${w.slice(0, -1)}ies`);
  else if (/(?:s|x|z|ch|sh)$/.test(w)) forms.add(`${w}es`);
  else forms.add(`${w}s`);
  if (w.length >= 5 && w.endsWith('ies')) forms.add(`${w.slice(0, -3)}y`);
  if (w.length >= 5 && /(?:ss|x|z|ch|sh|[^aeiou]o)es$/.test(w)) forms.add(w.slice(0, -2));
  if (w.length >= 4 && /[^sui]s$/.test(w)) forms.add(w.slice(0, -1));
  return `(?:${[...forms].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?:'s)?`;
}

function codeDigits(keyword) {
  const bare = keyword.replace(CODE_PREFIX, '');
  if (!/^[\d\s\-\u2010-\u2015]+$/.test(bare)) return null;
  const digits = bare.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 14) return null;
  const core = digits.replace(/^0+/, '');
  return core.length >= 6 ? core : null;
}

// "milk" -> buttermilk, milkshake. "car seat" -> carseat. Letters only.
function compoundRe(words, last) {
  if (![...words, last].every((w) => /^\p{L}{3,}$/u.test(w))) return null;
  const tail = lastWord(last);
  const src = words.length
    ? words.map(escapeRe).join('') + tail
    : `(?:${FIRST_RE}${tail}|${tail}${SECOND_RE}(?:'s)?)`;
  return new RegExp(`${EDGE_L}${src}${EDGE_R}`, 'gu');
}

// Is this compound on the "different thing" list for the keyword?
function isDifferentThing(folded, found) {
  const singular = (w) => w.replace(/'s$/, '').replace(/s$/, '');
  return NOT_THE_SAME.has(`${singular(folded)}:${singular(found)}`);
}

// A 12-digit UPC is often printed without its first digit, its check digit or both.
// Only done when the check digit is right, so lot numbers are left alone.
function shortUpcRe(core) {
  if (core.length > 12 || core.length < 9) return null;
  const d = core.padStart(12, '0');
  const sum = [...d].reduce((t, c, i) => t + Number(c) * (i % 2 === 0 ? 3 : 1), 0);
  if (sum % 10 !== 0) return null;
  const forms = [d.slice(0, 11), d.slice(1), d.slice(1, 11)].map((f) => [...f].join(`${SEP}{0,2}`));
  // Not next to another digit, and not next to a lone digit ("0 81131-32894 7" is a full code).
  return new RegExp(`(?<!\\p{N})(?<!(?<!\\p{N})\\p{N}${SEP})(?:${forms.join('|')})(?!\\p{N})(?!${SEP}\\p{N}(?!\\p{N}))`, 'gu');
}

export function compileKeywords(keywords, matchMode = 'word') {
  const list = (Array.isArray(keywords) ? keywords : [])
    .filter((k) => typeof k === 'string' || typeof k === 'number')
    .map((k) => String(k).trim())
    .filter(Boolean);
  const loose = matchMode !== 'exact';
  const seen = new Set();
  const out = [];
  for (const keyword of list) {
    const folded = fold(keyword).out;
    if (seen.has(folded)) continue;
    seen.add(folded);
    if (matchMode === 'contains') {
      out.push({ keyword, type: 'text', level: 'possible', re: new RegExp(escapeRe(folded), 'u') });
      continue;
    }
    const core = codeDigits(folded);
    if (core) {
      const body = [...core].join(`${SEP}{0,2}`);
      out.push({ keyword, type: 'code', re: new RegExp(`(?<!\\p{N})(?:0${SEP}{0,2})*${body}(?!\\p{N})`, 'u'), also: loose ? shortUpcRe(core) : null, alsoType: 'short-code' });
      continue;
    }
    const words = folded.split(/[\s\-\u2010-\u2015]+/).filter(Boolean);
    if (!words.length) { // punctuation only: never widen it to "match everything"
      out.push({ keyword, type: 'text', re: new RegExp(escapeRe(folded), 'u') });
      continue;
    }
    const last = words.pop();
    const src = [...words.map(escapeRe), lastWord(last)].join(`${SEP}+`);
    out.push({
      keyword, folded, type: 'word', re: new RegExp(`${EDGE_L}${src}${EDGE_R}`, 'u'),
      also: loose ? compoundRe(words, last) : null, alsoType: 'compound', hint: (words[0] ?? last).slice(0, words.length ? undefined : Math.max(2, last.length - 3)),
    });
  }
  return out;
}

function snippet(text, start, end) {
  const a = Math.max(0, start - SNIPPET_PAD);
  const b = Math.min(text.length, end + SNIPPET_PAD);
  return `${a > 0 ? '...' : ''}${text.slice(a, b).replace(/\s+/g, ' ').trim()}${b < text.length ? '...' : ''}`;
}

// Exact hit first; a possible one only when the field has no exact hit.
function findIn(c, out) {
  const m = c.re.exec(out);
  if (m) return { m, type: c.type, level: c.level ?? 'exact' };
  if (!c.also || (c.hint && !out.includes(c.hint))) return null; // cheap check before the long pattern
  for (const p of out.matchAll(c.also)) {
    if (c.alsoType === 'compound' && isDifferentThing(c.folded, p[0])) continue;
    return { m: p, type: c.alsoType, level: 'possible' };
  }
  return null;
}

// fields: [["title", "some text"], ...]. Empty values are skipped.
// Returns one reason per keyword and field name (the first hit, exact before possible).
export function matchFields(compiled, fields) {
  const byKey = new Map();
  if (compiled.length) {
    for (const [field, value] of fields) {
      if (value === null || value === undefined || value === '') continue;
      const text = String(value);
      const { out, map } = fold(text);
      for (const c of compiled) {
        const key = `${c.keyword}\u0000${field}`;
        const old = byKey.get(key);
        if (old?.level === 'exact') continue;
        const hit = findIn(c, out);
        if (!hit || (old && hit.level !== 'exact')) continue;
        const start = map[hit.m.index];
        const end = map[hit.m.index + hit.m[0].length];
        byKey.set(key, {
          keyword: c.keyword, level: hit.level, type: hit.type, field, matchedText: text.slice(start, end), snippet: snippet(text, start, end),
        });
      }
    }
  }
  const reasons = [...byKey.values()];
  const hit = new Set(reasons.map((r) => r.keyword));
  return {
    matchedKeywords: compiled.map((c) => c.keyword).filter((k) => hit.has(k)),
    // null when no keywords were given
    matchLevel: !reasons.length ? null : reasons.some((r) => r.level === 'exact') ? 'exact' : 'possible',
    matchReasons: reasons,
  };
}
