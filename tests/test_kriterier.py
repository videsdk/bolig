import unittest

from bolig import kriterier as k

REC = {"caseID": "c1", "addressID": "a1", "address": "Testvej 1, 2650 Hvidovre", "price": 8_500_000, "m2": 140,
       "lot": 700, "rooms": 5, "energy": "c", "zip": 2650, "url": "u", "first_seen": "2026-12-07",
       "price_history": [["2026-12-07", 8_500_000]]}
INFO = {"flood": {"level": "lav"}, "noise": {"lden_facade": None}, "soil": [],
        "sun": {"garden_dir": "SV"}, "traffic": {"own": None}}
SECRET = "pris <= 9 mio; m2 >= 130\ngrund>=600; oversvømmelse <= lav; støj < 55; have = S,SV,V; jord = nej; energi <= D"


class KriterierTests(unittest.TestCase):
    def test_parse(self):
        rules, errors = k.parse(SECRET + "; hest = 3; bare tekst")
        self.assertEqual(len(rules), 8)
        self.assertEqual(len(errors), 2)
        self.assertIn(("pris", "<=", 9_000_000), rules)
        self.assertEqual(k.parse("pris<=8.500.000")[0], [("pris", "<=", 8_500_000)])

    def test_match(self):
        rules = k.parse(SECRET)[0]
        self.assertTrue(k.matches(rules, REC, INFO))
        self.assertFalse(k.matches(rules, REC, {**INFO, "sun": {"garden_dir": "N"}}))
        self.assertFalse(k.matches(rules, REC, {**INFO, "flood": {"level": "høj"}}))
        self.assertFalse(k.matches(rules, REC, {**INFO, "noise": {"lden_facade": 60}}))
        self.assertFalse(k.matches(rules, REC, {**INFO, "soil": [{"niveau": "V2"}]}))
        self.assertFalse(k.matches(rules, REC, None))  # facts not fetched yet -> no match

    def test_push_once_then_price_drop(self):
        lines, url, seen, bad = k.check(SECRET, [REC], {"a1": INFO}, [])
        self.assertEqual((len(lines), url, bad), (1, "u", 0))
        self.assertTrue(lines[0].startswith("Ny match"))
        self.assertEqual(k.check(SECRET, [REC], {"a1": INFO}, seen)[0], [])
        cut = {**REC, "price": 8_000_000, "price_history": REC["price_history"] + [["2026-12-08", 8_000_000]]}
        lines = k.check(SECRET, [cut], {"a1": INFO}, seen)[0]
        self.assertEqual(len(lines), 1)
        self.assertTrue(lines[0].startswith("Prisfald"))
        self.assertNotIn("c1", "".join(seen))  # hashes only


if __name__ == "__main__":
    unittest.main()
