// CPSC tool only. Do not use this for FDA data: "the label does not declare milk" is the reason of a milk recall.
//
// A recall text can say that the product does NOT use the thing a keyword names:
//   "They are mechanical, and do not use batteries or electricity."
// Such a hit gets level "possible" instead of "exact" when the field has no other hit for the keyword.
// No row is added or removed, and everything that is not clearly such a sentence stays "exact".
//
// Only "do/does not use, need, require" directly in front of the keyword counts. Left alone on purpose:
//   "Do not use the crib"            an instruction, and the usual meaning of "do not use" in recalls
//   "does not have a seat belt"      often the defect itself; the same goes for "contain", "include" and "without"
//   "does not use battery packs"     another word follows, so the keyword is only a part of the name

const TEXT_FIELDS = new Set(['description', 'products.description']);
const NOT_USED = /\b(do|does)(?:\s+not|n't)\s+(?:use|need|require)\s+(?:an?\s+|any\s+)?$/;
const NEXT = /^\s*(?:$|[.,;:!?)]|(?:or|and|nor|but)\s)/;
const IF = /\b(?:if|unless|when|whether|until)\b/;
// "do not use" is read as a description only behind a subject, and never next to words of an instruction.
const SUBJECT = /\b(?:they|that|which)\b/;
const INSTRUCTION = /\b(?:should|must|please|warning|caution|stop|unplug|remove|discard|dispose|return|destroy|immediately|never|always|urged|advised|consumers?|customers?|owners?|users?|parents?|caregivers?)\b/;

// Same folding as match.js, without the offsets: lower case, no accents.
const fold = (text) => String(text).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[\u2018\u2019\u02BC]/g, "'").toLowerCase();

export function isNegated(text, start, end) {
  if (!NEXT.test(text.slice(end))) return false;
  const sentence = text.slice(0, start).split(/[.!?\r\n]/).at(-1);
  const m = NOT_USED.exec(sentence);
  if (!m) return false;
  const before = sentence.slice(0, m.index);
  if (IF.test(before)) return false;
  if (m[1] === 'does') return true;
  const clause = before.split(/[;:()"\u201C\u201D]/).at(-1);
  return SUBJECT.test(clause) && !INSTRUCTION.test(before);
}

// result: what matchFields() returned for these keywords and fields.
export function softenNegated(result, compiled, fields) {
  let changed = false;
  const matchReasons = result.matchReasons.map((reason) => {
    if (reason.type !== 'word' || !TEXT_FIELDS.has(reason.field)) return reason;
    const { re } = compiled.find((c) => c.keyword === reason.keyword);
    let hits = 0;
    for (const [field, value] of fields) {
      if (field !== reason.field || !value) continue;
      const text = fold(value);
      for (const m of text.matchAll(new RegExp(re.source, 'gu'))) {
        if (!isNegated(text, m.index, m.index + m[0].length)) return reason;
        hits += 1;
      }
    }
    if (!hits) return reason;
    changed = true; // hits of type "word" are always "exact" before this
    return { ...reason, level: 'possible' };
  });
  if (!changed) return result;
  return { ...result, matchReasons, matchLevel: matchReasons.some((r) => r.level === 'exact') ? 'exact' : 'possible' };
}
