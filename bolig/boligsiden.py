"""Access to boligsiden.dk's (unofficial) JSON API.

Only two endpoints are used, both answer plain requests:
  /search/cases       open listings
  /addresses/{id}     one address incl. its cases and registered sales
"""
import re
import time

from .http import FetchError, get_json

API = "https://api.boligsiden.dk"
SITE = "https://www.boligsiden.dk"
PAUSE = 1.0  # seconds between requests – be gentle

UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)


def search_cases(params):
    """All open cases for the given search params. Raises FetchError if the
    result looks incomplete, so callers never mistake a glitch for removals."""
    cases, page, total = [], 1, None
    while True:
        d = get_json(f"{API}/search/cases", {**params, "per_page": 100, "page": page})
        total = d.get("totalHits") or 0
        batch = d.get("cases") or []
        cases.extend(batch)
        if not batch or len(cases) >= total or page >= 50:
            break
        page += 1
        time.sleep(PAUSE)
    if len(cases) < total:
        raise FetchError(f"search incomplete: {len(cases)} of {total}")
    return cases


def get_address(address_id):
    time.sleep(PAUSE)
    return get_json(f"{API}/addresses/{address_id}")


def address_text(a):
    s = f"{a.get('roadName', '')} {a.get('houseNumber', '')}".strip()
    floor, door = a.get("floor"), a.get("door")
    if floor or door:
        f = "st." if floor == "st" else (f"{floor}." if floor else "")
        s += ", " + " ".join(x for x in (f, door or "") if x)
    return f"{s}, {a.get('zipCode', '')} {a.get('cityName', '')}".strip()


def address_url(a):
    # boligsiden's address pages: /adresse/<slug>, e.g. /adresse/hvidovrevej-213-2650-hvidovre
    return f"{SITE}/adresse/{a.get('slugAddress') or a.get('slug') or ''}"


def case_record(c, area, address=None):
    """Normalise a case (from search or from an address' cases[])."""
    a = c.get("address") or address or {}
    coords = c.get("coordinates") or a.get("coordinates") or {}
    road = (a.get("road") or {}).get("slug") or (a.get("roadName") or "").lower()
    return {
        "caseID": c["caseID"],
        "addressID": a.get("addressID"),
        "area": area,
        "type": c.get("addressType") or a.get("addressType"),
        "address": address_text(a),
        "road": road,
        "zip": a.get("zipCode"),
        "lat": coords.get("lat"),
        "lon": coords.get("lon"),
        "m2": c.get("housingArea") or a.get("livingArea"),
        "basement": c.get("basementArea") or max((b.get("basementArea") or 0 for b in a.get("buildings") or []), default=0) or None,
        "rooms": c.get("numberOfRooms"),
        "price": c.get("priceCash"),
        "daysOnMarket": c.get("daysOnMarket"),
        "url": address_url(a),
        "image": _image(c),
    }


def _image(c):
    try:
        srcs = c["defaultImage"]["imageSources"]
        best = min(srcs, key=lambda s: abs(s["size"]["width"] - 300))
        return best["url"]
    except (KeyError, TypeError, ValueError):
        return None


def registrations(address):
    """Ordinary free-market sales registered on an address."""
    out = []
    for r in address.get("registrations") or []:
        if r.get("type") != "normal" or not r.get("amount") or not r.get("date"):
            continue
        out.append(r)
    return out


def parse_slug(url):
    """'…/adresse/nyelandsvej-73-3-4-2000-frederiksberg-01470598__73__3___4'
    -> ('nyelandsvej-73-3-4-2000-frederiksberg', 'nyelandsvej', 2000)"""
    m = re.search(r"/adresse/([^/?#]+)", url)
    if not m:
        return None
    slug = re.sub(r"-\d{8}_[\w]*$", "", m.group(1))
    toks = slug.split("-")
    road = []
    for t in toks:
        if t[:1].isdigit():
            break
        road.append(t)
    zips = [int(t) for t in toks if re.fullmatch(r"\d{4}", t)]
    if not road or not zips:
        return None
    return slug, "-".join(road), zips[-1]


def resolve_watch(line):
    """Turn a boligsiden link (or a bare address id) into an addressID."""
    for u in UUID_RE.findall(line):
        try:
            a = get_address(u)
            if a.get("addressID"):
                return a["addressID"]
        except FetchError:
            pass
    parsed = parse_slug(line)
    case_ids = {u.lower() for u in UUID_RE.findall(line)}
    if parsed:
        slug, road, zipcode = parsed
        time.sleep(PAUSE)
        for c in search_cases({"zipCodes": zipcode, "roads": road}):
            a = c.get("address") or {}
            if a.get("slugAddress") == slug or c.get("slugAddress") == slug or c["caseID"].lower() in case_ids:
                return a.get("addressID")
    return None
