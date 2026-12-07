"""Private search criteria (from the SOEGEKRITERIER secret) and push on new matches.

One rule per line or separated by ';', e.g.

    pris <= 9 mio; m2 >= 130; grund >= 600
    oversvoemmelse <= lav; stoej < 60; have = S,SV,V; jord = nej; energi <= D

Keys: pris, m2, grund, kaelder, vaerelser, byggeaar, energi (A–G), oversvoemmelse
(ingen/lav/mellem/hoej), stoej (dB Lden at the loudest facade, under 55 counts as 50),
have (garden directions), jord (nej = no mapped contamination), trafik (cars/day on the
house's own road, uncounted roads count as 0), postnr.

Nothing about the criteria or which homes match is written to the public data: the run only
keeps salted hashes so it knows what it has already pushed.
"""
import hashlib
import re

FLOOD = ["ingen", "lav", "mellem", "høj"]
ENERGY = ["a2020", "a2015", "a2010", "a", "b", "c", "d", "e", "f", "g"]
OPS = {"<=": lambda a, b: a <= b, ">=": lambda a, b: a >= b, "<": lambda a, b: a < b,
       ">": lambda a, b: a > b, "=": lambda a, b: a == b}
ALIASES = {"boligareal": "m2", "kvm": "m2", "areal": "m2", "rum": "vaerelser", "værelser": "vaerelser",
           "kælder": "kaelder", "byggeår": "byggeaar", "oversvømmelse": "oversvoemmelse",
           "stoej": "stoej", "støj": "stoej", "energimaerke": "energi", "energimærke": "energi",
           "haveretning": "have", "forurening": "jord"}
KEYS = {"pris", "m2", "grund", "kaelder", "vaerelser", "byggeaar", "energi", "oversvoemmelse",
        "stoej", "have", "jord", "trafik", "postnr"}


def _num(v):
    t = v.lower().replace(" ", "").replace("kr", "").replace("m²", "").replace("kvm", "")
    mult = 1
    if re.search(r"(mio|mill?)\.?$", t):
        t, mult = re.sub(r"(mio|mill?)\.?$", "", t), 1_000_000
    if re.fullmatch(r"\d{1,3}(\.\d{3})+", t):
        t = t.replace(".", "")
    return float(t.replace(",", ".")) * mult


def _flood(v):
    v = v.lower().replace("hoej", "høj").replace("hoj", "høj")
    return FLOOD.index(v)


def _energy(v):
    return ENERGY.index(v.lower())


def parse(text):
    """-> (rules, errors). A rule is (key, op, value)."""
    rules, errors = [], []
    for part in re.split(r"[;\n]", text or ""):
        part = part.strip()
        if not part or part.startswith("#"):
            continue
        m = re.match(r"([a-zæøå0-9]+)\s*(<=|>=|<|>|=)\s*(.+)$", part, re.I)
        if not m:
            errors.append(f"forstår ikke: {part}")
            continue
        key, op, val = m.group(1).lower(), m.group(2), m.group(3).strip()
        key = ALIASES.get(key, key)
        try:
            if key not in KEYS:
                raise ValueError("ukendt nøgle")
            if key == "have":
                val = {d.strip().upper().replace("OE", "Ø") for d in val.split(",") if d.strip()}
            elif key == "jord":
                val = val.lower() in ("nej", "ingen", "0", "false")
            elif key == "oversvoemmelse":
                val = _flood(val)
            elif key == "energi":
                val = _energy(val)
            else:
                val = _num(val)
            rules.append((key, op, val))
        except ValueError as e:
            errors.append(f"{part}: {e}")
    return rules, errors


def value(key, rec, info):
    info = info or {}
    if key == "pris":
        return rec.get("price")
    if key == "m2":
        return rec.get("m2")
    if key == "grund":
        return rec.get("lot")
    if key == "kaelder":
        return rec.get("basement") or 0
    if key == "vaerelser":
        return rec.get("rooms")
    if key == "byggeaar":
        return rec.get("year_built")
    if key == "postnr":
        return rec.get("zip")
    if key == "energi":
        e = (rec.get("energy") or "").lower()
        return ENERGY.index(e) if e in ENERGY else None
    if key == "oversvoemmelse":
        lvl = (info.get("flood") or {}).get("level")
        return FLOOD.index(lvl) if lvl in FLOOD else None
    if key == "stoej":
        if "noise" not in info:
            return None
        return info["noise"].get("lden_facade") or 50
    if key == "have":
        return (info.get("sun") or {}).get("garden_dir")
    if key == "jord":
        return None if "soil" not in info else not info["soil"]
    if key == "trafik":
        t = info.get("traffic")
        return None if t is None else ((t.get("own") or {}).get("aadt") or 0)
    return None


def matches(rules, rec, info):
    for key, op, want in rules:
        v = value(key, rec, info)
        if v is None:
            return False
        if key == "have":
            if (v in want) != (op == "="):
                return False
        elif key == "jord":
            if want and not v:
                return False
        elif not OPS[op](v, want):
            return False
    return True


def _h(secret, *parts):
    return hashlib.sha256("|".join([secret, *map(str, parts)]).encode()).hexdigest()[:16]


def check(secret, candidates, husinfo, seen):
    """candidates: active villa records.
    Returns (push lines, first url, new seen list, number of rules not understood).
    Never log the lines or the rules: Actions logs of a public repo are public."""
    rules, errors = parse(secret)
    if not rules:
        return [], None, seen, len(errors)
    seen_set = set(seen or [])
    lines, url, keep = [], None, []
    for rec in sorted(candidates, key=lambda r: r.get("first_seen") or "", reverse=True):
        info = husinfo.get(rec.get("addressID"))
        if not matches(rules, rec, info):
            continue
        hid, hprice = _h(secret, rec["caseID"]), _h(secret, rec["caseID"], rec.get("price"))
        keep += [hid, hprice]
        hist = rec.get("price_history") or []
        if hid not in seen_set:
            lines.append(f"Ny match: {rec['address']}, {_kr(rec.get('price'))}, {rec.get('m2')} m², grund {rec.get('lot')} m²")
        elif hprice not in seen_set and len(hist) > 1 and hist[-1][1] < hist[-2][1]:
            lines.append(f"Prisfald på match: {rec['address']} {_kr(hist[-2][1])} → {_kr(hist[-1][1])}")
        else:
            continue
        url = url or rec.get("url")
    return lines, url, sorted(set(keep)), len(errors)


def _kr(v):
    return f"{v:,.0f} kr".replace(",", ".") if v else "?"
