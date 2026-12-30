#!/usr/bin/env python3
"""Watch five keyless U.S. government data sources from one script.

Standard library only. Python 3.9 or newer.

  python python/alerts.py federal-register --term tariff --type RULE --days 14
  python python/alerts.py fda --product food --match "peanut" --match "milk"
  python python/alerts.py cpsc --match battery --days 30
  python python/alerts.py nhtsa --vehicle "honda,accord,2020"
  python python/alerts.py usaspending --term cybersecurity --min-amount 100000

Add --state seen.json to print only records you have not been shown before.

Exit codes: 0 = done, 1 = request failed, 2 = bad arguments,
3 = done, but at least one vehicle could not be checked.
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlencode

USER_AGENT = "us-public-data-alerts-starter/1.0"
RETRY_STATUS = {429, 500, 502, 503, 504}
FR_TYPES = ("RULE", "PRORULE", "NOTICE", "PRESDOCU")
FR_FIELDS = ("title", "type", "abstract", "document_number", "html_url",
             "publication_date", "agencies", "effective_on", "comments_close_on")
SPENDING_FIELDS = ["Award ID", "Recipient Name", "Award Amount", "Awarding Agency",
                   "Awarding Sub Agency", "Base Obligation Date", "Start Date",
                   "End Date", "Description", "generated_internal_id"]


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def get_json(url, body=None, retry_delay=1.0):
    """GET (or POST when body is given) and decode JSON. Retries 429 and 5xx twice."""
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    for attempt in range(1, 4):
        try:
            req = urllib.request.Request(url, data=data, headers=headers)
            with urllib.request.urlopen(req, timeout=90) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            if err.code not in RETRY_STATUS or attempt == 3:
                detail = err.read().decode("utf-8", "replace")[:200]
                raise ApiError(err.code, f"HTTP {err.code} from {url.split('?')[0]}: {detail}") from err
        except (urllib.error.URLError, TimeoutError) as err:
            if attempt == 3:
                raise ApiError(None, f"Could not reach {url.split('?')[0]}: {err}") from err
        time.sleep(retry_delay * attempt)


def matches(words, *texts):
    """True if any word or phrase appears as whole words. The last word may also be a
    regular plural: charger/chargers, watch/watches, battery/batteries."""
    if not words:
        return True
    haystack = " ".join(str(t) for t in texts if t).lower()
    for word in words:
        parts = [re.escape(p) for p in word.lower().split()]
        if not parts:
            continue
        last = parts[-1]
        parts[-1] = last[:-1] + "(?:y|ies)" if re.search(r"[^aeiou]y$", last) else last + "(?:s|es)?"
        if re.search(r"(?<![a-z0-9])" + r"[\s-]+".join(parts) + r"(?![a-z0-9])", haystack):
            return True
    return False


def record(source, id_, date, title, summary, url, **details):
    return {"source": source, "id": id_, "date": date, "title": title,
            "summary": summary, "url": url, "details": details}


def names(items):
    return [i["Name"] for i in items or [] if i.get("Name")]


# --- One generator per source. Newest records come first where the API can sort. ---

def federal_register(opts, today):
    start = today - dt.timedelta(days=opts["days"])
    params = [("per_page", 100), ("order", "newest"),
              ("conditions[publication_date][gte]", start.isoformat())]
    params += [("conditions[type][]", t) for t in opts.get("types") or []]
    terms = [t.strip() for t in opts.get("terms") or [] if t.strip()]
    if terms:
        # A space means AND and "|" means OR. Quote phrases only: quoting a
        # single word switches off matching of its other forms.
        params.append(("conditions[term]", " | ".join(f'"{t}"' if " " in t else t for t in terms)))
    params += [("fields[]", f) for f in FR_FIELDS]
    url = "https://www.federalregister.gov/api/v1/documents.json?" + urlencode(params)
    while url:
        body = get_json(url)
        for r in body.get("results") or []:
            yield record("federal-register", r["document_number"], r["publication_date"],
                         r.get("title"), r.get("abstract"), r.get("html_url"),
                         type=r.get("type"),
                         agencies=[a["name"] for a in r.get("agencies") or [] if a.get("name")],
                         effective_on=r.get("effective_on"),
                         comments_close_on=r.get("comments_close_on"))
        url = body.get("next_page_url")


def fda(opts, today):
    start = today - dt.timedelta(days=opts["days"])
    product = opts["product"]
    base = f"https://api.fda.gov/{product}/enforcement.json"
    window = f"report_date:[{start:%Y%m%d}+TO+{today:%Y%m%d}]"
    for skip in range(0, 25001, 1000):
        try:
            body = get_json(f"{base}?search={window}&limit=1000&skip={skip}&sort=report_date:desc")
        except ApiError as err:
            if err.status == 404:  # openFDA answers 404 when nothing matches
                return
            raise
        rows = body.get("results") or []
        for r in rows:
            if not matches(opts.get("match"), r.get("product_description"),
                           r.get("recalling_firm"), r.get("reason_for_recall")):
                continue
            number, day = r["recall_number"], r["report_date"]
            yield record("fda", f"{product}:{number}", f"{day[:4]}-{day[4:6]}-{day[6:]}",
                         r.get("product_description"), r.get("reason_for_recall"),
                         f"{base}?search=recall_number:%22{number}%22",
                         classification=r.get("classification"), status=r.get("status"),
                         firm=r.get("recalling_firm"),
                         distribution=r.get("distribution_pattern"))
        if len(rows) < 1000:
            return


def cpsc_fault(rows):
    """CPSC reports a fault with HTTP 200 and one record (seen December 30, 2026). Read as a recall,
    it looks like "no recalls"."""
    if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
        return True
    if any(re.match(r"\s*error\b.*\brecalls?\b", str(r.get("Title") or ""), re.I) for r in rows):
        return True
    return bool(rows) and not any(r.get("RecallNumber") or r.get("RecallID") for r in rows)


def cpsc(opts, today):
    start = today - dt.timedelta(days=opts["days"])
    rows = get_json("https://www.saferproducts.gov/RestWebServices/Recall?format=json"
                    f"&LastPublishDateStart={start}&LastPublishDateEnd={today}")
    if cpsc_fault(rows):
        raise ApiError(None, "CPSC answered with an error instead of recalls. This does not mean that there are none. "
                             "Try again later.")
    rows.sort(key=lambda r: str(r.get("LastPublishDate")), reverse=True)
    for r in rows:
        products = names(r.get("Products"))
        if not matches(opts.get("match"), r.get("Title"), r.get("Description"), *products,
                       *names(r.get("Manufacturers"))):
            continue
        yield record("cpsc", str(r["RecallNumber"]), str(r["LastPublishDate"])[:10],
                     r.get("Title"), r.get("Description"), r.get("URL"),
                     recall_date=str(r.get("RecallDate"))[:10], products=products,
                     hazards=names(r.get("Hazards")), remedies=names(r.get("Remedies")),
                     upcs=[u["UPC"] for u in r.get("ProductUPCs") or [] if u.get("UPC")])


def spellings(name):
    """NHTSA compares names to the letter: "f150" gets the same HTTP 400 as a car that does
    not exist, "F-150" has recalls."""
    forms = [name.replace(" ", "-"),  # cr v -> cr-v
             re.sub(r"(?<=[^\W\d_])(?=[0-9])", "-", name),  # f150 -> f-150
             re.sub(r"(?<=[^\W\d_])(?=[0-9])", " ", name),  # model3 -> model 3
             name.replace("-", " "),  # silverado-1500 -> silverado 1500
             re.sub(r"[ -]", "", name)]  # rav-4 -> rav4
    return [form for form in dict.fromkeys(forms) if form != name]


def same_name(a, b):
    """The same letters and digits: "F-150" and "f150" are one name, "F-250" is another."""
    a, b = ("".join(c for c in str(x or "").lower() if c.isalnum()) for x in (a, b))
    return a == b


NOTHING_FOUND = ("NHTSA has nothing under this name. Either the vehicle has no recalls or NHTSA writes the name differently. "
                 "Hybrids and plug-ins can have a name and recalls of their own, such as CAMRY HYBRID.")
MERCEDES_HINT = " NHTSA has this make as MERCEDES-BENZ and files recalls under the number of the model: GLE350, not GLE."


def twins(make, model):
    """Mercedes-Benz stands under two spellings with different recalls. 2022: "GLE350" has three and
    "GLE 350" has four others, one of them for the fuel pump. It is one car, so both have to be read."""
    if not same_name(make, "mercedes-benz"):
        return []
    forms = [re.sub(r"(?<=[^\W\d_])[ -]?(?=[0-9])", gap, model, count=1) for gap in ("", " ")]
    return [form for form in dict.fromkeys(forms) if form != model]


def recalls_under(make, model, year):
    """The rows under exactly this name, or None if NHTSA answers with HTTP 400."""
    query = urlencode({"make": make, "model": model, "modelYear": year})
    try:
        return get_json("https://api.nhtsa.gov/recalls/recallsByVehicle?" + query).get("results") or []
    except ApiError as err:
        if err.status != 400:
            raise
        return None


def vehicle_recalls(make, model, year):
    def same_car(r):
        # Another spelling counts only if NHTSA's own name is the same, so another model never slips in.
        return same_name(r.get("Make"), make) and same_name(r.get("Model"), model)

    asked = set()
    maker = "mercedes-benz" if same_name(make, "mercedes-benz") else make
    # The twins come first: "AMG GLE 53" is AMG GLE53 at NHTSA, and spellings() changes every space or none.
    models = list(dict.fromkeys(twins(maker, model) + spellings(model)))
    others = [(maker, m) for m in models] + [(m, model) for m in spellings(maker)]
    for i, (mk, md) in enumerate([(maker, model)] + others[:4]):
        asked.add((mk, md))
        rows = recalls_under(mk, md, year)
        if rows is None or (i > 0 and not (rows and all(map(same_car, rows)))):
            continue
        # A failed request ends in an error here: half of the recalls must not look like all of them.
        for form in twins(mk, md):
            if (mk, form) not in asked:
                # search() drops a campaign that is under both
                rows = rows + [r for r in recalls_under(mk, form, year) or [] if same_car(r)]
        return rows
    raise ApiError(400, NOTHING_FOUND + (MERCEDES_HINT if make.lower().startswith("mercedes") else ""))


def nhtsa(opts, today, not_checked):
    for make, model, year in opts["vehicles"]:
        try:
            rows = vehicle_recalls(make, model, year)
        except ApiError as err:
            # An unknown make/model/year and a vehicle without recalls both give an HTTP 400 here.
            # Report it: "could not check" must never look like "no recalls".
            not_checked.append({"vehicle": f"{make} {model} {year}", "error": str(err)})
            continue
        for r in rows:
            campaign = r["NHTSACampaignNumber"]
            day, month, yyyy = r["ReportReceivedDate"].split("/")  # day first
            yield record("nhtsa", f"{campaign}|{make}|{model}|{year}".lower(), f"{yyyy}-{month}-{day}",
                         r.get("Component"), r.get("Summary"),
                         f"https://api.nhtsa.gov/recalls/campaignNumber?campaignNumber={campaign}",
                         vehicle=f"{make} {model} {year}", campaign=campaign,
                         consequence=r.get("Consequence"), remedy=r.get("Remedy"),
                         park_it=r.get("parkIt"), park_outside=r.get("parkOutSide"))


def usaspending(opts, today):
    start = today - dt.timedelta(days=opts["days"])
    filters = {
        "award_type_codes": ["A", "B", "C", "D"],  # contracts
        # Without new_awards_only, old contracts that were merely modified come back too.
        "time_period": [{"start_date": start.isoformat(), "end_date": today.isoformat(),
                         "date_type": "new_awards_only"}],
    }
    if opts.get("terms"):
        filters["keywords"] = opts["terms"]
    if opts.get("min_amount"):
        filters["award_amounts"] = [{"lower_bound": opts["min_amount"]}]
    if opts.get("agency"):
        filters["agencies"] = [{"type": "awarding", "tier": "toptier", "name": opts["agency"]}]
    for page in range(1, 51):
        body = get_json("https://api.usaspending.gov/api/v2/search/spending_by_award/",
                        {"filters": filters, "fields": SPENDING_FIELDS, "limit": 100, "page": page,
                         "sort": "Base Obligation Date", "order": "desc", "subawards": False})
        rows = body.get("results") or []
        for r in rows:
            uid = r["generated_internal_id"]  # "Award ID" is not unique across agencies
            yield record("usaspending", uid, r.get("Base Obligation Date"),
                         r.get("Recipient Name"), r.get("Description"),
                         f"https://www.usaspending.gov/award/{uid}",
                         award_id=r.get("Award ID"), amount_usd=r.get("Award Amount"),
                         agency=r.get("Awarding Agency"), sub_agency=r.get("Awarding Sub Agency"),
                         start_date=r.get("Start Date"), end_date=r.get("End Date"))
        if len(rows) < 100:
            return


SOURCES = {"federal-register": federal_register, "fda": fda, "cpsc": cpsc,
           "nhtsa": nhtsa, "usaspending": usaspending}


def search(source, opts, seen=(), limit=20, today=None):
    """Return {"records", "stopped_at_limit", "not_checked"}, skipping ids in `seen`."""
    today = today or dt.datetime.now(dt.timezone.utc).date()
    not_checked, records, done, stopped = [], [], set(seen), False
    args = (opts, today, not_checked) if source == "nhtsa" else (opts, today)
    for item in SOURCES[source](*args):
        if item["id"] in done:
            continue
        if len(records) == limit:
            stopped = True
            break
        done.add(item["id"])
        records.append(item)
    return {"records": records, "stopped_at_limit": stopped, "not_checked": not_checked}


def load_state(path):
    if not path or not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def save_state(path, state):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(state, fh, indent=1, sort_keys=True)
        fh.write("\n")
    os.replace(tmp, path)


def vehicle(text):
    parts = [p.strip() for p in text.split(",")]
    if len(parts) != 3 or not all(parts) or not re.fullmatch(r"\d{4}", parts[2]):
        raise argparse.ArgumentTypeError('use "make,model,year", for example "honda,accord,2020"')
    return tuple(parts)


def bounded(low, high):
    def parse(text):
        try:
            value = int(text)
        except ValueError:
            value = low - 1
        if not low <= value <= high:
            raise argparse.ArgumentTypeError(f"must be a whole number from {low} to {high}")
        return value
    return parse


def build_parser():
    shared = argparse.ArgumentParser(add_help=False)
    shared.add_argument("--limit", type=bounded(1, 1000), default=20, help="most records to print (default 20)")
    shared.add_argument("--format", choices=("text", "jsonl"), default="text")
    shared.add_argument("--state", metavar="FILE", help="remember printed records; print only new ones")
    days = argparse.ArgumentParser(add_help=False)
    days.add_argument("--days", type=bounded(1, 365), default=30, help="look-back window (default 30)")

    parser = argparse.ArgumentParser(description="Watch five keyless U.S. government data sources.")
    sub = parser.add_subparsers(dest="source", required=True)
    p = sub.add_parser("federal-register", parents=[shared, days], help="rules, proposed rules, notices")
    p.add_argument("--term", dest="terms", action="append", help="repeat for OR")
    p.add_argument("--type", dest="types", action="append", choices=FR_TYPES)
    p = sub.add_parser("fda", parents=[shared, days], help="food, drug and device recalls")
    p.add_argument("--product", choices=("food", "drug", "device"), default="food")
    p.add_argument("--match", action="append", help="whole word or phrase; repeat for OR")
    p = sub.add_parser("cpsc", parents=[shared, days], help="consumer product recalls")
    p.add_argument("--match", action="append", help="whole word or phrase; repeat for OR")
    p = sub.add_parser("nhtsa", parents=[shared], help="vehicle recalls")
    p.add_argument("--vehicle", dest="vehicles", action="append", type=vehicle, required=True,
                   metavar="MAKE,MODEL,YEAR")
    p = sub.add_parser("usaspending", parents=[shared, days], help="new federal contract awards")
    p.add_argument("--term", dest="terms", action="append")
    p.add_argument("--min-amount", type=bounded(0, 10**12), default=0)
    p.add_argument("--agency", help='exact name, for example "Department of Defense"')
    return parser


def main(argv=None):
    args = vars(build_parser().parse_args(argv))
    source, state_path = args.pop("source"), args.pop("state")
    limit, fmt = args.pop("limit"), args.pop("format")
    try:
        state = load_state(state_path)
        result = search(source, args, seen=state.get(source, []), limit=limit)
    except (ApiError, OSError, ValueError) as err:
        print(f"error: {err}", file=sys.stderr)
        return 1
    for r in result["records"]:
        if fmt == "jsonl":
            print(json.dumps(r, ensure_ascii=False))
        else:
            print(f"{r['date']}  {r['id']}\n  {' '.join((r['title'] or '').split())[:160]}\n  {r['url']}")
    if state_path:
        state[source] = state.get(source, []) + [r["id"] for r in result["records"]]
        save_state(state_path, state)
    kind = "new record(s)" if state_path else "record(s)"
    more = f", stopped at --limit {limit}, more are available" if result["stopped_at_limit"] else ""
    print(f"{source}: {len(result['records'])} {kind}{more}", file=sys.stderr)
    for miss in result["not_checked"]:
        print(f"COULD NOT CHECK {miss['vehicle']} (this does not mean no recalls): {miss['error']}",
              file=sys.stderr)
    return 3 if result["not_checked"] else 0


if __name__ == "__main__":
    sys.exit(main())
