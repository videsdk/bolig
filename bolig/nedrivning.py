"""Score villas for sale as potential demolition/new-build cases.

Gates: villa (BBR not 'Dobbelthus') and lot >= MIN_LOT m².
Points (agreed 2026-12-07):
  energy label E/F/G 3 (D 1) · living area < 100 m² 3 (100–130: 1)
  building right >= 1.5 × current house 2 · built < 1960 and not renovated >= 1990 2
  asbestos fibre-cement or felt roof 2 · price per lot m² in lowest third 2
  listing keywords 2 · boiler/electric heating 1 · lot > 700 m² 1
  > 90 days on market or price cut 1
"""
import re
import statistics

MIN_LOT = 500
BUILD_PCT = 0.30  # BR18 default bebyggelsesprocent for detached houses, used when no lokalplan says otherwise

KEYWORDS = [
    "byggegrund", "nedriv", "projekt", "håndværkertilbud", "renoveringskrævende", "drømmehus",
    "istandsættelse", "kærlig hånd", "nybyg", "opføre", "byggeret", "renoveringsbehov",
]
OWN_BOILER = ("Centralvarme med én fyringsenhed", "Centralvarme med to fyringsenheder", "Elvarme",
              "Gasradiator", "Ovne til fast og flydende brændsel")


def main_building(buildings):
    """The dwelling: the building with the largest housing area."""
    homes = [b for b in buildings or [] if b.get("housingArea")]
    return max(homes, key=lambda b: b["housingArea"]) if homes else ((buildings or [None])[0] or {})


def features(c):
    """Extract the fields scoring needs from a boligsiden case."""
    a = c.get("address") or {}
    b = main_building(a.get("buildings"))
    text = f"{c.get('descriptionTitle') or ''} {c.get('descriptionBody') or ''}".lower()
    return {
        "lot": c.get("lotArea"),
        "energy": (c.get("energyLabel") or a.get("energyLabel") or "").lower() or None,
        "year_built": c.get("yearBuilt") or b.get("yearBuilt"),
        "year_renov": b.get("yearRenovated"),
        "roof": b.get("roofingMaterial"),
        "heating": b.get("heatingInstallation"),
        "building_name": b.get("buildingName"),
        "keywords": sorted({k for k in KEYWORDS if k in text}),
        "price_change_pct": c.get("priceChangePercentage"),
    }


def eligible(rec):
    return (rec.get("area") == "hvidovre" and rec.get("type") == "villa"
            and (rec.get("lot") or 0) >= MIN_LOT and rec.get("building_name") != "Dobbelthus")


def lot_price_cut(recs):
    """Upper bound of the cheapest third of price per lot m² among villas for sale."""
    vals = sorted(r["price"] / r["lot"] for r in recs
                  if r.get("type") == "villa" and r.get("price") and r.get("lot"))
    if len(vals) < 3:
        return None
    return statistics.quantiles(vals, n=3)[0]


def score(rec, cut):
    if not eligible(rec):
        return None
    pts, why = 0, []

    def add(p, txt):
        nonlocal pts
        pts += p
        why.append(txt)

    m2, lot, price = rec.get("m2"), rec["lot"], rec.get("price")
    e = rec.get("energy")
    if e in ("e", "f", "g"):
        add(3, f"Energimærke {e.upper()}")
    elif e == "d":
        add(1, "Energimærke D")
    if m2 and m2 < 100:
        add(3, f"{m2} m² hus")
    elif m2 and m2 <= 130:
        add(1, f"{m2} m² hus")
    plan_pct = rec.get("bebygpct")
    right = round(lot * (plan_pct / 100 if plan_pct else BUILD_PCT))
    if m2 and right >= 1.5 * m2:
        add(2, f"byggeret {right} m² (+{right - m2} m²)")
    yb, yr = rec.get("year_built"), rec.get("year_renov")
    if yb and yb < 1960 and not (yr and yr >= 1990):
        add(2, f"bygget {yb}" + (f", renoveret {yr}" if yr else ", ikke renoveret"))
    roof = rec.get("roof") or ""
    if "asbest" in roof.lower() and "uden" not in roof.lower():
        add(2, "asbesttag")
    elif roof.lower().startswith("tagpap"):
        add(2, "tagpap")
    if cut and price and price / lot <= cut:
        add(2, f"{round(price / lot):,} kr/grund-m²".replace(",", "."))
    if rec.get("keywords"):
        add(2, "annonce: " + ", ".join(rec["keywords"]))
    if rec.get("heating") in OWN_BOILER:
        add(1, rec["heating"].replace("Centralvarme med én fyringsenhed", "eget fyr").lower())
    if lot > 700:
        add(1, f"grund {lot} m²")
    hist = rec.get("price_history") or []
    cut_price = len(hist) > 1 and hist[-1][1] < hist[0][1]
    if (rec.get("daysOnMarket") or 0) > 90 or cut_price or (rec.get("price_change_pct") or 0) < 0:
        add(1, "lang liggetid/prisfald")
    return {"score": pts, "reasons": why, "byggeret": right,
            "byggeret_kilde": f"lokalplan {plan_pct}%" if plan_pct else "30% af grunden",
            "kr_grund_m2": round(price / lot) if price else None}
