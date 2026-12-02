#!/usr/bin/env python3
"""Best-effort discovery of publicly indexed motorcycle listing links.
No marketplace scraping, no invented listing details, no claim of exhaustiveness.
"""
import datetime as dt
import json
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "data" / "annonces.json"
MODELS = [
    "Honda CB500X", "Honda NX500", "Honda Forza 350", "Yamaha XMAX 300",
    "Voge 525 DSX", "BMW G 310 GS", "Kawasaki Z400", "Kawasaki Z500",
    "Zontes 368", "Voge 500 DS",
]
DOMAINS = ("leboncoin.fr", "lacentrale.fr")
MAX_ITEMS = 150

def canonical(url):
    p = urllib.parse.urlsplit(url)
    host = (p.hostname or "").lower()
    if p.scheme != "https" or not any(host == d or host.endswith("." + d) for d in DOMAINS):
        return None
    if not p.path or p.path == "/":
        return None
    return urllib.parse.urlunsplit(("https", host, p.path.rstrip("/"), "", ""))

def fetch_rss(query):
    url = "https://www.bing.com/search?format=rss&q=" + urllib.parse.quote(query)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; MotoScout/1.0)"})
    with urllib.request.urlopen(req, timeout=18) as res:
        root = ET.fromstring(res.read(800000))
    return root.findall(".//item")

def main():
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    old = {}
    if OUT.exists():
        try:
            old = {x["id"]: x for x in json.loads(OUT.read_text(encoding="utf-8")).get("items", [])}
        except (ValueError, KeyError, TypeError):
            pass
    items = dict(old)
    errors, diagnostic = [], []
    for model in MODELS:
        # Simple queries are more likely to return RSS results than grouped site filters.
        queries = [
            '"' + model + '" occasion moto leboncoin',
            '"' + model + '" occasion moto lacentrale',
        ]
        for q in queries:
            try:
                nodes = fetch_rss(q)
                accepted = 0
                for node in nodes:
                    raw = (node.findtext("link") or "").strip()
                    url = canonical(raw)
                    title = re.sub(r"<[^>]*>", "", node.findtext("title") or "").strip()
                    if not url or not title:
                        continue
                    if url not in items:
                        desc = re.sub(r"<[^>]*>", "", node.findtext("description") or "").strip()
                        items[url] = {
                            "id": url, "url": url, "title": title[:180],
                            "description": desc[:250], "source": urllib.parse.urlsplit(url).hostname,
                            "discovered_at": now, "verified_listing": False,
                            "price": None, "year": None, "km": None,
                            "seller_type": None, "image": None,
                        }
                    accepted += 1
                diagnostic.append({"query": q, "rss_results": len(nodes), "accepted_links": accepted})
            except Exception as exc:
                errors.append(q + ": " + str(exc)[:140])
    # A discovered URL is not necessarily a listing. Preserve this distinction.
    ordered = sorted(items.values(), key=lambda x: x.get("discovered_at", ""), reverse=True)[:MAX_ITEMS]
    status = "links_found_unverified" if ordered else ("source_error" if errors else "no_matching_links")
    payload = {
        "updated_at": now, "status": status, "method": "Bing RSS public search index",
        "warning": "Search results are not verified listings. Price, A2, seller, location and availability unknown.",
        "queries_checked": len(diagnostic) + len(errors), "diagnostic": diagnostic,
        "errors": errors, "items": ordered,
    }
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Status={status}; URLs={len(ordered)}; queries={len(diagnostic)}; errors={len(errors)}")
if __name__ == "__main__":
    main()
