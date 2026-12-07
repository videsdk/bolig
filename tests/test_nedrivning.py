import unittest

from bolig import nedrivning as n


def villa(**kw):
    r = {"area": "hvidovre", "type": "villa", "lot": 700, "m2": 85, "price": 4_000_000, "energy": "f",
         "year_built": 1948, "year_renov": None, "roof": "Fibercement herunder asbest",
         "heating": "Centralvarme med én fyringsenhed", "building_name": "Fritliggende enfamilieshus (parcelhus)",
         "keywords": ["håndværkertilbud"], "daysOnMarket": 120, "price_history": [], "price_change_pct": None}
    r.update(kw)
    return r


class ScoreTests(unittest.TestCase):
    def test_gates(self):
        self.assertIsNone(n.score(villa(lot=499), None))
        self.assertIsNone(n.score(villa(type="terraced house"), None))
        self.assertIsNone(n.score(villa(building_name="Dobbelthus"), None))
        self.assertIsNone(n.score(villa(area="frederiksberg"), None))
        self.assertIsNotNone(n.score(villa(lot=500), None))

    def test_full_case(self):
        s = n.score(villa(), cut=6_000)  # 4.000.000 / 700 = 5.714 kr/grund-m² -> cheap third
        # 3 energy + 3 small + 2 right(210 >= 127.5) + 2 old + 2 asbestos + 2 cheap + 2 keyword + 1 boiler + 1 long
        self.assertEqual(s["score"], 18)
        self.assertEqual(s["byggeret"], 210)
        self.assertIn("asbesttag", s["reasons"])

    def test_modern_house_scores_low(self):
        s = n.score(villa(energy="a2020", m2=190, year_built=2015, roof="Tegl", heating="Varmepumpe",
                          keywords=[], daysOnMarket=10, lot=650, price=9_000_000), cut=6_000)
        self.assertEqual(s["score"], 0)

    def test_features_and_cut(self):
        c = {"lotArea": 800, "energyLabel": "E", "yearBuilt": 1950, "descriptionTitle": "Byggegrund",
             "descriptionBody": "Kan nedrives", "address": {"buildings": [
                 {"buildingName": "Udhus", "totalArea": 20},
                 {"buildingName": "Fritliggende enfamilieshus (parcelhus)", "housingArea": 90,
                  "roofingMaterial": "Tegl", "yearRenovated": 1995}]}}
        f = n.features(c)
        self.assertEqual((f["energy"], f["roof"], f["year_renov"]), ("e", "Tegl", 1995))
        self.assertEqual(f["keywords"], ["byggegrund", "nedriv"])
        recs = [{"type": "villa", "price": p, "lot": 1000} for p in (3e6, 6e6, 9e6, 12e6)]
        self.assertLess(n.lot_price_cut(recs), 6_500)


if __name__ == "__main__":
    unittest.main()
