#!/usr/bin/env python3
"""Ingest licensed partner JSON feeds into MOTO SCOUT.
Requires a feed URL explicitly supplied by its owner. No marketplace scraping.
Expected JSON: {"vehicles":[{"url","title","price","year","km","city","seller_type","image","a2"}]}.
Images must be permitted for third-party display by the feed owner.
"""
import json, os, re, datetime as dt, urllib.request, urllib.parse
from pathlib import Path
ROOT=Path(__file__).resolve().parent
def valid_https(u):
    try:
        p=urllib.parse.urlsplit(str(u))
        return p.scheme=="https" and bool(p.hostname) and not p.username and not p.password
    except Exception: return False
def number(x):
    try:
        n=int(str(x).replace(" ","").replace("\u202f",""))
        return n if n>=0 else None
    except (ValueError,TypeError): return None
def main():
    raw=os.getenv("MOTO_PARTNER_FEEDS","").strip()
    if not raw:
        print("No licensed partner feed configured. No import performed.")
        return
    urls=[x.strip() for x in raw.splitlines() if x.strip()]
    existing=ROOT/"data"/"annonces.json"
    try: data=json.loads(existing.read_text(encoding="utf-8"))
    except (OSError,ValueError): data={"items":[]}
    items={x["id"]:x for x in data.get("items",[]) if x.get("id")}
    added=0; errors=[]
    for feed in urls:
        if not valid_https(feed): errors.append("Invalid feed URL");continue
        try:
            req=urllib.request.Request(feed,headers={"User-Agent":"MotoScoutPartnerFeed/1.0"})
            with urllib.request.urlopen(req,timeout=20) as res:
                if int(res.headers.get("Content-Length","0"))>4000000: raise ValueError("Feed too large")
                payload=json.loads(res.read(4000001))
            rows=payload.get("vehicles",[]) if isinstance(payload,dict) else []
            if not isinstance(rows,list): raise ValueError("vehicles must be a list")
            for v in rows[:2000]:
                if not isinstance(v,dict) or not valid_https(v.get("url")): continue
                title=str(v.get("title") or "").strip()[:180]
                if not title:continue
                url=str(v["url"])
                price,year,km=(number(v.get(k)) for k in ("price","year","km"))
                image=v.get("image") if valid_https(v.get("image")) and v.get("image_usage_allowed") is True else None
                row={"id":url,"url":url,"title":title,"source":urllib.parse.urlsplit(feed).hostname,
                    "description":str(v.get("description") or "")[:250],"price":price,"year":year,"km":km,
                    "city":str(v.get("city") or "")[:100],"seller_type":str(v.get("seller_type") or "")[:40],
                    "a2":v.get("a2") if isinstance(v.get("a2"),bool) else None,"image":image,
                    "verified_listing":False,"data_origin":"licensed_partner_feed",
                    "discovered_at":dt.datetime.now(dt.timezone.utc).isoformat()}
                if url not in items: added+=1
                items[url]=row
        except Exception as exc:errors.append(str(exc)[:160])
    data.update({"updated_at":dt.datetime.now(dt.timezone.utc).isoformat(),
                 "status":"partner_feed_imported" if added else "partner_feed_no_new_items",
                 "partner_feed_errors":errors,"items":list(items.values())[-500:]})
    existing.parent.mkdir(exist_ok=True)
    existing.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print("New partner items:",added,"errors:",len(errors))
if __name__=="__main__":main()
