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

## NHTSA vehicle recalls

Docs: https://www.nhtsa.gov/nhtsa-datasets-and-apis

- **An unknown make, model or year is an HTTP 400** (*observed*), not an empty list. The
  scripts print `COULD NOT CHECK` and exit with code 3, so a typo or a trim name
  ("accord sport") never looks like "no recalls".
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
- The code reads at most 5,000 awards per run.
