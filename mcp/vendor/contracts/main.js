import { fetch } from '../../src/net.mjs'; // added by tools/sync-vendor.mjs
// US Federal Contract Award Alert
// New U.S. federal contract awards matching keywords / agency / minimum
// amount, from the official USASpending.gov API (api.usaspending.gov).
// Free, no API key. Public-domain federal spending data.
//
// Input: { "daysBack": 30, "keywords": ["cybersecurity"],
//          "agency": "Department of Energy", "minAmount": 100000,
//          "limit": 50, "newAwardsOnly": false }
//        "fundingAgency" is the agency that pays, "agency" the one that signs.
// Output: clean JSON rows + a USASpending award-page URL per row.

import { findAgency } from './agencies.js';
import { readKeywords } from './keywords.js';

const BASE = 'https://api.usaspending.gov/api/v2/search/spending_by_award/';
const PAGE_SIZE = 100; // fixed page size: USASpending offset derives from limit, varying it overlaps pages
const MAX_PAGES = 50;
const MIN_KEYWORD_LENGTH = 3; // the API refuses the whole request when one keyword is shorter
const MAX_KEYWORDS = 10;

const FIELDS = [
  'Award ID',
  'Recipient Name',
  'Award Amount',
  'Total Outlays',
  'Awarding Agency',
  'Awarding Sub Agency',
  'Start Date',
  'End Date',
  'Description',
  'generated_internal_id',
];

// Contracts of the Department of Defense are published 90 days after signing, those
// of other agencies within about five days (USAspending "About the Data", 2026-10-06).
const DEFENSE_DELAY_DAYS = 90;
const DEFENSE_WINDOW_DAYS = 120; // shows about a month of them

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One page. Tries again twice when USAspending is overloaded or does not answer.
// Any other 4xx is final: the request itself is wrong.
async function fetchPage(filters, fields, sort, page, pause) {
  for (let attempt = 1; ; attempt += 1) {
    let error;
    try {
      const res = await fetch(BASE, {
        method: 'POST',
        signal: AbortSignal.timeout(120_000),
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'federal-contract-award-alert/0.1' },
        body: JSON.stringify({ filters, fields, limit: PAGE_SIZE, page, sort, order: 'desc', subawards: false }),
      });
      if (res.ok) return (await res.json()).results || [];
      const text = await res.text().catch(() => '');
      error = new Error(`USASpending API ${res.status}: ${text.slice(0, 300)}`);
      error.final = !RETRY_STATUSES.has(res.status);
    } catch (e) {
      error = new Error(`USASpending API did not answer: ${e.message}`);
    }
    if (error.final || attempt === 3) throw error;
    await pause(2000 * attempt);
  }
}

// Award IDs are not unique: the first orders under many contracts are all called
// 0001. Only the internal ID identifies an award.
const awardKey = (r) => (r.generated_internal_id ? String(r.generated_internal_id) : null);

// excludeIds may hold the internal ID or the whole award page address, in upper or lower case.
const excludeKey = (value) => {
  const text = String(value).trim();
  const id = text.match(/^(?:https?:\/\/)?[^/]+\/award\/([^?#]+?)\/?(?:[?#].*)?$/i)?.[1];
  if (!id) return text.toUpperCase();
  try { return decodeURIComponent(id).toUpperCase(); } catch { return id.toUpperCase(); }
};

// "a", "b", "c" and 4 more
const quoted = (list, max = 5) => list.slice(0, max).map((x) => `"${x.slice(0, 40)}"`).join(', ') + (list.length > max ? ` and ${list.length - max} more` : '');

// Returns the rows. Two extra properties on the array:
//   notices    sentences the user has to see: something in the input had no effect
//   readError  set when USAspending stopped answering after the first page. The
//              rows are the first ones in the order of the search up to that point.
export async function run(input = {}, { pause = wait } = {}) {
  const daysBack = Math.min(Math.max(Number(input.daysBack ?? 30) || 30, 1), 3650);
  const { keywords: given, notices } = readKeywords(input.keywords, 'every award of the period');
  const allKeywords = [...new Set(given)];
  const usable = allKeywords.filter((k) => k.length >= MIN_KEYWORD_LENGTH);
  const keywords = usable.slice(0, MAX_KEYWORDS);
  const limit = Math.min(Math.max(Number(input.limit ?? 50) || 50, 1), 1000);
  const minAmount = Math.max(Number(input.minAmount ?? 0) || 0, 0);

  const short = allKeywords.filter((k) => k.length < MIN_KEYWORD_LENGTH);
  if (short.length) {
    const text = `USAspending needs keywords of at least ${MIN_KEYWORD_LENGTH} characters: ${short.map((k) => `"${k}"`).join(', ')}`;
    // Going on without any keyword would return, and charge for, all awards.
    if (!keywords.length) throw new Error(`${text}. Write the term out, for example "artificial intelligence" instead of "AI".`);
    notices.push(`${text} was not searched.`);
  }
  if (usable.length > MAX_KEYWORDS) {
    notices.push(`Searched the first ${MAX_KEYWORDS} of ${usable.length} keywords. Not searched: ${quoted(usable.slice(MAX_KEYWORDS))}. Put them in another search.`);
  }
  // An empty text field means "any company". One with only spaces or marks in it is a mistake.
  const recipient = String(input.recipient ?? '').trim();
  if (input.recipient && !/[\p{L}\p{N}]/u.test(recipient)) {
    throw new Error('recipient has no letter or digit. Nothing was searched. Enter a company name, or leave recipient out to get awards of every company.');
  }

  const end = new Date();
  const daysAgo = (days) => new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  const start = daysAgo(daysBack);
  const iso = (d) => d.toISOString().slice(0, 10);

  const agency = input.agency ? findAgency(input.agency) : null;
  if (agency?.notice) notices.push(agency.notice);
  const payer = input.fundingAgency ? findAgency(input.fundingAgency, 'funding') : null;
  if (payer?.notice) notices.push(payer.notice);
  // Signs only a small part of what it pays for: the rows alone would not show that most are missing.
  if (agency?.hint && !payer) notices.push(agency.hint);
  // The delay belongs to the agency that signs. What others sign for Defense is not late.
  if ((agency ?? payer)?.isDefense && daysBack < DEFENSE_WINDOW_DAYS) {
    const missing = daysBack <= DEFENSE_DELAY_DAYS
      ? `almost none of the last ${daysBack} days are there yet`
      : `almost none after ${iso(daysAgo(DEFENSE_DELAY_DAYS))} are there yet`;
    notices.push(`USAspending shows ${agency ? 'Department of Defense contracts' : 'contracts signed by the Department of Defense'} about ${DEFENSE_DELAY_DAYS} days after they are signed: ${missing}. Set days to ${DEFENSE_WINDOW_DAYS} or more.`);
  }

  const filters = {
    time_period: [{ start_date: iso(start), end_date: iso(end) }],
    // A=BPA Call, B=Purchase Order, C=Delivery Order, D=Definitive Contract
    award_type_codes: ['A', 'B', 'C', 'D'],
  };
  // Without date_type the API returns every award with activity in the period, also
  // old ones that were only modified. With it, the award must be signed in the period.
  const newAwardsOnly = input.newAwardsOnly === true;
  if (newAwardsOnly) filters.time_period[0].date_type = 'new_awards_only';
  const fields = [...FIELDS, ...(newAwardsOnly ? ['Base Obligation Date'] : []), ...(payer ? ['Funding Agency', 'Funding Sub Agency'] : [])];
  // Newest first, so that a limit cuts off older awards and not the latest small ones.
  // The API can only sort by a field that is asked for.
  const sort = newAwardsOnly ? 'Base Obligation Date' : 'Award Amount';
  if (keywords.length) filters.keywords = keywords;
  if (minAmount > 0) filters.award_amounts = [{ lower_bound: minAmount }];
  if (agency || payer) filters.agencies = [...(agency?.filters ?? []), ...(payer?.filters ?? [])];
  if (recipient) filters.recipient_search_text = [recipient];

  const excludeIds = (Array.isArray(input.excludeIds) ? input.excludeIds : []).filter((x) => String(x ?? '').trim());
  const exclude = new Set(excludeIds.map(excludeKey));
  const oldIds = [...exclude].filter((id) => !/^CONT_/i.test(id));
  if (oldIds.length) {
    notices.push(`${oldIds.length} of ${exclude.size} excludeIds had no effect: use the last part of each url (CONT_AWD_...), not the awardId.`);
  }

  // USASpending caps a page at 100 rows; page through up to the requested limit.
  // Pages are separate requests. When a new award comes in between two of them, the
  // last award of a page is the first one of the next page again: count it once.
  const seen = new Set();
  const results = [];
  let readError = null;
  let more = false; // awards were left out because of the limit
  for (let page = 1; page <= MAX_PAGES && results.length < limit; page += 1) {
    let rows;
    try {
      rows = await fetchPage(filters, fields, sort, page, pause);
    } catch (e) {
      if (page === 1 || e.final) throw e;
      readError = `${e.message} (page ${page})`;
      break;
    }
    for (const r of rows) {
      const key = awardKey(r);
      const id = key ?? JSON.stringify(r);
      if (seen.has(id)) continue;
      seen.add(id);
      if (!(key && exclude.has(key.toUpperCase()))) results.push(r);
    }
    more = results.length > limit || rows.length === PAGE_SIZE;
    if (rows.length < PAGE_SIZE) break;
  }
  if (more && !readError) {
    notices.push(`More awards may match. These are the ${newAwardsOnly ? 'ones signed last' : 'largest'}${results.length < limit ? ', among the 5,000 that a run can read' : ''}. Narrow the search${limit < 50 ? ' or raise limit' : ''} to get the others.`);
  }
  if (agency && !agency.known && !seen.size && !readError) {
    const hint = agency.suggestion ? `Did you mean "${agency.suggestion}"?` : 'USAspending needs the official name written out, for example "Department of Energy" or "Department of the Army".';
    notices.push(`Nothing matched the agency "${String(input.agency).trim()}". ${hint}`);
  }
  if (payer && !seen.size && !readError) {
    const hint = payer.suggestion ? ` Did you mean "${payer.suggestion}"?` : ' USAspending needs the official name written out.';
    notices.push(`No awards match this search with "${String(input.fundingAgency).trim()}" as the funding agency.${payer.known ? '' : hint}`);
  }

  const out = results.slice(0, limit).map((r) => ({
    awardId: r['Award ID'] || null,
    recipient: r['Recipient Name'] || null,
    awardAmountUsd: r['Award Amount'] ?? null,
    totalOutlaysUsd: r['Total Outlays'] ?? null,
    awardingAgency: r['Awarding Agency'] || null,
    awardingSubAgency: r['Awarding Sub Agency'] || null,
    ...(payer && { fundingAgency: r['Funding Agency'] || null, fundingSubAgency: r['Funding Sub Agency'] || null }),
    startDate: r['Start Date'] || null,
    endDate: r['End Date'] || null,
    ...(newAwardsOnly && { signedDate: r['Base Obligation Date'] || null }),
    description: r['Description'] || null,
    url: r.generated_internal_id
      ? `https://www.usaspending.gov/award/${r.generated_internal_id}`
      : null,
  }));
  out.notices = notices;
  out.readError = readError;
  return out;
}
