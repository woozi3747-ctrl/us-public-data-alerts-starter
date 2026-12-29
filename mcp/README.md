# US Recalls, Rules and Contracts (MCP server)

Give your AI assistant a product list and ask what has been recalled. The server checks U.S. consumer product recalls (CPSC) and FDA food, drug and device recalls in one step, and tells you what matched and where. It also looks up vehicle recalls, new federal rules and new contract awards. It is read-only and needs no API key.

Try asking:

- "Here are ten items from my shop. Have any been recalled in the last year?"
- "What recalls are there for a 2020 Honda Accord?"
- "Which rules and proposed rules mentioned tariffs in the last 30 days, and when do comments close?"
- "Who won NASA contracts in the last 60 days?"

## Tools

| Tool | What it does | Main input |
|---|---|---|
| `check_products` | Checks up to 10 names, companies, models or UPC codes against CPSC and FDA recalls | `items`, optional `sources`, `days` |
| `search_consumer_product_recalls` | Searches CPSC recalls | optional `match`, `by`, `days`, `limit` |
| `search_fda_recalls` | Searches FDA food, drug or device recall reports | optional `product`, `match`, `days`, `limit` |
| `check_vehicle_recalls` | Lists NHTSA recall campaigns for up to 5 vehicles | `vehicles` (`make`, `model`, `year`) |
| `search_federal_register` | Searches rules, proposed rules, notices and presidential documents | optional `terms`, `types`, `days`, `limit` |
| `search_federal_contracts` | Finds new federal contract awards | `terms`, `agency`, `funding_agency` or `recipient`, optional `min_amount`, `days`, `limit` |

`days` goes back up to 365 days. Every answer has the source, a note on what it does not show, and `not_checked`, which lists what could not be looked up.

### How matching works

In the two recall searches, `exact` means the word, phrase, model or code is in the record: "car" finds "car" and "cars", not "carbon". `possible` means that a person should look, for one of these reasons:

- It is a related form, such as "carseat" for "car seat" or "buttermilk" for "milk".
- The recall writes the name with other dots, spaces or hyphens: "bedrails" finds "Bed Rails", "JCrew" finds "J. Crew".
- The brand and the product stand apart in the recall. "J Crew sweater" finds a recall that says "J. Crew" in one place and "Sweaters" in another.
- It is the same company name. "J Crew Group LLC" finds "J. Crew Group, LLC". Another legal form, such as "Inc." for "LLC", or another country behind it is found too, and the note says that it can be a different company.
- It is a company and one of its products: "J Crew Group LLC sweater". Both have to be in the recall.
- It is the other name of a company: "Goplus Corporation dba Costway" finds recalls that name only Costway.
- The word is only in the name of the importer or in the drug label data that openFDA adds.

`written_as` shows how the recall writes it. `check_products` shows this in `matched_text`. There, `exact` needs the words in the title, the product name or the product description, or a listed model or code. A cookie recall whose reason is "undeclared milk" is a `possible` match for "milk".

**Put the brand first:** "J Crew sweater". "sweater J Crew" works in most cases, by a stricter rule. For a company, write its legal form: "Giant Bicycle Inc" gives all its recalls, "Giant Bicycle Inc bicycle" only those of its bicycles. A color, a size or another word between brand and product can still hide a recall. Typing errors are not corrected.

Short names work best. "peanut butter" finds recalls that a full listing title misses, because the words have to appear in the same order. `check_products` lists names of more than 6 words under `not_checked`, unless the full name is in a recall. The lists are in English, so use English names. UPC codes match with or without spaces, hyphens and leading zeros. The FDA gives some recalls no number at first. Their `recall_number` is null.

## Run it

**One file, no setup.** In a client that opens MCP bundles, such as Claude Desktop, download `us-public-data-alerts-0.3.2.mcpb` from the [release page](https://github.com/woozi3747-ctrl/us-public-data-alerts-starter/releases/tag/mcp-0.3.2) and open it. `node scripts/build-mcpb.mjs` builds the same file from this repository, byte for byte, and prints its SHA-256.

**From this repository.** On your own computer (Node.js 20 or later, no dependencies):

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

As an HTTP server at `/mcp`, with a health check at `/health`:

```sh
PORT=8080 node mcp/server.mjs
```

With Docker, from the top folder of this repository:

```sh
docker build -t us-public-data-alerts-mcp .
docker run -i --rm us-public-data-alerts-mcp                    # stdio
docker run --rm -e PORT=8080 -p 8080:8080 us-public-data-alerts-mcp   # HTTP
```

`OPENFDA_API_KEY` is optional. The FDA allows fewer requests per day without a key.

## Limits

- **Not for emergency alerts.** This is a lookup tool. It does not warn you when something happens.
- **"No match" does not mean "safe".** It covers only the sources and days in the answer. Many recalls list no UPC. Meat and poultry recalls (USDA) are not included.
- **FDA data is updated weekly.** openFDA says not to use this data to issue alerts to the public or to track the lifecycle of a recall. See [fda.gov/safety/recalls](https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts) for current notices.
- **Vehicle results cover a model, not one car.** Check a VIN at [nhtsa.gov/recalls](https://www.nhtsa.gov/recalls). The server leaves half a second between requests to NHTSA. Do not use it for bulk lookups.
- **Federal Register results are not legal notice.** Use the official edition on [govinfo.gov](https://www.govinfo.gov/app/collection/fr).
- **Contract data is late.** Defense contracts appear about 90 days after signing.

## Data and privacy

The server sends the search period, vehicle names, Federal Register terms and contract filters to the government API that answers them. Product names for `check_products` and the recall searches are compared on the server and are not sent on. The server writes no log of your searches. It keeps answers from the government APIs in memory for up to 15 minutes.

Data provided by the U.S. Food and Drug Administration (https://open.fda.gov). Other sources: [CPSC](https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information), [NHTSA](https://www.nhtsa.gov/nhtsa-datasets-and-apis), [FederalRegister.gov](https://www.federalregister.gov) and [USAspending.gov](https://www.usaspending.gov). This is an independent tool. It is not affiliated with, approved by or endorsed by any of these agencies.

## Changes in version 0.3.2

- The English name of a company is found when the recall gives it in brackets behind the Chinese one: "Shenzhen Yuejia Mei Trading Co., Ltd." The same for the second company in one entry and for each of several shop names.
- "Example Widget Trading Co., Ltd. dba Fernway dresser" is an answer now. Up to 0.3.1 an item of more than 6 words was always "not checked" when nothing was found. With a clear company name in front and up to 3 words of product behind it, it is "no match" when no recall names the company.
- When recalls name the company but not the product, the note says so and gives their numbers. Before, a short item was only "no match".
- The tools, their inputs and the shape of the answers are the same.

## Changes in version 0.3.1

- A company and a product in one item work: "Giant Bicycle Inc bicycle". Up to 0.3.0 this nearly always gave "no match".
- Both names of a company work: "Goplus Corporation dba Costway", also as `d/b/a`, `d.b.a.` or "doing business as", and with a product behind them. With a product, recalls of its other products are left out.
- A country behind the legal form no longer hides a company: "Glenmark Pharmaceuticals Inc USA".
- The tools, their inputs and the shape of the answers are the same.

## Changes from version 0.1

- New tool: `check_products`.
- The recall searches also find other spellings, brands and products that stand apart, company names, and importers. These results are always `possible`.
- The path is the same: `mcp/server.mjs`. The five older tools keep their names and their input names.
- Answers are shaped differently. Records are now in `results`, not `records`, and each source has its own fields.
- `check_vehicle_recalls` takes up to 5 vehicles per call, not 20.
- `search_federal_contracts` needs at least one of `terms`, `agency`, `funding_agency` or `recipient`. Before, all of them could be left out.
- Word lists take 1 to 10 entries. To search without words, leave the field out instead of sending an empty list.
- The FDA and CPSC searches look back 90 days by default, not 30.
- Node.js 20 or newer is needed. The scripts in `node/` still run on 18.19.

## Test

From the top folder of this repository:

```sh
node --test tests/mcp.test.mjs    # no network needed
npm run mcp-live-check            # calls the real APIs
npm run example-check             # asks the example questions and counts the results
```
