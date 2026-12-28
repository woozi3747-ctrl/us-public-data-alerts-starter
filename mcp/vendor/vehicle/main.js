import { fetch } from '../../src/net.mjs'; // added by tools/sync-vendor.mjs
// US Vehicle Recall Lookup
// Safety recall campaigns for a list of vehicles (make/model/modelYear)
// from the official NHTSA API. Free, no API key.
//
// Input: { "vehicles": [{ "make": "honda", "model": "accord", "modelYear": 2020 }] }

import { rowId } from './save.js';

export const ROW_KEY = ['campaignNumber', 'make', 'model', 'modelYear'];
const vehicleId = (v) => JSON.stringify([v?.make, v?.model, v?.modelYear]);

const BASE = 'https://api.nhtsa.gov/recalls/recallsByVehicle';

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchVehicle(v) {
  const qs = new URLSearchParams({
    make: v.make, model: v.model, modelYear: String(v.modelYear),
  });
  // NHTSA answers 504 now and then for a valid vehicle; retry 5xx/429 twice
  // with a short pause before giving up. A 400 (unknown make/model) is final.
  let res;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    res = await fetch(`${BASE}?${qs}`, { headers: { 'User-Agent': 'vehicle-recall-lookup/0.1' } });
    if (res.ok || !RETRY_STATUSES.has(res.status) || attempt === 3) break;
    await sleep(800 * attempt);
  }
  if (!res.ok) {
    const err = new Error(`NHTSA ${res.status} for ${v.make} ${v.model} ${v.modelYear}`);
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

// Returns all campaigns. src/actor.js passes hooks to save them vehicle by vehicle:
//   done       ids of vehicles that an earlier start of this run has finished
//   canSave    false: stop, nothing more can be saved
//   onVehicle  gets the id and the new rows of a vehicle; returns false if not all rows were saved
export async function run(input = {}, { done, canSave, onVehicle } = {}) {
  const vehicles = Array.isArray(input.vehicles) ? input.vehicles : [];
  if (!vehicles.length) throw new Error('input.vehicles is required');
  const seen = new Set();
  const out = [];
  // NHTSA returns HTTP 400 for an unknown make/model (e.g. a trim name such as
  // "accord sport") and 5xx for some old model years. One bad entry used to
  // throw and fail the whole run; now it is recorded in out.skippedVehicles
  // and the other vehicles still return their campaigns.
  const skippedVehicles = [];
  let vehiclesLeft = 0;
  for (const [index, v] of vehicles.entries()) {
    const id = vehicleId(v);
    if (done?.has(id)) continue;
    if (canSave && !canSave()) {
      vehiclesLeft = vehicles.slice(index).filter((x) => !done?.has(vehicleId(x))).length;
      break;
    }
    let rows;
    try {
      rows = await fetchVehicle(v);
    } catch (e) {
      skippedVehicles.push({ make: v?.make ?? null, model: v?.model ?? null, modelYear: v?.modelYear ?? null, error: e.message });
      continue;
    }
    const fresh = rows.filter((row) => {
      const key = rowId(row, ROW_KEY);
      return !seen.has(key) && seen.add(key);
    });
    out.push(...fresh);
    if (onVehicle && !(await onVehicle(id, fresh))) {
      vehiclesLeft = vehicles.slice(index).filter((x) => !done?.has(vehicleId(x))).length;
      break;
    }
  }
  out.skippedVehicles = skippedVehicles;
  out.vehiclesLeft = vehiclesLeft;
  return out;
}
