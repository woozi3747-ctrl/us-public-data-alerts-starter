// Local stand-in for the five APIs. Field names follow the public APIs; the values are invented.
import http from 'node:http';

const ago = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const flat = (n) => ago(n).replaceAll('-', '');
const dmy = (n) => ago(n).split('-').reverse().join('/');

export const DATA = {
  cpsc: [
    { RecallID: 1, RecallNumber: '27001', RecallDate: `${ago(5)}T00:00:00`, LastPublishDate: `${ago(5)}T00:00:00`, Title: 'Example Space Heaters Recalled Due to Fire Hazard', Description: 'Portable heaters.', URL: 'https://www.cpsc.gov/Recalls/27001', Products: [{ Name: 'Space heater', Model: 'KX-200' }], Hazards: [{ Name: 'Fire' }], Remedies: [{ Name: 'Refund' }], Manufacturers: [], Retailers: [], ProductUPCs: [{ UPC: '081131328947' }] },
    { RecallID: 2, RecallNumber: '27002', RecallDate: `${ago(40)}T00:00:00`, LastPublishDate: `${ago(1)}T00:00:00`, Title: 'Example Carseats Recalled Due to Fall Hazard', Description: 'Infant carseats.', URL: 'https://www.cpsc.gov/Recalls/27002', Products: [{ Name: 'Infant carseat' }], Hazards: [{ Name: 'Fall' }], Remedies: [], Manufacturers: [], Retailers: [], ProductUPCs: [] },
    { RecallID: 3, RecallNumber: '99097', RecallDate: '1999-04-15T00:00:00', LastPublishDate: `${ago(3)}T00:00:00`, Title: 'Old Toy Recall', Description: 'Toys.', URL: 'https://www.cpsc.gov/Recalls/99097', Products: [{ Name: 'Toy' }], Hazards: [], Remedies: [], Manufacturers: [], Retailers: [], ProductUPCs: [] },
    { RecallID: 4, RecallNumber: '27004', RecallDate: `${ago(200)}T00:00:00`, LastPublishDate: `${ago(200)}T00:00:00`, Title: 'E. Xample Recalls Girls Knit Sweaters Due to Burn Hazard', Description: 'Sweaters.', URL: 'https:/www.cpsc.gov/Recalls/27004', Products: [{ Name: 'Girls Knit Sweaters' }], Hazards: [{ Name: 'Burn' }], Remedies: [], Manufacturers: [], Retailers: [], Importers: [{ Name: 'Quillmark Trading, Inc., of Garden City, New York' }], ProductUPCs: [] },
    { RecallID: 5, RecallNumber: '27005', RecallDate: `${ago(210)}T00:00:00`, LastPublishDate: `${ago(210)}T00:00:00`, Title: 'Fernmoor Recalls Adult Bed Rails Due to Entrapment Hazard', Description: 'Rails.', URL: 'https://www.cpsc.gov/Recalls/27005', Products: [{ Name: 'Adult Bed Rails' }], Hazards: [], Remedies: [], Manufacturers: [], Retailers: [], ProductUPCs: [] },
    { RecallID: 6, RecallNumber: '27006', RecallDate: `${ago(220)}T00:00:00`, LastPublishDate: `${ago(220)}T00:00:00`, Title: 'Hillcrest Recalls Plush Rabbits Due to Choking Hazard', Description: 'Pools.', URL: 'https://www.cpsc.gov/Recalls/2099/Tidewater-Recalls-Inflatable-Pools-Due-to-Drowning-Hazard', Products: [{ Name: 'Inflatable pool' }], Hazards: [], Remedies: [], Manufacturers: [], Retailers: [], ProductUPCs: [] },
  ],
  device: [{ recall_number: 'Z-0001-2099', classification: 'Class II', status: 'Ongoing', report_date: flat(100), recalling_firm: 'Example Devices', product_description: 'Example infusion pump', reason_for_recall: 'Test reason' }],
  food: [
    { recall_number: 'F-0002-2099', classification: 'Class I', status: 'Ongoing', report_date: flat(9), recalling_firm: 'Example Foods', product_description: `Peanut butter bar ${'x'.repeat(800)}`, reason_for_recall: 'Undeclared milk', code_info: 'UPC 0 81131 32894 7' },
    { recall_number: 'F-0001-2099', classification: 'Class II', status: 'Ongoing', report_date: flat(30), recalling_firm: 'Example Dairy', product_description: 'Buttermilk biscuits', reason_for_recall: 'Test reason' },
  ],
  drug: [{ recall_number: 'D-0001-2099', classification: 'Class II', status: 'Ongoing', report_date: flat(12), recalling_firm: 'Example Pharma', product_description: 'Example tablets 10 mg', reason_for_recall: 'Test reason', openfda: { generic_name: ['EXAMPLOMYCIN'] } }],
};
// Numbers seen on the real API on 2026-12-29 (shortened lists). Everything else about these vehicles is invented.
const CARS = {
  'ford|escape|2020': ['19V633000', '26V782000'], 'ford|escape phev|2020': ['25V789000'], 'ford|f-150|2020': ['20V001000'],
  'toyota|camry hybrid|2025': ['24V548000', '25V059000', '25V744000', '25V869000', '26V511000', '25V595000'],
  'toyota|rav4|2022': ['22V519000'], 'toyota|rav4 hybrid|2022': ['22V239000'], 'toyota|rav4 prime|2022': ['22V239000', '22V519000', '23V478000'],
  'jeep|wrangler|2021': ['21V028000', '26V363000'], 'jeep|wrangler phev|2021': ['21V949000'], 'jeep|wrangler 4xe|2021': ['24V720000', '26V363000'],
  'volvo|xc90|2022': ['22V793000', '23V001000', '23V827000', '25V179000'], 'volvo|xc90phev|2022': ['25V392000'], 'ford|fusion|2019': ['19V001000'], 'ford|fusion energi|2019': ['19V099000'],
  // Mercedes-Benz stands under two spellings with different recalls (seen on the NHTSA API 2026-12-30). 2025 Grand Cherokee: seen 2026-12-30.
  'mercedes-benz|gle350|2022': ['22V936000', '23V178000', '23V835000'], 'mercedes-benz|gle 350|2022': ['23V880000', '22V365000', '24V724000', '22V680000'],
  'mercedes-benz|gle 450|2022': ['23V880000'], 'mercedes-benz|glb 250|2022': ['22V001000'],
  'mercedes-benz|amg gle53|2022': ['22V231000', '22V365000', '22V680000', '22V936000', '23V178000', '23V445000', '23V880000', '24V207000'],
  'jeep|grand cherokee 4xe|2025': ['26V328000'], 'jeep|grand cherokee|2025': ['25V741000', '25V576000', '26V001000', '26V002000', '26V328000'],
  'bmw|330i|2022': ['22V003000'], 'land rover|range rover|2021': ['21V668000'],
};
const MODELS = { 'ford|2020': ['ESCAPE', 'ESCAPE HEV', 'ESCAPE PHEV', 'F-150'], 'toyota|2025': ['CAMRY HYBRID', 'COROLLA'], 'jeep|2021': ['WRANGLER', 'WRANGLER UNLIMITED'] };
const veh = (c, d, m) => ({ Make: 'HONDA', Model: m.toUpperCase(), ModelYear: '2020', NHTSACampaignNumber: c, ReportReceivedDate: d, Component: 'TEST', Summary: 'S', Consequence: 'C', Remedy: 'R', parkIt: false, parkOutSide: true });

// The title is the one seen on December 30, 2026. The other fields are assumed: all empty.
export const CPSC_FAULT = { RecallID: 0, RecallNumber: null, RecallDate: null, Description: null, URL: null, Title: 'Error retrieving Recalls: The underlying provider failed on Open.', ConsumerContact: null, LastPublishDate: null, Products: null, Inconjunctions: null, Images: null, Injuries: null, Manufacturers: null, Retailers: null, Importers: null, Distributors: null, ManufacturerCountries: null, ProductUPCs: null, Hazards: null, Remedies: null, RemedyOptions: null };
// Old recalls that make the list as long as the real one.
export const longList = (rows = DATA.cpsc) => [...rows, ...Array.from({ length: 10_000 }, (_, i) => ({ RecallID: 1000 + i, RecallNumber: `80${i}`, RecallDate: '1988-01-01T00:00:00', LastPublishDate: '1999-01-01T00:00:00', Title: 'Old Heaters Recalled', Description: '', URL: 'https://www.cpsc.gov/Recalls/80', Products: [{ Name: 'Heaters' }] }))];

export function startMock() {
  const seen = [];
  const state = { down: new Set(), html: new Set(), slow: new Set(), empty: new Set(), noModels: new Set(), cpscFault: new Set(), cpscAll: new Set(), missing: 0 }; // hosts
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const u = new URL(req.url, 'http://x');
    const [, host, ...rest] = u.pathname.split('/');
    const path = `/${rest.join('/')}`;
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    seen.push({ host, path, params: u.searchParams, raw: u.search, body, agent: req.headers['user-agent'], at: Date.now() });
    const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(typeof data === 'string' ? data : JSON.stringify(data)); };
    if (state.slow.has(host)) return;
    if (state.down.has(host)) return send(500, {});
    if (state.html.has(host)) return send(200, '<html>maintenance</html>');
    const q = (k) => u.searchParams.get(k);
    if (state.empty.has(host)) return host === 'api.fda.gov' ? send(404, { error: { code: 'NOT_FOUND' } }) : send(200, []);
    if (host === 'www.saferproducts.gov') {
      if (!u.search.includes('Date')) { // the complete list. cpscAll holds the lists that it can answer with
        const [all] = state.cpscAll;
        return send(200, all ?? []);
      }
      if (state.cpscFault.has(host)) return send(200, [CPSC_FAULT]);
      const field = q('RecallDateStart') ? 'RecallDate' : 'LastPublishDate';
      const [a, b] = [q(`${field}Start`), q(`${field}End`)];
      return send(200, DATA.cpsc.filter((r) => r[field].slice(0, 10) >= a && r[field].slice(0, 10) <= b));
    }
    if (host === 'api.fda.gov') {
      const kind = path.split('/')[1];
      if (q('test') === 'gone') return send(404, '<html>gone</html>');
      const [, a, b] = /^report_date:\[(\d{8}) TO (\d{8})\]$/.exec(q('search')) ?? [];
      if (!a) return send(400, { error: { code: 'BAD_REQUEST' } });
      const all = (DATA[kind] ?? []).filter((r) => r.report_date >= a && r.report_date <= b);
      const rows = all.slice(Number(q('skip')), Number(q('skip')) + 1000);
      return rows.length ? send(200, { meta: { results: { total: all.length + state.missing } }, results: rows }) : send(404, { error: { code: 'NOT_FOUND', message: 'No matches found!' } });
    }
    if (host === 'www.federalregister.gov') {
      if (q('conditions[term]') === 'nomatch') return send(200, { count: 0 }); // no "results" at all, as the API does
      return send(200, { count: 12, results: [{ title: 'T', type: 'Rule', document_number: '2099-00001', publication_date: ago(2), abstract: null, effective_on: null, comments_close_on: null, agencies: [{ raw_name: 'TEST AGENCY' }, { name: 'Test Agency' }], html_url: 'https://www.federalregister.gov/d/2099-00001' }] });
    }
    if (host === 'api.nhtsa.gov') {
      const [make, model, year] = ['make', 'model', 'modelYear'].map((k) => q(k)?.toLowerCase());
      if (path === '/products/vehicle/models') {
        if (state.noModels.has(make)) return send(503, {});
        const names = MODELS[`${make}|${year}`] ?? [];
        return send(200, { count: names.length, results: names.map((name) => ({ modelYear: year, make: make.toUpperCase(), model: name })) });
      }
      const numbers = CARS[`${make}|${model}|${year}`];
      if (numbers) return send(200, { Count: numbers.length, results: numbers.map((n, i) => ({ ...veh(n, dmy(10 + i), model), Make: make.toUpperCase(), ModelYear: year })) });
      if (make !== 'honda' && make !== 'a') return send(400, { Count: 0, results: [] });
      if (/^accord sport$|hybrid|^accord-|^accordsport$/.test(model)) return send(400, { Count: 0, Message: 'Bad request', results: [] });
      if (q('model') === 'none') return send(200, { Count: 0, results: [] });
      return send(200, { Count: 2, results: [veh(`${q('model')}1`, dmy(300), q('model')), veh(`${q('model')}2`, dmy(20), q('model'))] });
    }
    if (host === 'api.usaspending.gov') {
      const { filters, fields } = body;
      if ((filters.keywords ?? []).includes('nomatch')) return send(200, { results: [] });
      const row = { 'Award ID': '0001', 'Recipient Name': 'EXAMPLE INC', 'Award Amount': 250000.5, 'Awarding Agency': 'Department of Energy', 'Awarding Sub Agency': 'Department of Energy', 'Start Date': ago(4), 'End Date': null, 'Base Obligation Date': ago(4), Description: 'TEST', generated_internal_id: 'CONT_AWD_1' };
      if ((filters.keywords ?? []).includes('many')) return send(200, { results: Array.from({ length: 100 }, (_, i) => ({ ...row, generated_internal_id: `CONT_AWD_P${body.page}_${i}` })) });
      return send(200, { results: [row, { ...row, generated_internal_id: 'CONT_AWD_2' }].map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => fields.includes(k)))) });
    }
    return send(404, {});
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}`, seen, state, close: () => { server.closeAllConnections(); server.close(); } })));
}
