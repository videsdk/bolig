"""Boligsiden's press releases (their monthly 'boligtal') via Ritzau's RSS feed."""
import email.utils
import xml.etree.ElementTree as ET

from .http import get

FEED = "https://via.ritzau.dk/rss/releases/latest?publisherId=2576999"


def fetch():
    root = ET.fromstring(get(FEED))
    items = []
    for it in root.iter("item"):
        link = (it.findtext("link") or "").strip()
        pub = it.findtext("pubDate")
        try:
            date = email.utils.parsedate_to_datetime(pub).date().isoformat()
        except (TypeError, ValueError):
            date = None
        items.append({"id": link, "title": (it.findtext("title") or "").strip(), "url": link, "date": date})
    return items
