#!/usr/bin/env python3
"""MOTO SCOUT — collecte d'annonces à partir de flux AUTORISÉS uniquement.

Principes
- Aucune extraction (scraping) de Leboncoin, La Centrale ou autre plateforme qui l'interdit.
- Sources = flux JSON explicitement fournis par leur propriétaire (concession, réseau, partenaire),
  déclarés dans le secret GitHub MOTO_PARTNER_FEEDS (une URL https par ligne). Aucun secret dans le dépôt.
- Aucune donnée inventée : champ absent => null. Les photos ne sont gardées que si le flux
  indique image_usage_allowed = true.
- Une collecte qui réussit techniquement mais ramène 0 annonce n'est PAS un succès (code de sortie 1).

Format attendu d'un flux : {"vehicles":[{"id","url","title","brand","model","price","year","km","cc","kw",
 "city","lat","lng","seller_type","seller_name","a2","photos":[https...],"image_usage_allowed":true,
 "description","equipment","maintenance","published_at"}]}
"""
import datetime as dt
import json
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "data" / "annonces.json"
MAX_FEED_BYTES = 8_000_000
MAX_ITEMS = 3000
MISSED_LIMIT = 3  # une annonce absente de 3 collectes consécutives (~18 h) est retirée


def https(u):
    try:
        p = urllib.parse.urlsplit(str(u))
        return p.scheme == "https" and bool(p.hostname) and not p.username and not p.password
    except Exception:
        return False


def num(x, lo=0, hi=10**9):
    try:
        if isinstance(x, bool) or x is None or x == "":
            return None
        n = float(str(x).replace(" ", "").replace(" ", "").replace(",", "."))
        return int(n) if n == int(n) and lo <= n <= hi else (n if lo <= n <= hi else None)
    except (ValueError, TypeError):
        return None


def txt(x, n):
    return str(x).strip()[:n] if x not in (None, "") else None


def convert(v, feed_host, now):
    if not isinstance(v, dict) or not https(v.get("url")):
        return None
    title = txt(v.get("title"), 180) or " ".join(filter(None, [txt(v.get("brand"), 40), txt(v.get("model"), 60)]))
    if not title:
        return None
    photos = []
    if v.get("image_usage_allowed") is True:
        raw = v.get("photos") if isinstance(v.get("photos"), list) else ([v.get("image")] if v.get("image") else [])
        photos = [p for p in raw if https(p)][:12]
    st = str(v.get("seller_type") or "").lower()
    return {
        "id": txt(v.get("id"), 120) or v["url"], "url": v["url"], "title": title,
        "price": num(v.get("price"), 1, 500000), "year": num(v.get("year"), 1980, dt.date.today().year + 1),
        "km": num(v.get("km"), 0, 1_000_000), "cc": num(v.get("cc"), 20, 3000), "kw": num(v.get("kw"), 1, 300),
        "city": txt(v.get("city"), 80), "lat": num(v.get("lat"), -90, 90) if v.get("lat") is not None else None,
        "lng": num(v.get("lng"), -180, 180) if v.get("lng") is not None else None,
        "seller_type": "pro" if st.startswith("pro") else "particulier" if st.startswith("part") else None,
        "seller_name": txt(v.get("seller_name"), 80), "a2": v.get("a2") if isinstance(v.get("a2"), bool) else None,
        "photos": photos, "description": txt(v.get("description"), 2000) or "", "equipment": txt(v.get("equipment"), 500) or "",
        "maintenance": txt(v.get("maintenance"), 500) or "", "published_at": txt(v.get("published_at"), 40),
        "source": feed_host, "verified_listing": True, "data_origin": "licensed_feed",
    }


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "MotoScout/2.0 (flux autorisé)", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=25) as res:
        data = res.read(MAX_FEED_BYTES + 1)
        if len(data) > MAX_FEED_BYTES:
            raise ValueError("flux trop volumineux")
        return json.loads(data)


def main():
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    try:
        prev = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        prev = {}
    old = {x["id"]: x for x in prev.get("items", []) if isinstance(x, dict) and x.get("id") and x.get("data_origin") == "licensed_feed"}
    feeds = [x.strip() for x in os.getenv("MOTO_PARTNER_FEEDS", "").splitlines() if x.strip()]
    if not feeds:
        payload = {"schema": 2, "updated_at": now, "status": "no_source_configured",
                   "message": "Aucune source d'annonces autorisée n'est configurée (secret MOTO_PARTNER_FEEDS vide). Aucune annonce n'est affichée.",
                   "sources": [], "items": []}
        OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print("::notice::Aucun flux autorisé configuré : 0 annonce (état honnête, pas une réussite).")
        return 0
    seen, sources, ok_feeds = {}, [], 0
    for url in feeds:
        host = urllib.parse.urlsplit(url).hostname or "?"
        s = {"id": host, "name": host, "count": None, "error": None, "checked_at": now}
        if not https(url):
            s["error"] = "URL non https"; sources.append(s); continue
        try:
            data = fetch(url)
            rows = data.get("vehicles") if isinstance(data, dict) else None
            if not isinstance(rows, list):
                raise ValueError("champ 'vehicles' absent")
            n = 0
            for v in rows[:MAX_ITEMS]:
                it = convert(v, host, now)
                if not it:
                    continue
                n += 1
                it["last_seen"] = now
                o = old.get(it["id"])
                hist = list((o or {}).get("price_history", []))
                if o is None:
                    it["discovered_at"] = now
                else:
                    it["discovered_at"] = o.get("discovered_at", now)
                    if o.get("price") != it["price"] and it["price"] is not None:
                        hist.append({"date": now, "price": it["price"]})
                if o is None and it["price"] is not None:
                    hist = [{"date": now, "price": it["price"]}]
                it["price_history"] = hist[-20:]
                it["missed"] = 0
                seen[it["id"]] = it
            s["count"] = n; ok_feeds += 1
        except Exception as exc:  # noqa: BLE001
            s["error"] = str(exc)[:160]
        sources.append(s)
    fresh = len(seen)
    # annonces non revues : conservées jusqu'à MISSED_LIMIT collectes (seulement si au moins un flux a répondu)
    if ok_feeds:
        for i, o in old.items():
            if i not in seen:
                o["missed"] = o.get("missed", 0) + 1
                if o["missed"] < MISSED_LIMIT:
                    seen[i] = o
    items = list(seen.values())
    if ok_feeds == 0:
        status = "error"
    elif fresh == 0:
        status = "empty"
    else:
        status = "ok"
    payload = {"schema": 2, "updated_at": now, "status": status,
               "message": {"ok": "", "empty": "Les flux répondent mais ne contiennent aucune annonce exploitable.", "error": "Aucun flux n'a pu être lu."}[status],
               "sources": sources, "items": items}
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    withp = sum(1 for i in items if i.get("price") is not None)
    withph = sum(1 for i in items if i.get("photos"))
    print(f"status={status} items={len(items)} avec_prix={withp} avec_photos={withph} flux_ok={ok_feeds}/{len(feeds)}")
    for s in sources:
        if s["error"]:
            print(f"::warning::{s['id']}: {s['error']}")
    return 0 if status == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
