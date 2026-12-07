"""Facts about a house from open Danish geodata (no keys needed).

  flood    havvand (Klimaatlas high-water layers) + skybrud (lavninger, Miljøportalen)
  noise    road noise Lden 1.5 m, Miljøstyrelsen strategic noise maps (polygons only >= 55 dB)
  soil     DKJord V1/V2 mapped contamination
  plan     adopted lokalplan delområde (plandata.dk): bebyggelsesprocent, etager, højde
  sun      garden direction and house shadow from OpenStreetMap buildings and roads
  traffic  Vejdirektoratet Mastra counts (ÅDT) on the house's road and the nearest big road

Each part is fetched separately; a part that fails is retried on a later run.
"""
import json
import math
import re
import time

from .http import FetchError, get, get_json

VERSION = 1
RECHECK_DAYS = 180
PAUSE = 0.3

KLIMA = "https://wfs2-miljoegis.mim.dk/klima/ows"
STOEJ = "https://wfs2-miljoegis.mim.dk/stoej/ows"
JORD = "https://jord.miljoeportal.dk/geo/wfs"
PLAN = "https://geoserver.plandata.dk/geoserver/wfs"
MASTRA = "https://vmgeoserver.vd.dk/geoserver/ows"
OSM = "https://api.openstreetmap.org/api/0.6/map.json"

HAVVAND = {
    "nu": "klima:hojvandshaendelse2010100aars",           # 100-year storm surge today
    "2050": "klima:hojvandshaendelse2050middel100aars",   # 100-year surge, 2050 middle scenario
    "2050_hoj": "klima:hojvandshaendelse2050megethojt100aars",  # 2050 very high scenario
}
NEAR = 10       # metres around the address point that count as "the house"
FACADE = 15     # metres for the loudest facade
BIG_ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary"}
ROADS = BIG_ROADS | {"residential", "living_street", "unclassified", "service"}
NOT_HOUSE = {"garage", "garages", "shed", "carport", "roof", "greenhouse", "hut"}
SUN_NOON = {"jun": 58, "mar": 34, "dec": 11}  # Copenhagen noon sun elevation, degrees
DIRS = ["N", "NØ", "Ø", "SØ", "S", "SV", "V", "NV"]


# ---------------------------------------------------------------- geometry

def utm32(lat, lon):
    """WGS84 -> ETRS89 / UTM zone 32N (EPSG:25832), metres. Krüger series, mm accuracy."""
    a, f = 6378137.0, 1 / 298.257222101
    k0, lon0, fe = 0.9996, math.radians(9), 500000.0
    n = f / (2 - f)
    A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64)
    al = [n / 2 - 2 * n * n / 3 + 5 * n ** 3 / 16, 13 * n * n / 48 - 3 * n ** 3 / 5, 61 * n ** 3 / 240]
    phi, lam = math.radians(lat), math.radians(lon) - lon0
    e = math.sqrt(f * (2 - f))
    t = math.sinh(math.atanh(math.sin(phi)) - e * math.atanh(e * math.sin(phi)))
    xi, eta = math.atan2(t, math.cos(lam)), math.atanh(math.sin(lam) / math.sqrt(1 + t * t))
    x = eta + sum(al[j] * math.cos(2 * (j + 1) * xi) * math.sinh(2 * (j + 1) * eta) for j in range(3))
    y = xi + sum(al[j] * math.sin(2 * (j + 1) * xi) * math.cosh(2 * (j + 1) * eta) for j in range(3))
    return fe + k0 * A * x, k0 * A * y


def local_xy(lat0, lon0):
    """Metres east/north of a reference point (good to a few cm over 200 m)."""
    kx = 111320 * math.cos(math.radians(lat0))
    return lambda lat, lon: ((lon - lon0) * kx, (lat - lat0) * 110574)


def poly_area(pts):
    return abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]))) / 2


def centroid(pts):
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)


def inside(pt, poly):
    x, y = pt
    hit = False
    for (x0, y0), (x1, y1) in zip(poly, poly[1:] + poly[:1]):
        if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
            hit = not hit
    return hit


def seg_nearest(p, a, b):
    (px, py), (ax, ay), (bx, by) = p, a, b
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
    q = (ax + t * dx, ay + t * dy)
    return math.hypot(px - q[0], py - q[1]), q


def poly_dist(p, poly):
    if inside(p, poly):
        return 0.0
    return min(seg_nearest(p, a, b)[0] for a, b in zip(poly, poly[1:] + poly[:1]))


def bearing(frm, to):
    return (math.degrees(math.atan2(to[0] - frm[0], to[1] - frm[1])) + 360) % 360


def compass(deg):
    return DIRS[int((deg + 22.5) // 45) % 8]


def slug(s):
    s = (s or "").lower().replace("æ", "ae").replace("ø", "oe").replace("å", "aa").replace("é", "e")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


# ---------------------------------------------------------------- WFS helpers

def _wfs(url, layer, cql, props=None, hits=False):
    q = {"service": "WFS", "version": "1.1.0", "request": "GetFeature", "typeName": layer, "CQL_FILTER": cql}
    if hits:
        q["resultType"] = "hits"
        body = get(url, q).decode("utf-8", "replace")
        m = re.search(r'numberOfFeatures="(\d+)"', body)
        if not m:
            raise FetchError(f"{layer}: no hit count")
        return int(m.group(1))
    q["outputFormat"] = "application/json"
    if props:
        q["propertyName"] = props
    return [f["properties"] for f in get_json(url, q).get("features") or []]


def _pt(e, n):
    return f"SRID=25832;POINT({e:.1f} {n:.1f})"


def flood(e, n):
    out = {}
    for k, layer in HAVVAND.items():
        out["havvand_" + k] = _wfs(KLIMA, layer, f"DWITHIN(wkb_geometry,{_pt(e, n)},{NEAR},meters)", hits=True) > 0
        time.sleep(PAUSE)
    low = _wfs(KLIMA, "klima:lavningermedattributter", f"DWITHIN(wkb_geometry,{_pt(e, n)},{NEAR},meters)",
               props="maxdybde_m,lav_vol_m3")
    out["lavning_m"] = round(max((p.get("maxdybde_m") or 0 for p in low), default=0), 2)
    out["level"] = flood_level(out)
    return out


def flood_level(f):
    d = f.get("lavning_m") or 0
    if f.get("havvand_nu") or d >= 0.3:
        return "høj"
    if f.get("havvand_2050") or d >= 0.1:
        return "mellem"
    if f.get("havvand_2050_hoj") or d > 0:
        return "lav"
    return "ingen"


def noise(e, n):
    def loudest(dist):
        rows = _wfs(STOEJ, "stoej:b1_dk_aggroad_lden1_5_test",
                    f"DWITHIN(wkb_geometry,{_pt(e, n)},{dist},meters)", props="db_low,db_high")
        return max((r["db_low"] for r in rows if r.get("db_low") is not None), default=None)
    point = loudest(1)
    time.sleep(PAUSE)
    return {"lden": point, "lden_facade": loudest(FACADE)}


def soil(e, n):
    out = []
    bbox = f"{e - 1:.1f},{n - 1:.1f},{e + 1:.1f},{n + 1:.1f},urn:ogc:def:crs:EPSG::25832"
    for lvl in ("V1", "V2"):
        d = get_json(JORD, {"service": "WFS", "version": "2.0.0", "request": "GetFeature",
                            "typeNames": f"DKJord:View_{lvl}Flader", "outputFormat": "application/json", "bbox": bbox})
        for f in d.get("features") or []:
            p = f.get("properties") or {}
            out.append({"niveau": lvl, "nr": p.get("Lokalitetsnr"), "navn": p.get("Lokalitetsnavn"),
                        "status": p.get("Lokalitetetsforureningsstatus")})
        time.sleep(PAUSE)
    return out


def plan(e, n):
    rows = _wfs(PLAN, "pdk:theme_pdk_lokalplandelomraade_vedtaget", f"INTERSECTS(geometri,{_pt(e, n)})",
                props="lp_plannr,lp_plannavn,delnr,bebygpct,maxetager,maxbygnhjd,sforhold,doklink,datovedt,anvendelsegenerel")
    if not rows:
        return None
    p = max(rows, key=lambda r: r.get("datovedt") or 0)
    return {
        "nr": p.get("lp_plannr"), "navn": p.get("lp_plannavn"), "delomraade": p.get("delnr"),
        "bebygpct": p.get("bebygpct"), "maxetager": p.get("maxetager"), "maxhoejde": p.get("maxbygnhjd"),
        "anvendelse": p.get("anvendelsegenerel"), "link": p.get("doklink"),
        "vedtaget": str(p.get("datovedt") or "")[:4] or None,
        "note": (p.get("sforhold") or "")[:400] or None,
    }


# ---------------------------------------------------------------- traffic (Mastra, once per run)

_mastra = None


def mastra():
    """Latest count per counting point in Hvidovre: [{road, slug, aadt, year, lat, lon, limit}]."""
    global _mastra
    if _mastra is None:
        raw = get(MASTRA, {"service": "WFS", "version": "1.1.0", "request": "GetFeature",
                           "typeName": "VD:MASTRA_NOEGLETAL_GEO", "outputFormat": "application/json",
                           "CQL_FILTER": "KOMMUNE=167 AND AAR>=2015"})
        latest = {}
        for f in json.loads(raw.decode("latin-1")).get("features") or []:
            p, g = f["properties"], f.get("geometry") or {}
            if not p.get("AADT") or g.get("type") != "Point":
                continue
            k = p.get("SNIT_ID")
            if k not in latest or p["AAR"] > latest[k]["year"]:
                latest[k] = {"road": p.get("VEJNAVN"), "slug": slug(p.get("VEJNAVN")), "aadt": p["AADT"],
                             "year": p["AAR"], "lon": g["coordinates"][0], "lat": g["coordinates"][1],
                             "limit": p.get("HAST_GRAENSE")}
        _mastra = list(latest.values())
    return _mastra


def road_aadt(road_slug):
    rows = [m for m in mastra() if m["slug"] == road_slug]
    if not rows:
        return None
    top = max(rows, key=lambda m: m["aadt"])
    return {"aadt": top["aadt"], "year": top["year"]}


# ---------------------------------------------------------------- sun and roads (OpenStreetMap)

def osm_near(lat, lon, half=110):
    dlat, dlon = half / 110574, half / (111320 * math.cos(math.radians(lat)))
    d = get_json(OSM, {"bbox": f"{lon - dlon:.6f},{lat - dlat:.6f},{lon + dlon:.6f},{lat + dlat:.6f}"},
                 headers={"Accept": "application/json"})
    nodes = {e["id"]: (e["lat"], e["lon"]) for e in d.get("elements", []) if e["type"] == "node"}
    ways = [e for e in d.get("elements", []) if e["type"] == "way"]
    return nodes, ways


def sun_and_roads(lat, lon, m2, road_slug, nodes, ways):
    xy = local_xy(lat, lon)
    me = (0.0, 0.0)
    houses, roads = [], []
    for w in ways:
        tags = w.get("tags") or {}
        pts = [xy(*nodes[i]) for i in w.get("nodes", []) if i in nodes]
        if len(pts) < 2:
            continue
        if "building" in tags and tags["building"] not in NOT_HOUSE and len(pts) >= 4:
            houses.append(pts[:-1] if pts[0] == pts[-1] else pts)
        elif tags.get("highway") in ROADS:
            roads.append({"kind": tags["highway"], "name": tags.get("name"), "pts": pts})

    out = {}
    cands = [h for h in houses if poly_area(h) >= 35]
    house = next((h for h in cands if inside(me, h)), None)
    if house is None and cands:
        d, h = min((poly_dist(me, h), h) for h in cands)
        house = h if d <= 25 else None
    if house:
        c = centroid(house)
        foot = poly_area(house)
        floors = (m2 or 0) / foot if m2 else None
        height = 5.0 if floors is None or floors < 1.25 else 7.0 if floors < 1.7 else 8.5
        out.update(footprint=round(foot), floors=round(floors, 1) if floors else None, height=height,
                   shadow={k: round(height / math.tan(math.radians(v)), 1) for k, v in SUN_NOON.items()})
    else:
        c = me

    def nearest(cands_):
        best = None
        for r in cands_:
            for a, b in zip(r["pts"], r["pts"][1:]):
                d, q = seg_nearest(c, a, b)
                if best is None or d < best[0]:
                    best = (d, q, r)
        return best

    named = [r for r in roads if r["name"] and slug(r["name"]) == road_slug and r["kind"] != "service"]
    front = nearest(named) or nearest([r for r in roads if r["kind"] != "service"])
    if front and house and front[0] > 0.5:
        deg = bearing(front[1], c)  # road -> house = the side the garden is on
        out.update(garden_deg=round(deg), garden_dir=compass(deg), road_dist=round(front[0]))
    big = nearest([r for r in roads if r["kind"] in BIG_ROADS and r["name"] and slug(r["name"]) != road_slug])
    if big:
        out["big_road"] = {"name": big[2]["name"], "kind": big[2]["kind"], "dist": round(big[0])}
    return out


# ---------------------------------------------------------------- public

PARTS = ("flood", "noise", "soil", "plan", "sun")


def collect(rec, old=None, log=print):
    """Return facts for one house. Parts already present in `old` are kept."""
    old = old or {}
    info = {k: v for k, v in old.items() if k in PARTS or k in ("traffic",)}
    lat, lon = rec.get("lat"), rec.get("lon")
    if lat is None or lon is None:
        return None
    e, n = utm32(lat, lon)
    failed = []
    road = slug(rec.get("road") or "")
    for part in PARTS:
        if part in info and part not in (old.get("failed") or []):
            continue
        try:
            if part == "flood":
                info["flood"] = flood(e, n)
            elif part == "noise":
                info["noise"] = noise(e, n)
            elif part == "soil":
                info["soil"] = soil(e, n)
            elif part == "plan":
                info["plan"] = plan(e, n)
            elif part == "sun":
                nodes, ways = osm_near(lat, lon)
                info["sun"] = sun_and_roads(lat, lon, rec.get("m2"), road, nodes, ways)
        except Exception as ex:  # noqa: BLE001 – one source failing must not stop the run
            log(f"FEJL husinfo {part} {rec.get('address')}: {ex}")
            failed.append(part)
        time.sleep(PAUSE)
    try:
        big = (info.get("sun") or {}).get("big_road")
        info["traffic"] = {"own": road_aadt(road),
                           "big": road_aadt(slug(big["name"])) if big else None}
    except Exception as ex:  # noqa: BLE001
        log(f"FEJL trafiktal: {ex}")
    info["failed"] = failed
    info["v"] = VERSION
    return info


def due(info, today, days_between):
    if not info or info.get("v") != VERSION or info.get("failed"):
        return True
    return days_between(info.get("checked") or "2000-01-01", today) >= RECHECK_DAYS
