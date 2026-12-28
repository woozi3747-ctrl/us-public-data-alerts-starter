// Adds only the rows that this run has not saved yet.
//
// Apify restarts a run with the same dataset when it moves the run to another
// server, and when a user resurrects it. Every row that reaches the dataset is
// charged, so saving a row again would charge it twice.
//
// `key` lists the fields that identify a row. Rows are counted per key: if a
// result holds the same key twice and one is saved, the other is still added.

const ITEM_EVENT = 'apify-default-dataset-item';
const isBlank = (value) => value === undefined || value === null || String(value).trim() === '';
const sortFields = (_, value) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
  : value);

export const hasKey = (row, key) => !key.some((field) => isBlank(row[field]));

// A row with a blank key field is identified by its whole content. Otherwise all
// rows without, say, a recall number would count as one and the same recall.
export const rowId = (row, key) => (hasKey(row, key)
  ? JSON.stringify(key.map((field) => row[field]))
  : JSON.stringify(row, sortFields));

async function readAll(dataset, fields) {
  const rows = [];
  for (;;) {
    const { items } = await dataset.getData({ offset: rows.length, limit: 1000, ...(fields && { fields }) });
    if (!items.length) return rows;
    rows.push(...items);
  }
}

// For tools that save while they read: call add() for each part of the result.
export async function openSaver(Actor, key) {
  const dataset = await Actor.openDataset();
  let saved = await readAll(dataset, key);
  if (saved.some((row) => !hasKey(row, key))) saved = await readAll(dataset);
  const left = new Map();
  for (const row of saved) left.set(rowId(row, key), (left.get(rowId(row, key)) ?? 0) + 1);

  const charging = Actor.getChargingManager();
  const { isPayPerEvent } = charging.getPricingInfo();
  const saver = {
    total: saved.length, // rows in the dataset now
    added: 0, // rows added by this start
    // True when the maximum cost of the run does not cover one more row. The SDK
    // would still save one row then, above the maximum the user has set.
    isFull: () => isPayPerEvent && charging.calculateMaxEventChargeCountWithinLimit(ITEM_EVENT) <= 0,
    // Returns how many rows did not fit in the maximum cost of the run.
    async add(rows, maxTotal = Infinity) {
      const missing = rows.filter((row) => {
        const id = rowId(row, key);
        const count = left.get(id) ?? 0;
        if (count) left.set(id, count - 1);
        return !count;
      }).slice(0, Math.max(maxTotal - saver.total, 0));
      if (!missing.length) return 0;
      if (saver.isFull()) return missing.length;
      const { chargedCount } = await Actor.pushData(missing);
      const added = isPayPerEvent ? Math.min(chargedCount, missing.length) : missing.length;
      saver.added += added;
      saver.total += added;
      return missing.length - added;
    },
  };
  return saver;
}

// For tools that save the whole result at once. With `keepTotal`, the dataset never
// grows beyond rows.length: new records must not push it above the user's result limit.
export async function saveNew(Actor, rows, key, { keepTotal = false } = {}) {
  const saver = await openSaver(Actor, key);
  const notSaved = await saver.add(rows, keepTotal ? rows.length : Infinity);
  if (notSaved) {
    await Actor.setStatusMessage(
      `Saved ${saver.total} of ${saver.total + notSaved} results. Stopped at the maximum cost of the run. Resurrect the run with a higher maximum to get the rest.`,
      { isStatusMessageTerminal: true },
    );
  }
  return { added: saver.added, total: saver.total, notSaved };
}
