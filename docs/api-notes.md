# API notes

What tends to go wrong with these five APIs, and what this code does about it.
Notes marked *observed* come from our own runs in December 2026 and can change.
The rest is in the linked official documentation.

## Federal Register

Docs: https://www.federalregister.gov/developers/documentation/api/v1

- **A space means AND, `|` means OR** in `conditions[term]` (*observed*). Several
  `--term` values are joined with ` | `.
- **Quote phrases, not single words** (*observed*). `"export control"` is a phrase.
  Quoting one word stops the search from matching its other forms.
- **One query returns at most 10,000 documents** (*observed*), and paging then ends
  without an error. For a broad search, use a shorter `--days` window.

## openFDA enforcement reports

Docs: https://open.fda.gov/apis/food/enforcement/

- **Limits without a key:** 240 requests a minute and 1,000 a day, per IP address.
  See https://open.fda.gov/apis/authentication/
- **"No matches" is an HTTP 404.** The code returns an empty list for it. Other
  errors still stop the run.
- **Reports lag.** A company's recall announcement can come days or weeks before
  the enforcement report. An empty result does not show that a product is safe.
- **Dates look like `20260128`.** The code turns them into `2026-01-28`.

## CPSC consumer product recalls

Docs: https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information

- **Old recalls come back when CPSC edits them.** `--days` uses the last publish
  date, so compare `date` with `details.recall_date`. With `--state`, a recall you
  have already seen is not shown again after an edit.
- **UPCs sit in their own `ProductUPCs` list**, not inside each product, and many
  recalls list none. A missing UPC does not mean "not recalled".
- **A fault can come with HTTP 200** (*observed*, December 30, 2026). The search by date
  answered with a list of one record, titled "Error retrieving Recalls: The underlying
  provider failed on Open." The scripts stop with exit code 1 and leave the `--state`
  file as it is. The list without dates still worked at that time.

## NHTSA vehicle recalls

Docs: https://www.nhtsa.gov/nhtsa-datasets-and-apis

- **HTTP 400 means "nothing under this name"** (*observed*). A typo, a trim name
  ("accord sport") and a vehicle without recalls ("camry", 2025) all get it. The scripts
  print `COULD NOT CHECK` and exit with code 3, so a typo never looks like "no recalls".
- **Names are compared to the letter** (*observed*). "f150" gets a 400, "F-150" has recalls.
  After a 400 the code tries up to four other spellings and accepts an answer only if NHTSA's
  own name has the same letters and digits.
- **Hybrids and plug-ins can have their own name and their own recalls** (*observed*):
  ESCAPE PHEV, RAV4 PRIME, WRANGLER 4XE. The model list at
  `/products/vehicle/models` does not contain all of them. The two scripts do not look for
  such names. The MCP server does, but it does not know every name either.
- **The same name can be written in two ways** (*observed*). The brake recall 25V392 is under
  XC90PHEV for 2022 and not under XC90. "xc90 phev" gets a 400 for 2022, but the recall notice
  writes XC90 PHEV for 2025.
- **Mercedes-Benz recalls are split between two spellings** (*observed*). For 2022, "GLE350" has
  3 recalls and "GLE 350" has 4 others, among them the fuel pump recall 23V880. Neither answer
  mentions the other. The two scripts read both. If one of the two requests fails, they print
  `COULD NOT CHECK` and no recalls, so half of the list never looks like all of it. Recalls are
  under the number of the model: "gle" gets a 400.
- **Dates are day first** (*observed*). `10/12/2020` is 10 December 2020.
- **There is no VIN lookup here.** To see whether one car still needs a repair, use
  https://www.nhtsa.gov/recalls

## USAspending contract awards

Docs: https://github.com/fedspendingtransparency/usaspending-api/blob/master/usaspending_api/api_contracts/contracts/v2/search/spending_by_award.md

- **`Award ID` is not unique.** Different agencies reuse values such as `0001`
  (*observed*). Use `generated_internal_id` to remove duplicates.
- **A date range alone also returns old contracts** that had any recent change. The
  code sends `"date_type": "new_awards_only"`. See the time period section of
  https://github.com/fedspendingtransparency/usaspending-api/blob/master/usaspending_api/api_contracts/search_filters.md
- **Agencies report with a delay**, so the most recent weeks are incomplete.
- **Parts of departments can pay without signing** (*observed*). CISA has no contracts as the
  awarding agency and 273 in a year as the funding agency (December 2026).
- The code reads at most 5,000 awards per run.
