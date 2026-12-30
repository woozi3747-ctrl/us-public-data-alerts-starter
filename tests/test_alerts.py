import contextlib
import datetime as dt
import io
import json
import os
import pathlib
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

HERE = pathlib.Path(__file__).parent
sys.path.insert(0, str(HERE.parent / "python"))
import alerts  # noqa: E402


def fixture(name):
    return json.loads((HERE / "fixtures" / name).read_text(encoding="utf-8"))


ROUTES = fixture("responses.json")["routes"]


class FakeWeb:
    """Stands in for urllib.request.urlopen."""

    def __init__(self):
        self.requests = []

    def __call__(self, req, timeout=None):
        body = json.loads(req.data) if req.data else None
        self.requests.append({"url": req.full_url, "body": body} if body else {"url": req.full_url})
        for r in ROUTES:
            if req.full_url.startswith(r["url"]) and ("page" not in r or r["page"] == (body or {}).get("page")):
                raw = json.dumps(r["json"], separators=(",", ":")).encode()
                if r.get("status", 200) != 200:
                    raise urllib.error.HTTPError(req.full_url, r["status"], "", {}, io.BytesIO(raw))
                return contextlib.closing(io.BytesIO(raw))
        raise AssertionError("no fixture for " + req.full_url)


class AlertsTest(unittest.TestCase):
    def setUp(self):
        self.web = FakeWeb()
        patcher = mock.patch("urllib.request.urlopen", self.web)
        patcher.start()
        self.addCleanup(patcher.stop)

    def cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                code = alerts.main(list(args))
            except SystemExit as stop:
                code = stop.code
        return code, out.getvalue(), err.getvalue()

    def test_shared_cases(self):
        for c in fixture("cases.json"):
            with self.subTest(c["name"]):
                self.web.requests.clear()
                result = alerts.search(c["source"], c["opts"], seen=c.get("seen", []),
                                       limit=c["limit"], today=dt.date(2026, 1, 31))
                self.assertEqual(json.loads(json.dumps(result)), c["expected"]["result"])
                self.assertEqual(self.web.requests, c["expected"]["requests"])

    def test_matching(self):
        for word, text, expected in fixture("matching.json"):
            self.assertEqual(alerts.matches([word], text), expected, f"{word} in {text}")

    def test_retries(self):
        def web(*codes):
            replies = iter(codes)

            def call(req, timeout=None):
                call.count += 1
                code = next(replies)
                if code != 200:
                    raise urllib.error.HTTPError(req.full_url, code, "", {}, io.BytesIO(b""))
                return contextlib.closing(io.BytesIO(b'{"ok": true}'))
            call.count = 0
            return call

        for codes, status, count in (((503, 200), None, 2), ((503, 503, 503, 200), 503, 3), ((400, 200), 400, 1)):
            fake = web(*codes)
            with self.subTest(codes), mock.patch("urllib.request.urlopen", fake):
                if status:
                    with self.assertRaises(alerts.ApiError) as caught:
                        alerts.get_json("https://example.test/", retry_delay=0)
                    self.assertEqual(caught.exception.status, status)
                else:
                    self.assertEqual(alerts.get_json("https://example.test/", retry_delay=0), {"ok": True})
                self.assertEqual(fake.count, count)

    def test_state_prints_a_record_once(self):
        with tempfile.TemporaryDirectory() as folder:
            args = ("cpsc", "--match", "battery", "--limit", "1", "--format", "jsonl",
                    "--state", os.path.join(folder, "seen.json"))
            lines = [self.cli(*args)[1].strip() for _ in range(3)]
        self.assertEqual([json.loads(x)["id"] if x else None for x in lines], ["20002", "26003", None])

    def test_error_record_of_cpsc(self):
        fault = {"RecallID": 0, "RecallNumber": None, "LastPublishDate": None,
                 "Title": "Error retrieving Recalls: The underlying provider failed on Open."}
        for rows in ([fault], [{"RecallID": 0, "Title": None}], [{**fault, "RecallID": 7}], {"x": 1}, [None]):
            with self.subTest(rows), tempfile.TemporaryDirectory() as folder, \
                    mock.patch.object(alerts, "get_json", return_value=rows):
                state = pathlib.Path(folder, "seen.json")
                state.write_text('{"cpsc": ["1"]}', encoding="utf-8")
                code, out, err = self.cli("cpsc", "--state", str(state))
                self.assertEqual((code, out, state.read_text(encoding="utf-8")), (1, "", '{"cpsc": ["1"]}'))
                self.assertIn("CPSC answered with an error instead of recalls. This does not mean", err)
        with mock.patch.object(alerts, "get_json", return_value=[]):
            self.assertEqual(self.cli("cpsc")[0], 0)

    def test_exit_codes(self):
        self.assertEqual(self.cli("cpsc")[0], 0)
        self.assertEqual(self.cli("cpsc", "--days", "0")[0], 2)
        self.assertEqual(self.cli("nhtsa")[0], 2)
        self.assertEqual(self.cli("nope")[0], 2)
        code, _, err = self.cli("nhtsa", "--vehicle", "honda,accord sport,2020")
        self.assertEqual(code, 3)
        self.assertIn("COULD NOT CHECK honda accord sport 2020", err)


if __name__ == "__main__":
    unittest.main()
