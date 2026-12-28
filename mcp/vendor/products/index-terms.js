// Finds which records can contain which search terms, so that the full matching code (vendor/) only
// runs on those pairs. It may name too many records, never too few: test/index.test.js compares the
// result with running every term on every record.

const DASHES = '\\-\\u2010-\\u2015';
const SPLIT = new RegExp(`[\\s${DASHES}]+`);
const SQUASH = new RegExp(`[\\s${DASHES}]+`, 'g');
// Same folding as vendor/*/match.js.
export const fold = (text) => String(text).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[\u2018\u2019\u02BC]/g, "'").toLowerCase();

// Looks up which records have a word that contains a given part.
function wordIndex(postings) {
  const words = [...postings.keys()];
  const text = `\n${words.join('\n')}\n`;
  const starts = []; // position of each word in `text`
  let at = 1;
  for (const w of words) { starts.push(at); at += w.length + 1; }
  const wordAt = (pos) => {
    let lo = 0; let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const cache = new Map();
  return (part) => {
    let found = cache.get(part);
    if (!found) {
      found = new Set();
      for (let pos = text.indexOf(part); pos >= 0;) {
        const w = wordAt(pos);
        for (const i of postings.get(words[w])) found.add(i);
        pos = text.indexOf(part, starts[w] + words[w].length);
      }
      cache.set(part, found);
    }
    return found;
  };
}

// A piece of 6 to 10 digits that every printed form of the code contains.
function codeKeys(keyword) {
  const core = fold(keyword).replace(/\D/g, '').replace(/^0+/, '');
  const keys = [core.slice(0, 10)];
  if (core.length >= 9 && core.length <= 12) keys.push(core.padStart(12, '0').slice(1, 11)); // a UPC without its first and last digit
  return new Set(keys);
}

// Device recalls can list hundreds of thousands of serial numbers each. An index of all of them at once needs more memory
// than the smallest run has, so the records are read in parts of about this many characters.
const PART = 4_000_000;

// texts: one folded string per record. compiled: from compileKeywords(). -> Map(record number -> [compiled term])
export function candidates(texts, compiled, part = PART) {
  const byRecord = new Map();
  for (let from = 0; from < texts.length;) {
    let to = from; let size = 0;
    while (to < texts.length && (to === from || size + texts[to].length <= part)) { size += texts[to].length; to += 1; }
    readPart(texts.slice(from, to), from, compiled, byRecord);
    from = to;
  }
  return byRecord;
}

function readPart(texts, from, compiled, byRecord) {
  const add = (at, c) => { const i = from + at; const list = byRecord.get(i); if (list) list.push(c); else byRecord.set(i, [c]); };

  const codes = new Map(); // digits -> [compiled term]
  for (const c of compiled) if (c.type === 'code') for (const k of codeKeys(c.keyword)) codes.set(k, [...(codes.get(k) ?? []), c]);
  const lengths = [...new Set([...codes.keys()].map((k) => k.length))];

  // Words with letters and words without are kept apart: lists of lot numbers and barcodes are long.
  const lettered = new Map();
  const plain = new Map();
  const needPlain = compiled.some((c) => c.type !== 'code' && c.hint && !/\p{L}/u.test(c.hint));
  texts.forEach((text, i) => {
    for (const w of new Set(text.split(SPLIT))) {
      if (!w) continue;
      const postings = /\p{L}/u.test(w) ? lettered : plain;
      if (postings === plain && !needPlain) continue;
      const list = postings.get(w);
      if (list) list.push(i); else postings.set(w, [i]);
    }
    if (!codes.size) return;
    // The digits of a code may be split by spaces and hyphens, so look at the text without them.
    const hit = new Set();
    // They are read one by one: a device recall can list so many serial numbers that a pattern for them runs out of memory.
    const tight = text.replace(SQUASH, '');
    let run = 0; // digits in a row up to here
    for (let i = 0; i <= tight.length; i += 1) {
      const digit = i < tight.length ? tight.charCodeAt(i) - 48 : -1;
      if (digit >= 0 && digit <= 9) { run += 1; continue; }
      if (run >= 6) for (const n of lengths) for (let k = i - run; k + n <= i; k += 1) for (const c of codes.get(tight.slice(k, k + n)) ?? []) hit.add(c);
      run = 0;
    }
    for (const c of hit) add(i, c);
  });
  const inLettered = wordIndex(lettered);
  const inPlain = wordIndex(plain);

  for (const c of compiled) {
    if (c.type === 'code') continue;
    if (!c.hint) { texts.forEach((_, i) => add(i, c)); continue; }
    for (const i of inLettered(c.hint)) add(i, c);
    if (!/\p{L}/u.test(c.hint)) for (const i of inPlain(c.hint)) if (!inLettered(c.hint).has(i)) add(i, c);
  }
}
