"""Small HTTP helpers (stdlib only)."""
import json
import time
import urllib.error
import urllib.parse
import urllib.request

UA = "bolig-rapport/1.0 (personlig daglig boligrapport)"


class FetchError(Exception):
    pass


def get(url, params=None, retries=3, timeout=30, headers=None):
    if params:
        url = url + ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
    last = None
    for attempt in range(retries):
        req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = e
            # 404 has been observed to be transient on api.boligsiden.dk
            if e.code not in (404, 429, 500, 502, 503, 504):
                break
        except (urllib.error.URLError, OSError) as e:  # incl. socket.timeout on Python < 3.10
            last = e
        time.sleep(2 * (attempt + 1))
    raise FetchError(f"{url}: {last}")


def get_json(url, params=None, **kw):
    return json.loads(get(url, params, **kw))
