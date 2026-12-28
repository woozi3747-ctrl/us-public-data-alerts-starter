// Names that stand beside the text of a recall: the importer of a product, the ingredient of a drug.
// Keep this file identical in both recall tools (internal/compare.mjs checks it).
//
// They are looked at only for keywords that the text itself does not have, and a hit is always "possible":
// the name of a company can hold a product word ("Xinkewangda Electronics" on a power bank).
// Rows that were found before keep their reasons. matchMode "exact" does not use them.

import { matchFields } from './match.js';

export const levelOf = (reasons) => (!reasons.length ? null : reasons.some((r) => r.level === 'exact') ? 'exact' : 'possible');

export function addNames(found, compiled, fields) {
  const have = new Set(found.matchedKeywords);
  const more = matchFields(compiled.filter((c) => !have.has(c.keyword)), fields);
  if (!more.matchReasons.length) return found;
  for (const k of more.matchedKeywords) have.add(k);
  const matchReasons = [...found.matchReasons, ...more.matchReasons.map((r) => ({ ...r, level: 'possible' }))];
  return { matchedKeywords: compiled.map((c) => c.keyword).filter((k) => have.has(k)), matchLevel: levelOf(matchReasons), matchReasons };
}

// "Walmart, Inc., of Bentonville, Arkansas" -> "Walmart, Inc." The place is not part of the name:
// "Garden City" would answer the keyword "garden". Cut only behind a comma, a legal form or a bracket ("House of Lamps" stays).
export const companyName = (name) => String(name ?? '').replace(/(?:,|(?<=\b(?:inc|llc|ltd|co|corp|limited|company)\.?)|(?<=\)))\s+of\s+(?!.*\sof\s)[^()]*$/i, '').trim();
