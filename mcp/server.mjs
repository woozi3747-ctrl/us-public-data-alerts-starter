#!/usr/bin/env node
// A local MCP server (stdio) with five read-only tools for U.S. public data.
// No dependencies, no API keys. Node 18 or newer:  node mcp/server.mjs

import { createInterface } from 'node:readline';
import { search } from '../node/alerts.mjs';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const LONG_TEXT = 600;

const days = { type: 'integer', minimum: 1, maximum: 365, default: 30, description: 'Look-back window in days.' };
const limit = { type: 'integer', minimum: 1, maximum: 50, default: 10, description: 'Most records to return.' };
const strings = (description) => ({ type: 'array', items: { type: 'string', minLength: 1 }, description });
const schema = (properties, required = []) => ({ type: 'object', properties: { ...properties, limit }, required, additionalProperties: false });

const TOOLS = [
  {
    source: 'federal-register',
    name: 'search_federal_register',
    title: 'Search the Federal Register',
    description: 'Find U.S. rules, proposed rules, notices and presidential documents published in the last N days, newest first. Use it for regulatory changes, comment deadlines and effective dates.',
    inputSchema: schema({
      terms: strings('Words or phrases. A document matching any one of them is returned. Omit for all documents.'),
      types: { type: 'array', items: { type: 'string', enum: ['RULE', 'PRORULE', 'NOTICE', 'PRESDOCU'] }, description: 'RULE = final rule, PRORULE = proposed rule, NOTICE = notice, PRESDOCU = presidential document. Omit for all types.' },
      days,
    }),
  },
  {
    source: 'fda',
    name: 'search_fda_recalls',
    title: 'Search FDA recalls',
    description: 'Find FDA food, drug or medical device recall enforcement reports from the last N days, newest first. Reports can appear days or weeks after a company announces a recall, so an empty result does not prove a product is safe.',
    inputSchema: schema({
      product: { type: 'string', enum: ['food', 'drug', 'device'], default: 'food', description: 'Which FDA enforcement dataset to search.' },
      match: strings('Whole words or phrases looked up in the product description, firm and reason. Any one is enough. Omit for all recalls.'),
      days,
    }),
  },
  {
    source: 'cpsc',
    name: 'search_consumer_product_recalls',
    title: 'Search consumer product recalls',
    description: 'Find U.S. Consumer Product Safety Commission recalls published or updated in the last N days (toys, appliances, furniture, e-bikes and similar). An old recall reappears when CPSC updates it; compare details.recall_date with date.',
    inputSchema: schema({
      match: strings('Whole words or phrases looked up in the title, description, product names and manufacturers. Any one is enough. Omit for all recalls.'),
      days,
    }),
  },
  {
    source: 'nhtsa',
    name: 'check_vehicle_recalls',
    title: 'Check vehicle recalls',
    description: 'List NHTSA safety recall campaigns for vehicles by make, model and model year. It does not look up a VIN, so it cannot say whether one specific car was repaired. Vehicles listed in not_checked were not looked up; never report them as having no recalls.',
    inputSchema: schema({
      vehicles: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
        description: 'Vehicles to check. Use the base model name, not a trim name.',
        items: {
          type: 'object',
          properties: {
            make: { type: 'string', minLength: 1, description: 'For example honda.' },
            model: { type: 'string', minLength: 1, description: 'For example accord.' },
            year: { type: 'integer', minimum: 1950, maximum: 2100, description: 'Model year.' },
          },
          required: ['make', 'model', 'year'],
          additionalProperties: false,
        },
      },
    }, ['vehicles']),
  },
  {
    source: 'usaspending',
    name: 'search_federal_contracts',
    title: 'Search new federal contracts',
    description: 'Find new U.S. federal contract awards signed in the last N days from USAspending.gov, newest first. Changes to older contracts are left out. Agencies report late, so recent weeks are incomplete.',
    inputSchema: schema({
      terms: strings('Search words, for example cybersecurity. Omit for all contracts.'),
      min_amount: { type: 'integer', minimum: 0, default: 0, description: 'Smallest award amount in U.S. dollars.' },
      agency: { type: 'string', minLength: 1, description: 'Exact top-level awarding agency name, for example "Department of Defense".' },
      days,
    }),
  },
];

// Checks a value against the small JSON Schema subset used above.
function check(rule, value, path) {
  const fail = (why) => { throw new TypeError(`${path} ${why}`); };
  if (rule.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('must be an object');
    for (const key of Object.keys(value)) if (!Object.hasOwn(rule.properties, key)) fail(`has an unknown field "${key}"`);
    for (const key of rule.required ?? []) if (value[key] === undefined) fail(`needs "${key}"`);
    const out = {};
    for (const [key, sub] of Object.entries(rule.properties)) {
      if (value[key] !== undefined) out[key] = check(sub, value[key], `${path}.${key}`);
      else if (sub.default !== undefined) out[key] = sub.default;
    }
    return out;
  }
  if (rule.type === 'array') {
    if (!Array.isArray(value)) fail('must be a list');
    if (value.length < (rule.minItems ?? 0) || value.length > (rule.maxItems ?? 50)) fail('has too few or too many items');
    return value.map((v, i) => check(rule.items, v, `${path}[${i}]`));
  }
  if (rule.type === 'integer') {
    if (!Number.isInteger(value) || value < rule.minimum || value > (rule.maximum ?? Infinity)) fail(`must be a whole number from ${rule.minimum}${rule.maximum ? ` to ${rule.maximum}` : ''}`);
    return value;
  }
  if (typeof value !== 'string' || value.trim().length < (rule.minLength ?? 0)) fail('must be text');
  if (rule.enum && !rule.enum.includes(value)) fail(`must be one of ${rule.enum.join(', ')}`);
  return value;
}

const shorten = (s) => (typeof s === 'string' && s.length > LONG_TEXT ? `${s.slice(0, LONG_TEXT)}...` : s);

async function callTool({ name, arguments: args = {} }) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
  try {
    const { limit: max, ...opts } = check(tool.inputSchema, args, 'arguments');
    if (opts.vehicles) opts.vehicles = opts.vehicles.map((v) => [v.make, v.model, String(v.year)]);
    const result = await search(tool.source, opts, { limit: max });
    for (const r of result.records) {
      r.title = shorten(r.title);
      r.summary = shorten(r.summary);
      for (const key of Object.keys(r.details)) r.details[key] = shorten(r.details[key]);
    }
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 1) }] };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: err.message }] };
  }
}

async function handle({ method, params = {} }) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'us-public-data-alerts', version: '1.0.0' },
        instructions: 'Read-only lookups in official U.S. government data. Informational only; link the official record in every answer.',
      };
    case 'ping': return {};
    case 'tools/list':
      return {
        tools: TOOLS.map(({ source, ...tool }) => ({ ...tool, annotations: { readOnlyHint: true, openWorldHint: true } })),
      };
    case 'tools/call': return callTool(params);
    default: throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: 'Parse error' } }); return; }
  if (message?.id === undefined || typeof message.method !== 'string') return; // notification or response
  try {
    send({ id: message.id, result: await handle(message) });
  } catch (err) {
    send({ id: message.id, error: { code: err.code ?? -32603, message: err.message } });
  }
});
