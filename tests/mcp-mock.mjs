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
const veh = (c, d, m) => ({ Make: 'HONDA', Model: m.toUpperCase(), ModelYear: '2020', NHTSACampaignNumber: c, ReportReceivedDate: d, Component: 'TEST', Summary: 'S', Consequence: 'C', Remedy: 'R', parkIt: false, parkOutSide: true });

export function startMock() {
  const seen = [];
  const state = { down: new Set(), html: new Set(), slow: new Set(), empty: new Set(), missing: 0 }; // hosts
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
      if (q('model') === 'accord sport') return send(400, { Count: 0, Message: 'Bad request', results: [] });
      if (q('model') === 'none') return send(200, { Count: 0, results: [] });
      return send(200, { Count: 2, results: [veh(`${q('model')}1`, dmy(300), q('model')), veh(`${q('model')}2`, dmy(20), q('model'))] });
    }
    if (host === 'api.usaspending.gov') {
      const { filters, fields } = body;
      if ((filters.keywords ?? []).includes('nomatch')) return send(200, { results: [] });
      const row = { 'Award ID': '0001', 'Recipient Name': 'EXAMPLE INC', 'Award Amount': 250000.5, 'Awarding Agency': 'Department of Energy', 'Awarding Sub Agency': 'Department of Energy', 'Start Date': ago(4), 'End Date': null, 'Base Obligation Date': ago(4), Description: 'TEST', generated_internal_id: 'CONT_AWD_1' };
      return send(200, { results: [row, { ...row, generated_internal_id: 'CONT_AWD_2' }].map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => fields.includes(k)))) });
    }
    return send(404, {});
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}`, seen, state, close: () => { server.closeAllConnections(); server.close(); } })));
}
