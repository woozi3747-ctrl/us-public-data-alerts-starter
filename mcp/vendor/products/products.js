// Reads the product list: JSON (objects or plain strings) and a table pasted from a spreadsheet.
import { besideBrand } from './brand.js';
import { alias, companyFirst, companyOf, laterCompanies, otherCompanies } from './company.js';

export const MAX_PRODUCTS = 2000;
const MAX_TEXT = 200;
const LONG_NAME_WORDS = 6;
const SHORT_WORDS = 3; // what the answers advise: "Try 1 to 3 words"

export const COLUMNS = {
  id: ['id', 'sku', 'seller sku', 'seller-sku', 'asin', 'item id', 'product id', 'item number'],
  name: ['name', 'product', 'product name', 'item', 'item name', 'item-name', 'title', 'description', '제품', '제품명', '상품', '상품명', '품명', '품목', '품목명', '이름', '물건'],
  brand: ['brand', 'brand name', 'manufacturer', 'vendor', '브랜드', '제조사', '제조원', '메이커'],
  model: ['model', 'model number', 'model no', 'mpn', 'part number', '모델', '모델명', '모델번호'],
  upc: ['upc', 'ean', 'gtin', 'barcode', 'upc/ean', 'gtin/upc', 'upc code', 'variant barcode', 'ndc', '바코드', '바코드번호'],
};
export const headerName = (h) => String(h).normalize('NFC').trim().toLowerCase().replace(/_/g, ' ');
const NOTHING = /^(?:n\/?a|none|null|undefined|unknown|unbranded|generic|does not apply|-+|\.+)$/i;

const clean = (v) => {
  if (v === undefined || v === null || typeof v === 'object') return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s && !NOTHING.test(s) ? s : null;
};

// Splits a table with quoted cells. The delimiter is a tab when the first line has one (a copy from
// Excel or Google Sheets), otherwise the more frequent one of semicolon and comma.
export function parseTable(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  if (!src.trim()) return [];
  const first = src.trimStart().split(/\r?\n/)[0];
  const count = (c) => first.split(c).length - 1;
  const sep = count('\t') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); if (row.some((c) => c.trim())) rows.push(row); row = []; };
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (ch === sep) endCell();
    else if (ch === '\n') endRow();
    else if (ch !== '\r') cell += ch;
  }
  if (quoted) throw new Error('productTable has a quote (") that is never closed. Nothing was checked.');
  endRow();
  return rows;
}

export function readTable(text) {
  const rows = parseTable(text);
  if (!rows.length) return [];
  const head = rows[0].map(headerName);
  const at = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    // The order of the names counts: "name" wins over "description" when a table has both.
    const hit = names.map((n) => head.indexOf(n)).find((i) => i >= 0);
    if (hit !== undefined) at[field] = hit;
  }
  if (!['name', 'model', 'upc', 'brand'].some((f) => f in at)) {
    if (rows.every((r) => r.length === 1)) return rows.map((r) => r[0]); // one product per line, no header
    throw new Error('The first line of productTable must name the columns, for example: sku,name,brand,model,upc. Nothing was checked.');
  }
  return rows.slice(1).map((r) => Object.fromEntries(Object.entries(at).map(([f, i]) => [f, r[i]])));
}

// 8 to 14 digits, with spaces or hyphens between them.
function readCode(v) {
  if (/^\d(?:[.,]\d+)?e\+?\d+$/i.test(v)) return { problem: `"${v}" is a barcode that a spreadsheet has rounded, so it was not used. Format the column as text and export it again.` };
  const digits = v.replace(/[\s\-\u2010-\u2015]/g, '').replace(/\.0+$/, '');
  if (!/^\d{8,14}$/.test(digits) || /^0+$/.test(digits)) return { problem: `"${v.slice(0, 40)}" is not a UPC, EAN, GTIN or NDC of 8 to 14 digits, so it was not used.` };
  return { code: digits };
}

function readProduct(raw) {
  const warnings = [];
  let p = raw;
  if (typeof raw === 'string' || typeof raw === 'number') {
    const s = clean(raw);
    p = s && /^\d[\d\s-]*$/.test(s) && readCode(s).code ? { upc: s } : { name: s };
  } else if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const f of ['id', 'name', 'brand', 'model']) {
    out[f] = clean(p[f] ?? (f === 'id' ? p.sku : undefined));
    if (out[f]?.length > MAX_TEXT) { out[f] = out[f].slice(0, MAX_TEXT).trim(); warnings.push(`The ${f} was cut to ${MAX_TEXT} characters.`); }
  }
  out.upc = null;
  const code = clean(p.upc ?? p.gtin ?? p.ean ?? p.barcode);
  if (code) {
    const { code: ok, problem } = readCode(code);
    if (ok) out.upc = ok; else warnings.push(problem);
  }
  if (!out.name && !out.model && !out.upc && !out.brand) return id(out) ? { ...out, others: [], warnings, empty: true } : null;
  out.company = out.brand ? companyOf(out.brand) : null;
  out.others = out.brand ? otherCompanies(out.brand) : []; // "Fernway" of "Oakmere Inc. dba Fernway"
  // One box for everything: the name can be that of a company, alone or with a product behind it, or two names of one company.
  out.two = out.name && !out.brand ? alias(out.name) : null;
  out.inName = out.name && !out.brand && !out.two ? companyFirst(out.name) : null;
  // "Oakmere kettle" next to the brand "Oakmere Inc." repeats the brand as well.
  const asWritten = out.name && out.brand ? besideBrand(out.name, out.brand) : null;
  const rest = asWritten ?? (out.name && out.company?.forms.length ? besideBrand(out.name, out.company.text) : null);
  out.restByCompany = Boolean(rest && !asWritten);
  if (rest) out.rest = rest; // the name without the brand of this row
  out.longName = Boolean(out.name) && (rest ?? out.name).split(' ').length > LONG_NAME_WORDS;
  // With a company in the box, its name is compared whole and only the words behind it have to stand in this order.
  // So "Oakmere Trading Co., Ltd. dba Fernway lamp" can be answered, when it is clear which words are the company.
  const behind = out.inName?.clear && out.inName.rest ? out.inName.rest.split(' ').filter(Boolean).length : out.two?.first && !out.two.cuts.at(-1)?.weak ? out.two.product : null;
  out.companyAndShort = out.longName && behind !== null && behind <= SHORT_WORDS;
  out.later = out.companyAndShort ? laterCompanies(out.two ? out.name.split(/\b(?:dba|d\/b\/a|d\.\s?b\.\s?a|doing business as)\b/i)[0] : out.inName.first) : [];
  // A letter that no English text has. Greek ones do occur ("\u03b2-carotene").
  out.notEnglish = [...(out.name ?? '')].some((ch) => /\p{L}/u.test(ch) && !/[\p{Script=Latin}\p{Script=Greek}\p{Script=Common}]/u.test(ch));
  return { ...out, warnings };
}
const id = (p) => p.id;

// Returns { products, duplicates }. Each product keeps the position it has in the user's list, from 1.
export function readProducts({ products, productTable } = {}) {
  if (products !== undefined && products !== null && !Array.isArray(products)) throw new Error('products must be a list. Nothing was checked.');
  const all = [...(products ?? []), ...readTable(productTable)];
  const seen = new Set();
  const out = [];
  let duplicates = 0;
  all.forEach((raw, i) => {
    const p = readProduct(raw);
    if (!p) return;
    const key = JSON.stringify([p.id, p.name, p.brand, p.model, p.upc].map((x) => x?.toLowerCase() ?? null));
    if (seen.has(key)) { duplicates += 1; return; }
    seen.add(key);
    out.push({ position: i + 1, ...p });
  });
  if (!out.length) throw new Error('No product to check. Give at least one name, model, UPC or brand in products or productTable.');
  if (out.length > MAX_PRODUCTS) throw new Error(`${out.length} products are more than the ${MAX_PRODUCTS} that fit in one run. Split the list. Nothing was checked.`);
  return { products: out, duplicates };
}
