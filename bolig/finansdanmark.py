"""Quarterly realised m² prices per kommune from Finans Danmark's
Boligmarkedsstatistik (table BM010 on rkr.statistikbank.dk)."""
import http.cookiejar
import re
import urllib.parse
import urllib.request

from .http import UA

BASE = "https://rkr.statistikbank.dk/statbank5a/SelectVarVal/"
AREAS = {"147": "frederiksberg", "167": "hvidovre"}
TYPES = {"1": "hus", "2": "ejerlejlighed"}  # 1 = parcel-/rækkehus


def fetch(quarters_back=24):
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    op.addheaders = [("User-Agent", UA)]
    h = op.open(BASE + "Define.asp?MainTable=BM010&PLanguage=0&PXSId=0&wsid=cflist", timeout=60).read().decode("latin1")
    form = h[re.search(r'name="main"', h, re.I).start():]
    fields = []
    for m in re.finditer(r"<input([^>]*)>", form, re.I):
        attrs = m.group(1)
        if not re.search(r'type="hidden"', attrs, re.I):
            continue
        n = re.search(r'name="([^"]*)"', attrs, re.I)
        v = re.search(r'value="([^"]*)"', attrs, re.I)
        if n and n.group(1) != "TS":
            fields.append((n.group(1), v.group(1) if v else ""))
    sel = re.search(r'NAME="var4".*?</SELECT>', h, re.S | re.I).group(0)
    quarters = re.findall(r'value="(\d{4}K\d)"', sel, re.I)[:quarters_back]
    fields.append(("TS", "ShowTable&OldTab=SELECT&SubjectCode=201&AntVar=4&Contents=Indhold&tidrubr=rubrik4"))
    fields += [("var1", k) for k in AREAS] + [("var2", k) for k in TYPES] + [("var3", "REAL")]
    fields += [("var4", q) for q in quarters]
    data = urllib.parse.urlencode(fields, encoding="latin1").encode()
    out = op.open(BASE + "saveselections.asp", data, timeout=60).read().decode("latin1")
    return parse(out)


def parse(html):
    table = re.search(r'<table id="pxtable".*?</table>', html, re.S).group(0)
    heads = re.findall(r'class="headfirst"[^>]*>(\d{4}K\d)<', table)
    series, typ = {}, None
    for row in re.findall(r"<tr>(.*?)</tr>", table, re.S):
        s2 = re.search(r'class="stub2"[^>]*>([^<]*)<', row)
        if s2:
            typ = "ejerlejlighed" if "Ejerlejlighed" in s2.group(1) else "hus"
            continue
        s3 = re.search(r'class="stub3"[^>]*>([^<]*)<', row)
        if not s3 or not typ:
            continue
        area = s3.group(1).strip().lower()
        vals = re.findall(r"<td class=No>([^<]*)</td>", row)
        pts = []
        for q, v in zip(heads, vals):
            v = v.replace(" ", "").replace("\xa0", "")
            if v.isdigit():
                pts.append([q, int(v)])
        pts.sort()
        series[f"{area}:{typ}"] = pts
    return series
