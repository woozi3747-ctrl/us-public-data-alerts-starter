// Copies the matching and query code of the published Apify tools and of the product list checker into vendor/.
//   node tools/sync-vendor.mjs <folder with the tools> [--check]
// Every change that is made to a copy stands in EDITS. A tool that is not in the folder is reported and left alone.
// --check compares and writes nothing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIST = 'recall-note-parts/engine';
// This file is taken from the product list checker, whose version reads device recalls with very long lists of serial numbers.
const INDEX = 'us-recall-check-product-list/src/index-terms.js';
const FILES = {
  cpsc: [`${LIST}/vendor/cpsc`, ['main.js', 'match.js', 'compounds.js', 'negated.js', 'save.js', 'names.js', 'cpsc-record.js']],
  fda: [`${LIST}/vendor/fda`, ['main.js', 'match.js', 'compounds.js', 'save.js', 'names.js']],
  products: [`${LIST}/src`, ['main.js', 'apart.js', 'brand.js', 'company.js', 'index-terms.js', 'products.js', 'sources.js']],
  vehicle: ['vehicle-recall-lookup/src', ['main.js', 'names.js', 'save.js']],
  contracts: ['federal-contract-award-alert/src', ['main.js', 'agencies.js', 'keywords.js']],
};
// Every request goes through src/net.mjs (time limit, cache, pause between requests).
export const HEAD = "import { fetch } from '../../src/net.mjs'; // added by tools/sync-vendor.mjs\n";
// [text or pattern, new text, file]. A text belongs to one file, main.js if none is given. A pattern goes through all files.
const EDITS = {
  // An AI client waits about a minute for a tool, and the pause between requests is half a second. The published tool has more time.
  vehicle: [
    // When the time is over, the names that were found until then count, and `cut` tells that some were not looked up.
    ["if (mayAsk && !mayAsk()) throw new Error('no time left for other names');", 'if (mayAsk && !mayAsk()) { found.cut = true; break; }'],
    ['return found.map(({ numbers, ...name }) => ({ ...name, campaigns: numbers.length }));', 'return found.cut && !found.length ? null : Object.assign(found.map(({ numbers, ...name }) => ({ ...name, campaigns: numbers.length })), { cut: found.cut });'],
    ['const found = (await askNames(names, make, v.modelYear, mayAsk))\n      .map((other)', 'const all = await askNames(names, make, v.modelYear, mayAsk);\n    const found = all.map((other)'],
    ['return plain.length ? { plain: found, hybrids: [] } : { plain: [], hybrids: found };', 'return { cut: all.cut, ...(plain.length ? { plain: found, hybrids: [] } : { plain: [], hybrids: found }) };'],
    ['underPlainNames.push(...others.plain);\n    } else hybridsUnknown += 1;', 'underPlainNames.push(...others.plain);\n    }\n    if (!others || others.cut) hybridsUnknown += 1;'],
    // NHTSA has this make as MERCEDES-BENZ only (all names of the measured 31 models), so no other writing of it is asked for.
    ["[['mercedes', 'MERCEDES-BENZ'],", "[['mercedes', 'MERCEDES-BENZ'], ['mercedes benz', 'MERCEDES-BENZ'], ['mercedesbenz', 'MERCEDES-BENZ'],", 'names.js'],
    ['...spellings(v.make).map((make)', "...(core(v.make) === 'mercedesbenz' ? [] : spellings(v.make)).map((make)", 'names.js'],
  ],
  // The advice in the notes has to name the inputs of this server. With the names of the published tool (fundingAgency, daysBack)
  // a client that follows the advice gets "unknown field". A field without a value is left out here, not empty.
  contracts: [
    ['Set daysBack to', 'Set days to'],
    ['limit < 1000 ?', 'limit < 50 ?'],
    ['Put them in another run.', 'Put them in another search.'],
    ['or leave the field empty to get awards of every company.', 'or leave recipient out to get awards of every company.'],
    ['Leave agency empty and set fundingAgency to', 'Leave agency out and set funding_agency to', 'agencies.js'],
    ['leave agency empty and set fundingAgency to', 'leave agency out and set funding_agency to', 'agencies.js'],
    ['Leave fundingAgency empty.', 'Leave funding_agency out.', 'agencies.js'],
    ['See ${type}Agency in each row.', "${type === 'awarding' ? 'See awarding_agency in each result.' : 'Open the url of a result to see which one pays.'}", 'agencies.js'],
    ['keywords has only empty entries', 'terms has only empty entries', 'keywords.js'],
    ['Enter a keyword, or remove the entries to get ${everything}.', 'Enter a word of 3 letters or more, or leave terms out.', 'keywords.js'],
  ],
  products: [
    [/^\/\/ The Korean names .*\n/m, ''],
    [/'\.\.\/vendor\//g, "'../"],
    // The lists come from src/lists.mjs, which both recall searches use too.
    ['readSource(s, daysBack, { ...options, now })', '(options.read ?? readSource)(s, daysBack, { ...options, now })'],
    // Each recall keeps its record, because a recall without a number can only be told from another one by its record.
    ['recall: { source: SOURCES[source], recallNumber:', 'recall: { raw, source: SOURCES[source], recallNumber:'],
  ],
};
function wanted(to, f, text) {
  let out = to !== 'products' && f === 'main.js' ? HEAD + text : text;
  for (const [a, b, file = 'main.js'] of EDITS[to] ?? []) {
    if (typeof a === 'string' && f !== file) continue;
    if (typeof a === 'string' && !out.includes(a)) throw new Error(`${to}/${f} has changed: "${a}" is not in it`);
    out = typeof a === 'string' ? out.replaceAll(a, b) : out.replace(a, b);
  }
  return out;
}

const [from, flag] = process.argv.slice(2);
if (!from) { console.error('usage: node tools/sync-vendor.mjs <folder with the tools> [--check]'); process.exit(2); }
const root = fileURLToPath(new URL('../vendor/', import.meta.url));
let different = 0;
for (const [to, [folder, files]] of Object.entries(FILES)) {
  if (!existsSync(join(from, folder))) { console.log(`NOT COMPARED ${to}: ${folder} is not in the folder`); continue; }
  for (const f of files) {
    const source = join(from, f === 'index-terms.js' ? INDEX : join(folder, f));
    if (!existsSync(source)) { console.log(`NOT COMPARED ${to}/${f}: ${source} is not there`); continue; }
    const want = wanted(to, f, readFileSync(source, 'utf8'));
    const target = join(root, to, f);
    const same = existsSync(target) && readFileSync(target, 'utf8') === want;
    if (!same) different += 1;
    if (flag === '--check') { if (!same) console.log(`DIFFERENT ${to}/${f}`); continue; }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, want);
  }
}
console.log(flag === '--check' ? (different ? `${different} files differ` : 'the compared files are the same') : `${different} files written`);
if (flag === '--check' && different) process.exitCode = 1;
