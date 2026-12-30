// Reads the `keywords` list that a customer types or fills from a spreadsheet.
// Keep this file identical in the contract tool and the Federal Register tool (npm test checks it).
//
// An empty cell arrives as "", " " or "-". It used to be dropped without a word, and a list with nothing else in it
// became "no keywords": the run returned every row of the period, and the customer pays for each of them.

const SEARCHABLE = /[\p{L}\p{N}]/u;
const isKeyword = (k) => (typeof k === 'string' || typeof k === 'number') && SEARCHABLE.test(String(k));

// -> { keywords, notices }. No entry at all means "everything". Entries of which none can be searched are a mistake.
// `everything` names what an empty list returns, for the message.
export function readKeywords(value, everything) {
  const given = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  const keywords = given.filter(isKeyword).map((k) => String(k).trim());
  const ignored = given.length - keywords.length;
  if (ignored && !keywords.length) {
    throw new Error(`terms has only empty entries, or entries without a letter or a digit. Nothing was searched. Enter a word of 3 letters or more, or leave terms out.`);
  }
  return { keywords, notices: ignored ? [`Ignored ${ignored} ${ignored === 1 ? 'keyword' : 'keywords'} without a letter or a digit.`] : [] };
}
