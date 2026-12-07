import unittest

from bolig import boligsiden as bs
from bolig.run import apply_sale_check, diff_scope, record_sale


def ctx(today="2026-12-07"):
    return {"today": today, "run": today.replace("-", "") + "0700", "slot": "am", "errors": []}


def rec(cid, price, aid=None, road="nyelandsvej", days=10):
    return {"caseID": cid, "addressID": aid or f"a-{cid}", "area": "frederiksberg", "type": "condo",
            "address": f"Nyelandsvej {cid}", "road": road, "zip": 2000, "price": price,
            "m2": 80, "daysOnMarket": days, "url": "u"}


class DiffTests(unittest.TestCase):
    def test_first_run_is_silent(self):
        cases = {}
        ev = diff_scope(cases, {"1": rec("1", 5_000_000)}, "frederiksberg", ctx(), set(), silent=True)
        self.assertEqual(ev, [])
        self.assertEqual(cases["1"]["status"], "aktiv")
        self.assertEqual(cases["1"]["listed_since"], "2026-11-27")

    def test_new_price_removed(self):
        cases = {}
        diff_scope(cases, {"1": rec("1", 5_000_000), "2": rec("2", 4_000_000)}, "frederiksberg", ctx(), set(), silent=True)
        ev = diff_scope(cases, {"1": rec("1", 4_800_000), "3": rec("3", 3_000_000)}, "frederiksberg", ctx("2026-12-08"), set())
        kinds = sorted(e["kind"] for e in ev)
        self.assertEqual(kinds, ["fjernet", "ny", "pris"])
        pris = next(e for e in ev if e["kind"] == "pris")
        self.assertEqual((pris["old_price"], pris["price"]), (5_000_000, 4_800_000))
        self.assertEqual(cases["2"]["status"], "fjernet")
        self.assertEqual(cases["1"]["price_history"], [["2026-12-07", 5_000_000], ["2026-12-08", 4_800_000]])

    def test_other_streets_are_silent(self):
        cases = {}
        diff_scope(cases, {}, "frederiksberg", ctx(), set(), silent=True)
        ev = diff_scope(cases, {"9": rec("9", 1, road="gl-kongevej")}, "frederiksberg", ctx(), set())
        self.assertEqual(ev, [])
        ev = diff_scope(cases, {"8": rec("8", 1, road="gl-kongevej")}, "frederiksberg", ctx(), {"a-8"})
        self.assertEqual([e["kind"] for e in ev], ["ny"])

    def test_relisted_under_new_case(self):
        cases = {}
        diff_scope(cases, {"1": rec("1", 5_000_000, aid="X")}, "frederiksberg", ctx(), set(), silent=True)
        diff_scope(cases, {}, "frederiksberg", ctx("2026-12-08"), set())
        ev = diff_scope(cases, {"2": rec("2", 4_500_000, aid="X")}, "frederiksberg", ctx("2026-12-20"), set())
        self.assertEqual([e["kind"] for e in ev], ["genudbudt"])
        self.assertEqual(cases["1"]["status"], "genudbudt")


class SaleTests(unittest.TestCase):
    def setUp(self):
        self.cases = {}
        diff_scope(self.cases, {"1": rec("1", 5_000_000)}, "frederiksberg", ctx(), set(), silent=True)
        diff_scope(self.cases, {}, "frederiksberg", ctx("2026-12-10"), set())
        self.r = self.cases["1"]

    def test_sale_found(self):
        addr = {"registrations": [
            {"type": "normal", "amount": 3_000_000, "date": "2015-01-01"},
            {"type": "family", "amount": 1, "date": "2026-12-20"},
            {"type": "normal", "amount": 4_900_000, "date": "2026-12-05"},
        ]}
        ev = apply_sale_check(self.r, addr, ctx("2027-01-15"))
        self.assertEqual(ev["kind"], "solgt")
        self.assertEqual((self.r["sale"]["date"], self.r["sale"]["amount"]), ("2026-12-05", 4_900_000))
        self.assertIn("-2.0%", ev["text"])
        sales = {}
        s = record_sale(sales, self.r["sale"]["registration"], {"addressID": "a-1", "livingArea": 80}, self.r, "2027-01-15")
        self.assertEqual((s["amount"], s["m2"], s["last_ask"], s["area"]), (4_900_000, 80, 5_000_000, "frederiksberg"))
        self.assertEqual(len(sales), 1)
        # only the matched sale is stored, never older sales of the same address
        self.assertIsNone(record_sale(sales, self.r["sale"]["registration"], {"addressID": "a-1", "livingArea": 80}, self.r, "2027-01-16"))

    def test_withdrawn_after_120_days(self):
        self.assertIsNone(apply_sale_check(self.r, {"registrations": []}, ctx("2027-02-01")))
        ev = apply_sale_check(self.r, {"registrations": []}, ctx("2027-04-20"))
        self.assertEqual(ev["kind"], "trukket")


class SlugTests(unittest.TestCase):
    def test_parse_slug(self):
        self.assertEqual(
            bs.parse_slug("https://www.boligsiden.dk/adresse/nyelandsvej-73-3-4-2000-frederiksberg-01470598__73__3___4"),
            ("nyelandsvej-73-3-4-2000-frederiksberg", "nyelandsvej", 2000))
        self.assertEqual(bs.parse_slug("https://www.boligsiden.dk/adresse/c-f-richs-vej-12-st-th-2000-frederiksberg")[1:],
                         ("c-f-richs-vej", 2000))

    def test_address_text(self):
        self.assertEqual(bs.address_text({"roadName": "Nyelandsvej", "houseNumber": "1", "floor": "st", "door": "tv",
                                          "zipCode": 2000, "cityName": "Frederiksberg"}),
                         "Nyelandsvej 1, st. tv, 2000 Frederiksberg")


if __name__ == "__main__":
    unittest.main()
