"""Daily run: fetch listings, detect changes and sales, write data/*.json, notify.

Usage: python -m bolig.run [--force] [--no-notify] [--data DIR]
"""
import argparse
import json
import os
import sys
import traceback
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from . import boligsiden as bs
from . import finansdanmark, husinfo, kriterier, nedrivning, news, notify
from .http import FetchError

TZ = ZoneInfo("Europe/Copenhagen")
ROOT = Path(__file__).resolve().parent.parent
PAGE_URL = os.environ.get("PAGE_URL", "https://videsdk.github.io/bolig/")

SCOPES = {
    "frederiksberg": {
        "params": {"municipalities": "frederiksberg", "addressTypes": "condo"},
        # 2000 Frederiksberg + 1800–1999 Frederiksberg C
        "zip_ok": lambda z: z == 2000 or (z is not None and 1800 <= z <= 1999),
        "types": {"condo"},
    },
    "hvidovre": {
        "params": {"municipalities": "hvidovre", "addressTypes": "villa,terraced house"},
        "zip_ok": lambda z: True,
        "types": {"villa", "terraced house"},
    },
}
WATCH_AREA = "fulgt"
FEATURE_KEYS = ("lot", "energy", "year_built", "year_renov", "roof", "heating", "building_name",
                "keywords", "price_change_pct")
WITHDRAWN_AFTER_DAYS = 120
SALE_CHECK_EVERY_DAYS = 7
EVENT_KEEP_DAYS = 120
HUSINFO_PER_RUN = 40  # ~9 s each; new listings go first


# ---------------------------------------------------------------- utilities

def kr(x):
    return f"{round(x):,}".replace(",", ".") + " kr"


def pct(new, old):
    return (new - old) / old * 100 if old else 0.0


def load(path, default):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return default


def save(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1, sort_keys=True))
    tmp.replace(path)


def days_between(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


# ---------------------------------------------------------------- state

class State:
    def __init__(self, data_dir):
        self.dir = data_dir
        self.cases = load(data_dir / "cases.json", {})
        self.sales = load(data_dir / "sales.json", {})
        self.events = load(data_dir / "events.json", [])
        self.meta = load(data_dir / "meta.json", {})
        self.watch = load(data_dir / "watch.json", {})
        self.news = load(data_dir / "news.json", {"items": []})
        self.fd = load(data_dir / "fd.json", {})
        self.udbud = load(data_dir / "udbud.json", {})
        self.husinfo = load(data_dir / "husinfo.json", {})

    def write(self):
        for name in ("cases", "sales", "events", "meta", "watch", "news", "fd", "udbud", "husinfo"):
            save(self.dir / f"{name}.json", getattr(self, name))


# ---------------------------------------------------------------- core logic

def tags_for(rec, watched):
    tags = []
    if rec["area"] == "frederiksberg" and rec.get("road") == "nyelandsvej":
        tags.append("nyelandsvej")
    if rec.get("addressID") in watched:
        tags.append("fulgt")
    return tags


def make_event(ctx, kind, rec, text, **extra):
    ev = {
        "run": ctx["run"], "date": ctx["today"], "kind": kind, "text": text,
        "caseID": rec.get("caseID"), "addressID": rec.get("addressID"),
        "address": rec.get("address"), "url": rec.get("url"), "tags": rec.get("tags", []),
    }
    ev.update(extra)
    return ev


def diff_scope(cases, current, area, ctx, watched, silent=False):
    """Compare open cases of one area with what the API returns now.
    Mutates `cases`, returns a list of events (only for followed/Nyelandsvej homes)."""
    today = ctx["today"]
    events = []

    def emit(kind, rec, text, **kw):
        if rec.get("tags") and not silent:
            events.append(make_event(ctx, kind, rec, text, **kw))

    gone_by_address = {}
    for c in cases.values():
        if c["status"] in ("fjernet", "trukket") and c.get("addressID"):
            gone_by_address.setdefault(c["addressID"], []).append(c)

    for cid, new in current.items():
        old = cases.get(cid)
        if old is None:
            rec = dict(new)
            rec.update(
                status="aktiv", first_seen=today, last_seen=today,
                listed_since=(date.fromisoformat(today) - timedelta(days=new.get("daysOnMarket") or 0)).isoformat(),
                price_history=[[today, new["price"]]] if new.get("price") else [],
            )
            rec["tags"] = tags_for(rec, watched)
            cases[cid] = rec
            previous = [p for p in gone_by_address.get(rec.get("addressID"), []) if p["caseID"] != cid]
            if previous:
                for p in previous:
                    p["status"] = "genudbudt"
                    p["relisted_as"] = cid
                emit("genudbudt", rec, f"Genudbudt: {rec['address']} til {kr(rec['price'])}", price=rec["price"])
            else:
                prefix = "Følger nu" if area == WATCH_AREA else "Ny bolig"
                emit("ny", rec, f"{prefix}: {rec['address']}, {kr(rec['price'])}"
                     + (f", {rec['m2']} m²" if rec.get("m2") else ""), price=rec["price"])
            continue

        # existing case: refresh descriptive fields
        for k in ("lat", "lon", "m2", "basement", "rooms", "image", "url", "daysOnMarket") + FEATURE_KEYS:
            if new.get(k) is not None:
                old[k] = new[k]
        old["last_seen"] = today
        old["tags"] = tags_for(old, watched)
        if old["status"] != "aktiv":
            old["status"] = "aktiv"
            old.pop("removed_at", None)
            emit("genudbudt", old, f"Genudbudt: {old['address']} til {kr(new['price'])}", price=new["price"])
        last_price = old["price_history"][-1][1] if old["price_history"] else None
        if new.get("price") and last_price and new["price"] != last_price:
            first_price = old["price_history"][0][1]
            old["price_history"].append([today, new["price"]])
            d = new["price"] - last_price
            word = "Prisfald" if d < 0 else "Prisstigning"
            emit("pris", old,
                 f"{word}: {old['address']} {kr(last_price)} → {kr(new['price'])} "
                 f"({pct(new['price'], last_price):+.1f}%, {pct(new['price'], first_price):+.1f}% siden start)",
                 old_price=last_price, price=new["price"], first_price=first_price)
        elif new.get("price") and not last_price:
            old["price_history"].append([today, new["price"]])
        old["price"] = new.get("price") or old.get("price")

    for cid, rec in cases.items():
        if rec["area"] == area and rec["status"] == "aktiv" and cid not in current:
            rec["status"] = "fjernet"
            rec["removed_at"] = today
            days = rec.get("daysOnMarket")
            emit("fjernet", rec, f"Fjernet fra markedet: {rec['address']}, sidste pris {kr(rec['price'])}"
                 + (f", {days} dage til salg" if days else ""), price=rec["price"])
    return events


def sale_from_registration(r, addr, rec):
    m2 = r.get("livingArea") or addr.get("livingArea") or rec.get("m2") or r.get("area")
    coords = addr.get("coordinates") or {}
    return {
        "id": str(r.get("registrationID") or f"{addr.get('addressID')}:{r['date']}"),
        "area": rec["area"], "type": rec.get("type") or addr.get("addressType"),
        "date": r["date"], "amount": r["amount"], "m2": m2,
        "lat": coords.get("lat", rec.get("lat")), "lon": coords.get("lon", rec.get("lon")),
        "address": rec.get("address") or bs.address_text(addr),
        "zip": addr.get("zipCode") or rec.get("zip"),
        "addressID": addr.get("addressID") or rec.get("addressID"),
    }


def plausible(sale):
    m2 = sale.get("m2") or 0
    return m2 >= 15 and 5_000 <= sale["amount"] / m2 <= 400_000


def record_sale(sales, reg, addr, rec, today):
    """Store the sale of a listing we followed on the market. Only these sales
    feed the charts and maps, so monthly counts reflect the whole market
    (from the day tracking started) instead of a skewed sample of old sales."""
    if rec["area"] not in SCOPES:
        return None
    s = sale_from_registration(reg, addr, rec)
    if s["id"] in sales or not plausible(s):
        return None
    s.update(first_seen=today, caseID=rec.get("caseID"), url=rec.get("url"), lot=rec.get("lot"), basement=rec.get("basement"),
             last_ask=rec["price_history"][-1][1] if rec.get("price_history") else None,
             first_ask=rec["price_history"][0][1] if rec.get("price_history") else None)
    sales[s["id"]] = s
    return s


def apply_sale_check(rec, addr, ctx):
    """For a removed case: did a sale get registered? Returns event or None."""
    today = ctx["today"]
    rec["last_sale_check"] = today
    since = rec.get("listed_since") or rec.get("first_seen")
    regs = [r for r in bs.registrations(addr) if r["date"] >= since]
    if regs:
        r = max(regs, key=lambda r: r["date"])
        first = rec["price_history"][0][1] if rec.get("price_history") else None
        last = rec["price_history"][-1][1] if rec.get("price_history") else None
        rec["status"] = "solgt"
        rec["sale"] = {"date": r["date"], "amount": r["amount"], "registration": r}
        txt = f"Solgt: {rec['address']} for {kr(r['amount'])} den {r['date']}"
        if last:
            txt += f" ({pct(r['amount'], last):+.1f}% ift. sidste udbudspris"
            txt += f", {pct(r['amount'], first):+.1f}% ift. første)" if first and first != last else ")"
        return make_event(ctx, "solgt", rec, txt, price=r["amount"], last_price=last, first_price=first)
    if rec.get("removed_at") and days_between(rec["removed_at"], today) > WITHDRAWN_AFTER_DAYS:
        rec["status"] = "trukket"
        return make_event(ctx, "trukket", rec, f"Trukket tilbage (intet salg registreret efter {WITHDRAWN_AFTER_DAYS} dage): {rec['address']}")
    return None


# ---------------------------------------------------------------- run

def run(state, ctx, log):
    events = []
    cases = state.cases
    watched_lines = read_watchlist()
    resolve_watchlist(state, watched_lines, ctx, log)
    watched = {state.watch[l]["addressID"] for l in watched_lines if state.watch.get(l, {}).get("addressID")}
    init = state.meta.setdefault("initialized", {})
    sold_count = {}

    # 1. the two market scopes
    for area, cfg in SCOPES.items():
        try:
            raw = bs.search_cases(cfg["params"])
        except FetchError as e:
            log(f"FEJL {area}: {e}")
            ctx["errors"].append(f"Kunne ikke hente boliger til salg i {area.capitalize()}")
            continue
        current = {}
        for c in raw:
            a = c.get("address") or {}
            if not cfg["zip_ok"](a.get("zipCode")) or c.get("addressType") not in cfg["types"]:
                continue
            rec = bs.case_record(c, area)
            rec.update(nedrivning.features(c))
            current[rec["caseID"]] = rec
        events += diff_scope(cases, current, area, ctx, watched, silent=not init.get(area))
        init[area] = True
        state.meta.setdefault("tracking_since", {}).setdefault(area, ctx["today"])
        snapshot_udbud(state, area, current, ctx["today"])
        log(f"{area}: {len(current)} aktive")

    # 2. followed homes outside the two scopes (or no longer listed)
    covered = {c["addressID"] for c in cases.values() if c["area"] in SCOPES and c["status"] == "aktiv"}
    fetched = {}
    for aid in sorted(watched - covered):
        try:
            fetched[aid] = bs.get_address(aid)
        except FetchError as e:
            log(f"FEJL adresse {aid}: {e}")
    current = {}
    for addr in fetched.values():
        for c in addr.get("cases") or []:
            if c.get("status") != "open":
                continue
            known = cases.get(c["caseID"])
            if known is None or known["area"] == WATCH_AREA:
                current[c["caseID"]] = bs.case_record(c, WATCH_AREA, address=addr)
    # only judge watched cases whose address was actually fetched this run
    sub = {k: v for k, v in cases.items() if v["area"] == WATCH_AREA and v.get("addressID") in fetched}
    events += diff_scope(sub, current, WATCH_AREA, ctx, watched)
    cases.update(sub)

    # 2b. house facts (flood, noise, soil, lokalplan, sun, traffic) for Hvidovre villas and followed homes
    update_husinfo(state, watched, fetched, ctx, log)
    active = [c for c in cases.values() if c["area"] == "hvidovre" and c["status"] == "aktiv"]
    cut = nedrivning.lot_price_cut(active)
    for c in active:
        c["bebygpct"] = ((state.husinfo.get(c.get("addressID")) or {}).get("plan") or {}).get("bebygpct")
        c["demo"] = nedrivning.score(c, cut)

    # 2c. private search criteria -> push only, nothing public
    secret = os.environ.get("SOEGEKRITERIER", "").strip()
    if secret:
        villas = [c for c in active if c.get("type") == "villa"]
        lines, url, seen, bad = kriterier.check(secret, villas, state.husinfo, state.meta.get("match_seen"))
        state.meta["match_seen"] = seen
        if bad:
            log(f"Søgekriterier: {bad} regel(er) blev ikke forstået")
        ctx["match_push"] = (lines, url)

    # 3. removed listings: look for a registered sale
    for cid, rec in cases.items():
        if rec["status"] != "fjernet":
            continue
        important = bool(rec.get("tags"))
        last = rec.get("last_sale_check") or rec.get("removed_at")
        due = important or days_between(last, ctx["today"]) >= SALE_CHECK_EVERY_DAYS
        if not due or (not important and ctx["slot"] != "am"):
            continue
        addr = fetched.get(rec.get("addressID"))
        if addr is None:
            try:
                addr = bs.get_address(rec["addressID"])
            except FetchError as e:
                log(f"FEJL salgstjek {rec['address']}: {e}")
                continue
        ev = apply_sale_check(rec, addr, ctx)
        if ev and rec.get("tags"):
            events.append(ev)
        if ev and ev["kind"] == "solgt" and record_sale(state.sales, rec["sale"]["registration"], addr, rec, ctx["today"]):
            sold_count[rec["area"]] = sold_count.get(rec["area"], 0) + 1

    # summary of sales detected on listings that left the market
    for area, n in sold_count.items():
        events.append({"run": ctx["run"], "date": ctx["today"], "kind": "salg", "tags": [],
                       "text": f"{n} {'ny' if n == 1 else 'nye'} registrerede salg i {area.capitalize()}",
                       "area": area, "count": n})

    # 4. boligtal (press releases)
    try:
        items = news.fetch()
        seen = {i["id"] for i in state.news.get("items", [])}
        first = not state.news.get("items")
        for it in items:
            if it["id"] not in seen and not first:
                events.append({"run": ctx["run"], "date": ctx["today"], "kind": "boligtal", "tags": [],
                               "text": f"Nye boligtal fra Boligsiden: {it['title']}", "url": it["url"]})
        state.news = {"items": items, "fetched": ctx["now"]}
    except Exception as e:  # noqa: BLE001 – a feed hiccup must not stop the run
        log(f"FEJL nyheder: {e}")

    # 5. Finans Danmark quarterly figures (once a day)
    if ctx["slot"] == "am" or not state.fd:
        try:
            state.fd = {"series": finansdanmark.fetch(), "fetched": ctx["now"]}
        except Exception as e:  # noqa: BLE001
            log(f"FEJL Finans Danmark: {e}")

    return events


def husinfo_targets(state, watched, fetched):
    """addressID -> record for Hvidovre villas for sale and every followed home."""
    out = {}
    for c in sorted(state.cases.values(), key=lambda c: c.get("first_seen") or ""):
        aid = c.get("addressID")
        if not aid or c.get("lat") is None:
            continue
        if (c["area"] == "hvidovre" and c.get("type") == "villa" and c["status"] == "aktiv") or aid in watched:
            out[aid] = c
    for aid in watched - set(out):
        a = fetched.get(aid) or {}
        co = a.get("coordinates") or {}
        if co.get("lat") is not None:
            out[aid] = {"addressID": aid, "lat": co["lat"], "lon": co["lon"], "m2": a.get("livingArea"),
                        "road": (a.get("road") or {}).get("slug") or (a.get("roadName") or "").lower(),
                        "address": bs.address_text(a), "first_seen": ""}
    return out


def update_husinfo(state, watched, fetched, ctx, log):
    targets = husinfo_targets(state, watched, fetched)
    todo = [aid for aid, rec in targets.items()
            if husinfo.due(state.husinfo.get(aid), ctx["today"], days_between)]
    todo.sort(key=lambda aid: (aid in state.husinfo, -_ordinal(targets[aid].get("first_seen"))))
    done = 0
    for aid in todo[:HUSINFO_PER_RUN]:
        rec = targets[aid]
        old = state.husinfo.get(aid)
        if not old or old.get("v") != husinfo.VERSION or not old.get("failed"):
            old = None  # only a partly failed check keeps its good parts; otherwise fetch everything
        info = husinfo.collect(rec, old, log)
        if info:
            info["checked"] = ctx["today"]
            info["address"] = rec.get("address")
            state.husinfo[aid] = info
            done += 1
    log(f"husinfo: {done} opdateret, {max(0, len(todo) - HUSINFO_PER_RUN)} venter")


def _ordinal(d):
    try:
        return date.fromisoformat(d).toordinal()
    except (TypeError, ValueError):
        return 0


def median(vals):
    v = sorted(vals)
    n = len(v)
    return (v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2) if n else None


def snapshot_udbud(state, area, current, today):
    """Daily asking-price snapshot per area and type (last run of the day wins)."""
    day = state.udbud.setdefault(today, {})
    for typ in SCOPES[area]["types"]:
        recs = [r for r in current.values() if r.get("type") == typ]
        per_m2 = [r["price"] / r["m2"] for r in recs if r.get("price") and r.get("m2")]
        day[f"{area}:{typ}"] = {
            "n": len(recs),
            "median_kr_m2": round(median(per_m2)) if per_m2 else None,
            "median_price": round(median([r["price"] for r in recs if r.get("price")]) or 0) or None,
        }


def read_watchlist():
    p = ROOT / "watchlist.txt"
    if not p.exists():
        return []
    return [l.strip() for l in p.read_text().splitlines() if l.strip() and not l.strip().startswith("#")]


def resolve_watchlist(state, lines, ctx, log):
    for line in lines:
        entry = state.watch.get(line)
        if entry and (entry.get("addressID") or entry.get("tried") == ctx["today"]):
            continue
        try:
            aid = bs.resolve_watch(line)
        except FetchError as e:
            log(f"FEJL watchlist {line}: {e}")
            aid = None
        state.watch[line] = {"addressID": aid, "tried": ctx["today"]}
        if not aid:
            ctx["errors"].append(f"Kunne ikke finde boligen: {line}")
    for line in list(state.watch):
        if line not in lines:
            del state.watch[line]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="kør uanset tidspunkt")
    ap.add_argument("--no-notify", action="store_true")
    ap.add_argument("--data", default=str(ROOT / "data"))
    args = ap.parse_args(argv)

    now = datetime.now(TZ)
    slot = "am" if now.hour < 17 else "pm"
    slot_id = f"{now.date().isoformat()}-{slot}"
    state = State(Path(args.data))
    if not args.force:
        if now.hour < 7:
            print("For tidligt – springer over")
            return 0
        if state.meta.get("last_slot") == slot_id:
            print(f"{slot_id} er allerede kørt – springer over")
            return 0

    ctx = {"today": now.date().isoformat(), "now": now.isoformat(timespec="minutes"),
           "run": now.strftime("%Y%m%d%H%M"), "slot": slot, "errors": []}
    log = lambda m: print(m, file=sys.stderr)  # noqa: E731

    try:
        events = run(state, ctx, log)
    except Exception:
        traceback.print_exc()
        return 1

    cutoff = (now.date() - timedelta(days=EVENT_KEEP_DAYS)).isoformat()
    state.events = [e for e in state.events if e["date"] >= cutoff] + events
    state.meta.update(last_run=ctx["run"], last_run_at=ctx["now"], last_slot=slot_id, errors=ctx["errors"])
    state.write()
    log(f"{len(events)} hændelser")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            f.write("ran=true\n")

    if events and not args.no_notify:
        try:
            notify.send(f"Boligrapport: {len(events)} nyt", [e["text"] for e in events], PAGE_URL)
        except Exception as e:  # noqa: BLE001
            log(f"FEJL notifikation: {e}")
    lines, url = ctx.get("match_push") or ([], None)
    if lines and not args.no_notify:
        try:
            notify.send("Villa der matcher dine kriterier", lines, url or PAGE_URL + "#villaer")
        except Exception as e:  # noqa: BLE001
            log(f"FEJL notifikation: {e}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
