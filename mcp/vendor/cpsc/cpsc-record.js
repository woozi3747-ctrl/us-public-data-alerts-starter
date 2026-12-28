// Two faults that CPSC data has had. Seen in the 576 recalls of the 12 months to December 27, 2026.
// 1 address was sent as "https:/www.cpsc.gov/...". 3 records had the title of another recall.

export function link(url) {
  const s = String(url ?? '').trim().replace(/^(https?):\/+/i, '$1://');
  return /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(s) ? s : null;
}

const words = (v) => [...new Set((String(v ?? '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).map((w) => w.replace(/s$/, '')))];
const COMMON = new Set(['and', 'the', 'with', 'for', 'set', 'kid', 'children', 'girl', 'boy', 'brand']);

// The address of a notice is made from its real title, and the record names the product. A title that agrees
// with neither is the title of another recall: "Hobby Lobby Recalls ... Plush Toys" on a record about pools.
export function foreignTitle(r) {
  let last = String(r.URL ?? '').split('/').pop();
  try { last = decodeURIComponent(last); } catch { /* keep it as it is */ }
  const address = new Set(words(last).filter((w) => /\p{L}/u.test(w)));
  const subject = words(String(r.Title ?? '').split(/ due to /i)[0]).slice(0, 8);
  if (address.size < 3 || !subject.length) return false; // nothing to compare with
  if (subject.filter((w) => address.has(w)).length / subject.length >= 0.3) return false;
  const title = new Set(words(r.Title));
  return !(r.Products ?? []).some((p) => words(p.Name).some((w) => !COMMON.has(w) && title.has(w)));
}
