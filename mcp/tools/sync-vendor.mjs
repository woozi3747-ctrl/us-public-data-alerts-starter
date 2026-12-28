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
  vehicle: ['vehicle-recall-lookup/src', ['main.js', 'save.js']],
  contracts: ['federal-contract-award-alert/src', ['main.js', 'agencies.js']],
};
// Every request goes through src/net.mjs (time limit, cache, pause between requests).
export const HEAD = "import { fetch } from '../../src/net.mjs'; // added by tools/sync-vendor.mjs\n";
const EDITS = {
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
  for (const [a, b] of EDITS[to] ?? []) {
    if (typeof a === 'string' && f === 'main.js' && !out.includes(a)) throw new Error(`${to}/${f} has changed: "${a}" is not in it`);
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
