// searchTerm and readTypes from the published federal-register-alert tool, unchanged.
// The API reads a space as AND, " | " as OR and quotes as an exact phrase. A document has to match
// any one keyword. One word goes out without quotes, because quotes switch off other word forms.
// A single keyword of several words also stays without quotes, as the public build does it.
export function searchTerm(keywords) {
  if (keywords.length === 1) return keywords[0];
  return keywords.map((k) => (/\s/.test(k) ? `"${k.replaceAll('"', '')}"` : k)).join(' | ');
}

// The API filters by code, but writes the name in its answers: a customer who copies "Rule" from a row
// has to get rules. Without this the filter was dropped and the run returned, and charged, every type.
const TYPES = { RULE: 'Rule', PRORULE: 'Proposed Rule', NOTICE: 'Notice', PRESDOCU: 'Presidential Document' };
const letters = (x) => String(x ?? '').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
export function readTypes(given) {
  const asked = [given ?? []].flat().map((x) => String(x ?? '').trim()).filter(Boolean);
  if (!asked.length) return { types: Object.keys(TYPES), unknown: [] };
  const types = []; const unknown = [];
  for (const x of asked) {
    const code = Object.keys(TYPES).find((k) => [k, `${k}S`, letters(TYPES[k]), `${letters(TYPES[k])}S`].includes(letters(x)));
    const list = code ? types : unknown;
    if (!list.includes(code ?? x)) list.push(code ?? x);
  }
  return { types, unknown };
}

