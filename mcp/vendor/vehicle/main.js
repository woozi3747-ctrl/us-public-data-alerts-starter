import { fetch } from '../../src/net.mjs'; // added by tools/sync-vendor.mjs
// US Vehicle Recall Lookup
// Safety recall campaigns for a list of vehicles (make/model/modelYear)
// from the official NHTSA API. Free, no API key.
//
// Input: { "vehicles": [{ "make": "honda", "model": "accord", "modelYear": 2020 }] }

import { hasPower, hybridNames, isComplete, label, nameId, otherSpellings, plainNames, readVehicle, sameName, similarNames, spellings, twinSpellings, vehicleId } from './names.js';
import { rowId } from './save.js';

export const ROW_KEY = ['campaignNumber', 'make', 'model', 'modelYear'];

const BASE = 'https://api.nhtsa.gov/recalls/recallsByVehicle';
const MODELS = 'https://api.nhtsa.gov/products/vehicle/models';
const MAX_SIMILAR_VEHICLES = 50; // vehicles of one run for which similar names are looked up
const MAX_HYBRID_VEHICLES = 50; // vehicles with recalls for which the names of the hybrids are looked up

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchVehicle(v) {
  const qs = new URLSearchParams({
    make: v.make, model: v.model, modelYear: String(v.modelYear),
  });
  // NHTSA answers 504 now and then for a valid vehicle; retry 5xx/429 twice
  // with a short pause before giving up. A 400 (nothing under this name) is final.
  let res;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    res = await fetch(`${BASE}?${qs}`, { headers: { 'User-Agent': 'vehicle-recall-lookup/0.1' } });
    if (res.ok || !RETRY_STATUSES.has(res.status) || attempt === 3) break;
    await sleep(800 * attempt);
  }
  if (!res.ok) {
    const err = new Error(`NHTSA ${res.status} for ${label(v)}`);
    err.status = res.status;
    throw err;
  }
  const body = await res.json();
  return (body.results || []).map((r) => ({
    make: r.Make || v.make,
    model: r.Model || v.model,
    modelYear: r.ModelYear || v.modelYear,
    campaignNumber: r.NHTSACampaignNumber,
    reportReceivedDate: r.ReportReceivedDate, // dd/mm/yyyy
    component: r.Component,
    summary: r.Summary,
    consequence: r.Consequence,
    remedy: r.Remedy,
    notes: r.Notes || null,
    parkIt: r.parkIt ?? null,
    parkOutside: r.parkOutSide ?? null,
    overTheAirUpdate: r.overTheAirUpdate ?? null,
  }));
}

// The recalls under a name, for Mercedes-Benz under both of its spellings: "GLE350" and "GLE 350" have different ones. Each campaign once.
// If one of them gets no answer, none counts: half of the recalls must not look like all of them.
async function fetchName(v) {
  const twins = twinSpellings(v);
  if (!twins.length) return fetchVehicle(v);
  const rows = new Map();
  let none;
  for (const one of [v, ...twins]) {
    try {
      for (const row of await fetchVehicle(one)) {
        if ((one === v || (sameName(row.make, v.make) && sameName(row.model, v.model))) && !rows.has(row.campaignNumber)) rows.set(row.campaignNumber, row);
      }
    } catch (e) {
      if (e.status !== 400) throw e;
      none ??= e;
    }
  }
  if (!rows.size && none) throw none;
  return [...rows.values()];
}
const namesOf = (rows) => [...new Set(rows.map((row) => row.model))].join(' and ');

// Asks for the name as it was entered. If NHTSA has nothing under it, asks again with other hyphens and spaces.
// The answer counts only if NHTSA's own name has the same letters and digits, so another model never slips in.
async function lookUp(v) {
  try {
    const rows = await fetchName(v);
    const other = twinSpellings(v).length && rows.some((row) => row.model.toLowerCase() !== v.model.toLowerCase());
    return { rows, readAs: other ? `${rows[0].make} ${namesOf(rows)}` : undefined };
  } catch (e) {
    if (e.status !== 400) throw e;
    for (const other of otherSpellings(v)) {
      let rows;
      try {
        rows = await fetchName(other);
      } catch (e2) {
        if (e2.status === 400) continue;
        throw e2;
      }
      if (rows.length && rows.every((row) => sameName(row.make, v.make) && sameName(row.model, v.model))) {
        return { rows, readAs: `${rows[0].make} ${namesOf(rows)}` };
      }
    }
    throw e;
  }
}

// The names of a make and year in NHTSA's list of models. `kept` saves the answers of this run.
async function listModels(make, modelYear, kept) {
  const key = vehicleId({ make, model: '', modelYear });
  if (!kept.has(key)) {
    const res = await fetch(`${MODELS}?${new URLSearchParams({ modelYear, make, issueType: 'r' })}`, { headers: { 'User-Agent': 'vehicle-recall-lookup/0.1' } });
    if (!res.ok && res.status !== 400) throw new Error(`NHTSA models ${res.status}`);
    const results = res.ok ? (await res.json()).results : [];
    kept.set(key, (results ?? []).filter((r) => r?.make && r?.model));
  }
  return kept.get(key);
}

async function listFor(v, kept) {
  for (const make of [v.make, ...spellings(v.make)]) {
    const listed = await listModels(make, v.modelYear, kept);
    if (listed.length) return listed;
  }
  return [];
}

// Which of these names have recalls? They are only reported, never added to the results: they can be another car.
async function askNames(names, make, modelYear, mayAsk) {
  const found = [];
  for (const model of names) {
    if (found.some((other) => sameName(other.model, model))) continue;
    if (mayAsk && !mayAsk()) { found.cut = true; break; }
    let rows;
    try {
      rows = await fetchName({ make, model, modelYear });
    } catch (e) {
      if (e.status === 400) continue;
      throw e;
    }
    if (rows.length && rows.every((row) => sameName(row.make, make) && sameName(row.model, model))) {
      found.push({ make: rows[0].make, model: rows[0].model, modelYear, numbers: [...new Set(rows.map((row) => row.campaignNumber))] });
    }
  }
  return found;
}

// NHTSA returned nothing for this vehicle. Which similar names have recalls?
// Returns null if NHTSA stopped answering, so that nobody reads it as "none".
async function findSimilar(v, kept, mayAsk) {
  try {
    const listed = await listFor(v, kept);
    const make = listed[0]?.make ?? v.make;
    const found = await askNames(similarNames(v.model, listed.map((r) => r.model), make), make, v.modelYear, mayAsk);
    return found.cut && !found.length ? null : Object.assign(found.map(({ numbers, ...name }) => ({ ...name, campaigns: numbers.length })), { cut: found.cut });
  } catch {
    return null;
  }
}

// NHTSA has recalls for this vehicle. Does it have others under the name of a hybrid or plug-in of the same model, or, if this is the
// name of a hybrid, under the plain name? `entered` tells which names the customer looks up anyway. Returns null if NHTSA stopped answering.
async function findOthers(v, rows, kept, entered, mayAsk) {
  try {
    const { make, model } = rows[0]; // NHTSA's spelling
    const plain = plainNames(model, make);
    const others = plain.length ? plain : hybridNames(model, (await listFor(v, kept)).map((r) => r.model), make);
    const names = others.filter((name) => !entered.has(nameId({ make, modelYear: v.modelYear }, name)));
    const known = new Set(rows.map((row) => row.campaignNumber));
    const all = await askNames(names, make, v.modelYear, mayAsk);
    const found = all.map((other) => ({ ...other, numbers: other.numbers.filter((n) => !known.has(n)) }))
      .filter((other) => other.numbers.length)
      .map(({ numbers, ...name }) => ({ entered: label(v), ...name, campaignNumbers: numbers }));
    return { cut: all.cut, ...(plain.length ? { plain: found, hybrids: [] } : { plain: [], hybrids: found }) };
  } catch {
    return null;
  }
}
const hasOthers = (v) => !hasPower(v.model) || plainNames(v.model, v.make).length > 0;

// Returns all campaigns. src/actor.js passes hooks to save them vehicle by vehicle:
//   done       ids of vehicles that an earlier start of this run has finished
//   canSave    false: stop, nothing more can be saved
//   onVehicle  gets the id and the new rows of a vehicle; returns false if not all rows were saved
//   mayAsk     false: look up the vehicles that are left, but no other names (used by the MCP server, which has a time limit)
export async function run(input = {}, { done, canSave, onVehicle, mayAsk } = {}) {
  const vehicles = Array.isArray(input.vehicles) ? input.vehicles : [];
  if (!vehicles.length) throw new Error('vehicles is empty. Enter at least one vehicle with make, model and modelYear, for example honda, accord, 2020.');
  if (!vehicles.some((v) => isComplete(readVehicle(v)))) {
    throw new Error('No entry in vehicles has a make, a model and a modelYear. Nothing was searched. Example: honda, accord, 2020.');
  }
  const seen = new Set();
  const out = [];
  // NHTSA returns the same HTTP 400 for a vehicle without recalls and for a name
  // that it does not use (e.g. "accord sport"), and 5xx for some old model years. One bad entry used to
  // throw and fail the whole run; now it is recorded in out.skippedVehicles
  // and the other vehicles still return their campaigns.
  // reason: "incomplete" (a field is empty), "no results" (HTTP 400) or "no answer".
  // With "no results" comes similarNames: other names under which NHTSA has recalls, or null if that is not known.
  const skippedVehicles = [];
  const respelled = [];
  const asked = new Set();
  const kept = new Map();
  // Recalls that NHTSA has only under the hybrid name of a vehicle in the results, or only under the plain name of a hybrid, and the
  // number of vehicles for which that was not looked up (over the limit, no answer, or finished before a restart).
  const underHybridNames = [];
  const underPlainNames = [];
  const entered = new Set(vehicles.map((v) => nameId(readVehicle(v))));
  let hybridsLeft = MAX_HYBRID_VEHICLES;
  let hybridsUnknown = 0;
  let similarLeft = MAX_SIMILAR_VEHICLES;
  let vehiclesLeft = 0;
  const left = (index) => vehicles.slice(index).filter((x) => !done?.has(vehicleId(readVehicle(x)))).length;
  for (const [index, given] of vehicles.entries()) {
    const v = readVehicle(given);
    const id = vehicleId(v);
    if (asked.has(id)) continue;
    if (done?.has(id)) {
      asked.add(id);
      if (hasOthers(v)) hybridsUnknown += 1;
      continue;
    }
    if (canSave && !canSave()) {
      vehiclesLeft = left(index);
      break;
    }
    asked.add(id);
    const skip = (reason, error, more) => skippedVehicles.push({ make: given?.make ?? null, model: given?.model ?? null, modelYear: given?.modelYear ?? null, error, reason, ...more });
    if (!isComplete(v)) {
      skip('incomplete', 'make, model and modelYear are all needed');
      continue;
    }
    let rows;
    try {
      const found = await lookUp(v);
      rows = found.rows;
      if (found.readAs) respelled.push({ entered: `${v.make} ${v.model}`, readAs: found.readAs });
    } catch (e) {
      if (e.status === 400) {
        similarLeft -= 1;
        skip('no results', e.message, { similarNames: similarLeft >= 0 && (mayAsk?.() ?? true) ? await findSimilar(v, kept, mayAsk) : null });
      } else skip('no answer', e.message);
      continue;
    }
    const fresh = rows.filter((row) => {
      const key = rowId(row, ROW_KEY);
      return !seen.has(key) && seen.add(key);
    });
    out.push(...fresh);
    if (onVehicle && !(await onVehicle(id, fresh))) {
      vehiclesLeft = left(index);
      break;
    }
    if (!rows.length || !hasOthers(v)) continue;
    hybridsLeft -= 1;
    const others = hybridsLeft >= 0 && (mayAsk?.() ?? true) ? await findOthers(v, rows, kept, entered, mayAsk) : null;
    if (others) {
      underHybridNames.push(...others.hybrids);
      underPlainNames.push(...others.plain);
    }
    if (!others || others.cut) hybridsUnknown += 1;
  }
  out.skippedVehicles = skippedVehicles;
  out.respelled = respelled;
  out.underHybridNames = underHybridNames;
  out.underPlainNames = underPlainNames;
  out.hybridsUnknown = hybridsUnknown;
  out.vehiclesLeft = vehiclesLeft;
  return out;
}
