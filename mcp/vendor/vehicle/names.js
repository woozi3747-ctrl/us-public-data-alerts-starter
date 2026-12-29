// Reads one entry of `vehicles` and finds other ways to write its name.
//
// NHTSA compares names to the letter. It answers " accord " and "f150" with the same HTTP 400 as a car that does not
// exist, although it has recalls for ACCORD and F-150.

const text = (value) => (typeof value === 'string' || typeof value === 'number'
  ? String(value).normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ').trim()
  : '');
const HAS_SIGN = /[\p{L}\p{N}]/u;

// Short names of three makes. NHTSA has the full ones.
const MAKES = new Map([['mercedes', 'MERCEDES-BENZ'], ['mercedes benz', 'MERCEDES-BENZ'], ['mercedesbenz', 'MERCEDES-BENZ'], ['vw', 'VOLKSWAGEN'], ['chevy', 'CHEVROLET']]);
const fullMake = (make) => MAKES.get(make.toLowerCase()) ?? make;
export const readVehicle = (v) => ({ make: fullMake(text(v?.make)), model: text(v?.model), modelYear: text(v?.modelYear) });
export const isComplete = (v) => [v.make, v.model, v.modelYear].every((part) => HAS_SIGN.test(part));
// Entries that differ only in spaces or capitals are the same vehicle.
export const vehicleId = (v) => JSON.stringify([v.make, v.model, v.modelYear].map((part) => part.toLowerCase()));
export const label = (v) => [v.make, v.model, v.modelYear].filter(Boolean).join(' ').slice(0, 60);

// Only the letters and digits: "F-150", "f 150" and "F150" are the same name, "F-250" is not.
const core = (name) => String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const sameName = (a, b) => core(a) === core(b);
export const nameId = (v, model = v.model) => [v.make, model, v.modelYear].map(core).join('|');

export const spellings = (name) => {
  const forms = [
    name.replaceAll(' ', '-'), // cr v -> cr-v
    name.replace(/(?<=\p{L})(?=\d)/gu, '-'), // f150 -> f-150
    name.replace(/(?<=\p{L})(?=\d)/gu, ' '), // model3 -> model 3
    name.replaceAll('-', ' '), // silverado-1500 -> silverado 1500
    name.replace(/[ -]/g, ''), // rav-4 -> rav4
  ];
  return [...new Set(forms)].filter((form) => form !== name);
};
// Mercedes-Benz stands under two spellings with different recalls. 2022: GLE350 has 3 and "GLE 350" has 4 others, among them the fuel pump
// 23V880; C300 3 and "C 300" 6 others; S580 2 and "S 580" 5 others, one of the brakes (seen on the NHTSA API 2026-12-30). It is one car,
// so both are read. The only other maker tried, Lexus, has RX350 and nothing under "RX 350".
export function twinSpellings(v) {
  if (core(v.make) !== 'mercedesbenz') return [];
  const forms = ['', ' '].map((gap) => v.model.replace(/(?<=\p{L})[ -]?(?=\d)/u, gap));
  return [...new Set(forms)].filter((model) => model !== v.model).map((model) => ({ ...v, model }));
}
const MAX_TRIES = 4;
export const otherSpellings = (v) => [
  ...spellings(v.model).map((model) => ({ ...v, model })),
  ...(core(v.make) === 'mercedesbenz' ? [] : spellings(v.make)).map((make) => ({ ...v, make })),
].slice(0, MAX_TRIES);

// Other names that may be the same car. NHTSA files recalls of the 2025 Toyota Camry under CAMRY HYBRID only, and has
// recalls under CIVIC but none under CIVIC SEDAN, although its own list of models has CIVIC SEDAN.
// "XC90PHEV" is "XC90 PHEV": NHTSA writes the plug-ins of Volvo both ways, depending on the year.
const words = (name) => String(name).toLowerCase().replace(/(\d)(phev|bev)\b/g, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const startsWith = (long, short) => short.every((word, i) => word === long[i]);
// NHTSA's list of models has "AUDI Q5", but its recalls of that car are under "Q5" and "AUDI Q5" gets HTTP 400.
const withoutMake = (name, make) => {
  const cut = String(name).slice(String(make ?? '').length).trim();
  return make && String(name).toLowerCase().startsWith(`${make.toLowerCase()} `) ? cut : name;
};
// Hybrids and plug-ins. NHTSA files the battery recall 25V789 of the 2020 Ford Escape under ESCAPE PHEV only, although
// ESCAPE has 24 others. Its list of models is not complete (2025 has no RAV4 HYBRID, which has recalls), so the plain
// name with HYBRID is always asked for. The list adds names such as CIVIC SEDAN HYBRID. COROLLA CROSS HYBRID is another car.
const POWER = new Set(['hybrid', 'hev', 'phev', 'mhev', 'plug', 'ev', 'bev', 'electric', 'energi', 'prime', '4xe']);
// The words of some makers. Of 16 popular cars measured on 2026-12-29, four had recalls under such a name that the list did
// not give: RAV4 PRIME, WRANGLER PHEV and WRANGLER 4XE, GRAND CHEROKEE 4XE, PACIFICA PLUG-IN HYBRID. The 2025 RAV4 has
// RAV4 PLUG-IN HYBRID. The other twelve had none, so other makers cost no extra request.
// Volvo: the brake recall 25V392 of June 2025 is under XC90PHEV (2020-2024, 2026) and XC90 PHEV (2025), not under XC90. It is
// also under S60PHEV, V60PHEV, XC60PHEV, S90 PHEV, C40BEV, XC40BEV (2023) and XC40 BEV (2024).
// Hyundai, Kia, Porsche and Land Rover: names with recalls that neither the plain name nor the list had in the survey of 43 cars
// (2026-12-30), such as KONA ELECTRIC 20V748, SPORTAGE PHEV 25V874 and CAYENNE E-HYBRID 23V841.
const MAKER_WORDS = new Map(Object.entries({
  toyota: ['PRIME', 'PLUG-IN HYBRID'], jeep: ['4XE', 'PHEV'], chrysler: ['PLUG-IN HYBRID'],
  hyundai: ['PLUG-IN HYBRID', 'ELECTRIC'], kia: ['PHEV', 'EV'], porsche: ['E-HYBRID'], landrover: ['PHEV'],
}));
// Plug-ins and electric cars with a name of their own, from the same survey. FUSION ENERGI: 19V099, 2019.
const OWN_NAMES = new Map(Object.entries({
  'ford|FUSION': 'FUSION ENERGI', 'mini|COOPER': 'COOPER SE', 'volkswagen|GOLF': 'E-GOLF', 'audi|A3': 'A3 SPORTBACK E-TRON', 'audi|A7': 'A7 E', 'audi|E-TRON': 'E-TRON SPORTBACK',
}).map(([key, name]) => [...key.split('|'), name]).map(([maker, plain, name]) => [`${maker}|${core(plain)}`, { maker, plain, name }]));
const VOLVO = new Map([...['s60', 's90', 'v60', 'v90', 'xc60', 'xc90'].map((m) => [m, 'PHEV']), ...['c40', 'xc40'].map((m) => [m, 'BEV'])]);
function guesses(model, make) {
  const [maker, own] = [core(make), core(model)];
  const volvo = maker === 'volvo' && VOLVO.get(own);
  if (volvo) return [`${model}${volvo}`, `${model} ${volvo}`, `${model} HYBRID`];
  const named = OWN_NAMES.get(`${maker}|${own}`)?.name;
  return [...['HYBRID', ...MAKER_WORDS.get(maker) ?? []].map((word) => `${model} ${word}`), ...(named ? [named] : [])];
}
const BODY = new Set(['sedan', 'hatchback', 'coupe', 'wagon', 'convertible']);
const PLUG_IN_TRIM = new Set(['t8', 'recharge']); // Volvo sells the XC90 PHEV as "XC90 T8" and "XC90 Recharge"
export const hasPower = (model) => words(model).some((word) => POWER.has(word));
export function hybridNames(model, listed, make) {
  if (hasPower(model)) return [];
  const own = words(model);
  const variants = listed.map((name) => withoutMake(name, make)).filter((name) => startsWith(words(name), own) && hasPower(name)
    && words(name).slice(own.length).every((word) => POWER.has(word) || BODY.has(word) || word === 'in'));
  return once([...guesses(model, make), ...variants], model);
}
// The other way round: the plain names of a hybrid. NHTSA has the battery recall 25V741 of the 2025 Grand Cherokee 4xe under GRAND CHEROKEE,
// not under GRAND CHEROKEE 4XE. In the survey 28 of 29 hybrid names with recalls lacked recalls of the plain name. The electric Blazer, Equinox and so on
// share only the name with the plain one, so they have none.
const POWER_END = /(?:[ -](?:plug[ -]?in[ -]hybrid|e-hybrid|hybrid|hev|mhev|phev|bev|ev|electric|energi|prime|4xe)|(?<=\d)(?:phev|bev))$/i;
const OTHER_CAR = /^(?:blazer|bolt|equinox|hummer|sierra|silverado)[ -]ev$/i;
export function plainNames(model, make) {
  const named = [...OWN_NAMES.values()].find((x) => x.maker === core(make) && sameName(x.name, model));
  if (named) return [named.plain];
  if (OTHER_CAR.test(model)) return [];
  const plain = model.replace(POWER_END, '');
  if (plain === model || !core(plain)) return [];
  const cut = plain.split(' '); // CIVIC SEDAN HYBRID -> CIVIC SEDAN, CIVIC
  return cut.length > 1 && BODY.has(cut.at(-1).toLowerCase()) ? [plain, cut.slice(0, -1).join(' ')] : [plain];
}
const once = (names, model) => {
  const all = new Map(names.map((name) => [name.toLowerCase(), name]));
  all.delete(model.toLowerCase());
  return [...all.values()].filter((name) => core(name));
};
// Mercedes-Benz files recalls under the number of the model: GLE350, not GLE or GLE-CLASS, and the list of models has no GLE at all.
// BMW does so for the 3 and 5 series: 330I, 530I, not 3 SERIES. (It has X3, X5 and I4 under the plain name.)
// Seen with recalls: GLE350 GLE450 GLE580 AMG GLE53 AMG GLE63 S, C300 AMG C43, GLC300 AMG GLC43, E350 E450 AMG E53, S500 S580, EQS450 EQS580,
// EQE350, 330I M340I, 530I 530E 540I. The others follow the same pattern and are not verified; a name without recalls is never shown, so a
// wrong one costs a request or two and nothing else. EQB250, EQB300 and EQB350 of 2023 had none.
const CLASSES = new Map(Object.entries({
  'mercedesbenz|gle': 'GLE350, GLE450, GLE580, GLE400E, GLE400, GLE550E, AMG GLE53, AMG GLE63 S, AMG GLE63S, AMG GLE63',
  'mercedesbenz|gls': 'GLS450, GLS580, AMG GLS63, MAYBACH GLS600, GLS550',
  'mercedesbenz|glc': 'GLC300, AMG GLC43, AMG GLC63, GLC350E',
  'mercedesbenz|gla': 'GLA250, AMG GLA35, AMG GLA45',
  'mercedesbenz|glb': 'GLB250, AMG GLB35',
  'mercedesbenz|a': 'A220, AMG A35',
  'mercedesbenz|c': 'C300, AMG C43, AMG C63, AMG C63 S, C350E, C400',
  'mercedesbenz|cla': 'CLA250, AMG CLA35, AMG CLA45',
  'mercedesbenz|e': 'E350, E450, E300, E400, AMG E53, AMG E63 S',
  'mercedesbenz|s': 'S500, S580, S450, S560, AMG S63, MAYBACH S580, S550, S580E',
  'mercedesbenz|g': 'G550, AMG G63',
  'mercedesbenz|eqs': 'EQS450, EQS580',
  'mercedesbenz|eqe': 'EQE350, EQE500',
  'bmw|3series': '330I, M340I, 330E, 320I, 340I, 328I, 335I',
  'bmw|5series': '530I, 540I, 530E, M550I, 550I, 528I, 535I',
}).map(([name, models]) => [name, models.split(', ')]));
const classModels = (model, make) => CLASSES.get(`${core(make)}|${core(model).replace(/class$/, '')}`) ?? [];
const MAX_SIMILAR = 10;
export function similarNames(entered, listed, make) {
  const model = withoutMake(entered, make); // audi "audi q5" -> q5
  const own = words(model);
  const cut = model.split(' ');
  const shorter = [cut.slice(0, -1), cut.slice(0, -2)].map((part) => part.join(' ')); // accord sport -> accord
  const longer = listed.map((name) => withoutMake(name, make)).filter((name) => sameName(name, model) || startsWith(words(name), own)); // camry -> CAMRY HYBRID, crv -> CR-V
  const bare = model === entered ? [] : [model, ...spellings(model)];
  const base = [...cut]; // accord sedan -> accord HYBRID, xc90 t8 recharge -> xc90 PHEV
  while (base.length > 1 && [BODY, PLUG_IN_TRIM].some((set) => set.has(base.at(-1).toLowerCase()))) base.pop();
  const hybrids = hybridNames(base.join(' '), listed, make);
  return once([...bare, ...classModels(model, make), ...plainNames(model, make), ...shorter.flatMap((name) => [name, ...spellings(name)]), ...hybrids, ...longer], entered).slice(0, MAX_SIMILAR); // f150 xlt -> f150, f-150
}
