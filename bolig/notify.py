"""Push notifications via ntfy.sh."""
import os
import urllib.parse
import urllib.request

from .http import UA


def send(title, lines, click_url=None):
    topic = os.environ.get("NTFY_TOPIC")
    if not topic or not lines:
        return False
    body = "\n".join(lines[:15])
    if len(lines) > 15:
        body += f"\n… og {len(lines) - 15} mere"
    q = {"title": title, "tags": "house"}
    if click_url:
        q["click"] = click_url
    url = f"https://ntfy.sh/{urllib.parse.quote(topic)}?{urllib.parse.urlencode(q)}"
    req = urllib.request.Request(url, data=body.encode("utf-8"), headers={"User-Agent": UA}, method="POST")
    with urllib.request.urlopen(req, timeout=30):
        pass
    return True
