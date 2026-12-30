# US public data alerts: Python, Node and MCP starter

[![us-public-data-alerts-starter MCP server on Glama](https://glama.ai/mcp/servers/woozi3747-ctrl/us-public-data-alerts-starter/badges/score.svg)](https://glama.ai/mcp/servers/woozi3747-ctrl/us-public-data-alerts-starter)

Watch five official U.S. government data sources with one small script. No API keys, no
packages to install, and one record format for all of them.

| Command | Source | What you get |
|---|---|---|
| `federal-register` | FederalRegister.gov | Rules, proposed rules, notices, presidential documents |
| `fda` | openFDA | Food, drug and medical device recalls |
| `cpsc` | CPSC SaferProducts.gov | Consumer product recalls |
| `nhtsa` | NHTSA | Vehicle recalls by make, model and year |
| `usaspending` | USAspending.gov | New federal contract awards |

## Quick start

You need Python 3.9 or newer, or Node 18.19 or newer. Download this repository, then:

```bash
python3 python/alerts.py federal-register --term tariff --term "export control" --type RULE
python3 python/alerts.py fda --product food --match listeria --days 90
python3 python/alerts.py cpsc --match battery --days 60
python3 python/alerts.py nhtsa --vehicle "honda,accord,2020"
python3 python/alerts.py usaspending --term cybersecurity --min-amount 100000
```

The Node script takes the same commands: `node node/alerts.mjs cpsc --match battery`.

## Get only what is new

Add `--state seen.json`. The script remembers what it printed and skips it next time:

```bash
python3 python/alerts.py cpsc --match battery --state seen.json
```

To run this every day for free, copy [examples/daily-alert.yml](examples/daily-alert.yml)
into `.github/workflows/` in your own copy of this repository. It opens a GitHub issue when
something new appears.

## Options

| Option | Works with | Meaning |
|---|---|---|
| `--days N` | all except `nhtsa` | Look-back window, 1 to 365. Default 30 |
| `--term TEXT` | `federal-register`, `usaspending` | Search done by the API. Repeat for more terms |
| `--type TYPE` | `federal-register` | `RULE`, `PRORULE`, `NOTICE` or `PRESDOCU`. Repeatable |
| `--match TEXT` | `fda`, `cpsc` | Whole word or phrase, including regular plurals. Repeat for OR |
| `--product NAME` | `fda` | `food`, `drug` or `device`. Default `food` |
| `--vehicle "MAKE,MODEL,YEAR"` | `nhtsa` | Required. Repeatable |
| `--min-amount N`, `--agency NAME` | `usaspending` | Filters. The agency name must be exact |
| `--limit N` | all | Most records to print, 1 to 1,000. Default 20 |
| `--format jsonl` | all | One JSON object per line instead of text |
| `--state FILE` | all | Print only records not printed before |

Matching in the two scripts is literal: `--match lamp` does not find "headlamp", and `--match "lithium battery"`
does not find "lithium-ion battery". Add such variants yourself.

## Output

With `--format jsonl`, every source uses the same fields. This record is made up:

```json
{"source": "cpsc", "id": "26003", "date": "2026-01-15", "title": "Example Scooter Recalled",
 "summary": "...", "url": "https://www.cpsc.gov/Recalls/...",
 "details": {"recall_date": "2026-01-15", "products": ["Battery packs"], "hazards": ["Fire hazard"],
             "remedies": ["Refund"], "upcs": []}}
```

Exit code 3 means that at least one vehicle could not be checked. NHTSA gives the same error
for a name that it does not use and for a vehicle without recalls. The scripts first try other
hyphens and spaces ("f150" finds F-150). For Mercedes-Benz they always read both spellings
("GLE350" and "GLE 350"), because NHTSA files different recalls under each; one `--vehicle` is
enough. They do not look for hybrid names: add
`--vehicle "toyota,camry hybrid,2025"` yourself, or use the MCP server, which looks for them.

## Use it from an AI assistant (MCP)

[mcp/server.mjs](mcp/server.mjs) is a local MCP server with six read-only tools. It needs
Node 20 or newer and nothing else. Add this to your client's MCP configuration
([mcp/local.json](mcp/local.json)) and set the real path:

```json
{
  "mcpServers": {
    "us-public-data-alerts": {
      "command": "node",
      "args": ["/absolute/path/to/us-public-data-alerts-starter/mcp/server.mjs"]
    }
  }
}
```

To install it as one file, use the MCP bundle on the [release page](https://github.com/woozi3747-ctrl/us-public-data-alerts-starter/releases/tag/mcp-0.3.6).

Or run it in Docker with the included [Dockerfile](Dockerfile) (stdio, so pass `-i`):

```bash
docker build -t us-public-data-alerts-mcp .
docker run -i --rm us-public-data-alerts-mcp
```

[mcp/README.md](mcp/README.md) explains the inputs, the limits and what changed from version
0.1. [server.json](server.json) holds the MCP Registry manifest for this server.

## Tools

| Tool | Example question |
|---|---|
| `check_products` | Here are ten items from my shop. Have any been recalled in the last year? |
| `search_federal_register` | Which rules and proposed rules mentioned tariffs in the last 30 days? |
| `search_fda_recalls` | Which foods were recalled over listeria in the last 90 days? |
| `search_consumer_product_recalls` | Which dressers were recalled in the last year? |
| `check_vehicle_recalls` | What recalls does a 2020 Honda Accord have? |
| `search_federal_contracts` | Which cybersecurity contracts above $100,000 were signed in the last 30 days? |

## Known problems in these APIs

[docs/api-notes.md](docs/api-notes.md) lists the ones that cause wrong results without an
error. For example, USAspending reuses `Award ID` across agencies, and openFDA answers 404
when nothing matches.

## Hosted versions

[SignalData Lab](https://apify.com/signaldata-lab), which maintains this repository, also
sells hosted versions of these lookups as Apify Actors. They cost $1.50 to $3.00 per 1,000 results (December 2026; the Actor page
has the current price). This repository is free and does not need them.

Consider them if you want scheduled runs, stored results, CSV or Excel export and webhooks
without running anything yourself. Unlike the two scripts, the FDA and CPSC Actors also
match UPCs and compound words such as "headlamp". The MCP server does this too.

- [Federal Register](https://apify.com/signaldata-lab/federal-register-alert)
- [FDA recalls](https://apify.com/signaldata-lab/fda-recall-alert)
- [Consumer product recalls](https://apify.com/signaldata-lab/us-product-recall-alert)
- [Vehicle recalls](https://apify.com/signaldata-lab/us-vehicle-recall-lookup)
- [Federal contract awards](https://apify.com/signaldata-lab/us-federal-contract-award-alert)

You can also connect them to an MCP client that supports remote servers
([mcp/apify-remote.json](mcp/apify-remote.json)). That needs an Apify account.
More details and example tasks: https://signaldata-lab.pages.dev/

## Tests

`npm test` runs both test suites offline with made-up data. `npm run live-check` calls the
real APIs and compares the Python and Node results. `npm run mcp-live-check` does the same for
the MCP server. `npm run example-check` asks the example questions in this README and shows how
many results each one gets today.

## Limits

This project is not affiliated with any U.S. agency. Results are for information only and
are not legal, medical or safety advice. Data can be late or incomplete, so check every
record at its official link before you act on it.

## License

Code: [MIT](LICENSE). The data comes from the agencies above under their own terms.
