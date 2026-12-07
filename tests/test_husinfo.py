import unittest

from bolig import husinfo as h


class HusinfoTests(unittest.TestCase):
    def test_utm32(self):
        e, n = h.utm32(55.64329, 12.493861)
        self.assertAlmostEqual(e, 719857.8, delta=1)
        self.assertAlmostEqual(n, 6171916.6, delta=1)

    def test_flood_level(self):
        self.assertEqual(h.flood_level({"havvand_nu": True}), "høj")
        self.assertEqual(h.flood_level({"lavning_m": 0.15}), "mellem")
        self.assertEqual(h.flood_level({"havvand_2050_hoj": True}), "lav")
        self.assertEqual(h.flood_level({}), "ingen")

    def test_garden_direction(self):
        # house 10x10 m centred 20 m north of an east-west road -> garden faces north
        lat0, lon0 = 55.64, 12.49
        kx = 111320 * 0.5640  # cos(55.64°)
        to_ll = lambda x, y: (lat0 + y / 110574, lon0 + x / kx)  # noqa: E731
        sq = [(-5, 15), (5, 15), (5, 25), (-5, 25), (-5, 15)]
        nodes = {i + 1: to_ll(*p) for i, p in enumerate(sq)}
        nodes[10], nodes[11] = to_ll(-50, 0), to_ll(50, 0)
        ways = [{"type": "way", "nodes": [1, 2, 3, 4, 5], "tags": {"building": "house"}},
                {"type": "way", "nodes": [10, 11], "tags": {"highway": "residential", "name": "Testvej"}}]
        lat, lon = to_ll(0, 20)
        s = h.sun_and_roads(lat, lon, 150, "testvej", nodes, ways)
        self.assertEqual(s["garden_dir"], "N")
        self.assertEqual(s["footprint"], 100)
        self.assertEqual(s["height"], 7.0)  # 150 m² on 100 m² footprint -> 1½ plan
        self.assertAlmostEqual(s["shadow"]["jun"], 4.4, delta=0.1)

    def test_slug(self):
        self.assertEqual(h.slug("Ærtebjergvej"), "aertebjergvej")
        self.assertEqual(h.slug("Avedøre Havnevej"), "avedoere-havnevej")


if __name__ == "__main__":
    unittest.main()
