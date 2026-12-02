#!/usr/bin/env python3
"""Public RSS search discovery. Does not scrape marketplaces or verify listings."""
import datetime as dt
import json
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODELS = ['Honda CB500X', 'Honda NX500', 'Honda Forza 350', 'Yamaha XMAX 300', 'Voge 525 DSX', 'BMW G 310 GS', 'Kawasaki Z500', 'Zontes 368']
DOMAINS = ('leboncoin.fr', 'lacentrale.fr')
def allowed(url):
    p = urllib.parse.urlsplit(url)
    return p.scheme == 'https' and any(p.hostname == d or (p.hostname or '').endswith('.' + d) for d in DOMAINS)
def main():
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    items = {}
    errors = []
    for model in MODELS:
        q = '"' + model + '" moto occasion Paris (site:leboncoin.fr OR site:lacentrale.fr)'
        rss = 'https://www.bing.com/search?format=rss&q=' + urllib.parse.quote(q)
        try:
            request = urllib.request.Request(rss, headers={'User-Agent':'MotoScoutRSS/1.0'})
            with urllib.request.urlopen(request, timeout=15) as response:
                root = ET.fromstring(response.read(500000))
            for node in root.findall('.//item'):
                url = (node.findtext('link') or '').strip()
                title = (node.findtext('title') or '').strip()
                if not allowed(url) or not title:
                    continue
                parsed = urllib.parse.urlsplit(url)
                key = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, '', ''))
                description = re.sub(r'<[^>]+>', '', node.findtext('description') or '')[:250]
                items[key] = {'id':key,'url':url,'title':title[:180], 'description':description,'source':parsed.hostname,'discovered_at':now,'verified_listing':False,'price':None,'year':None,'km':None,'seller_type':None,'image':None}
        except Exception as exc:
            errors.append(model + ': ' + str(exc)[:100])
    output = {'updated_at':now,'status':'partial' if errors else 'ok','method':'Bing RSS public index (not direct marketplace data)','errors':errors,'items':list(items.values())[:150]}
    (ROOT/'data').mkdir(exist_ok=True)
    (ROOT/'data'/'annonces.json').write_text(json.dumps(output,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('Discovered',len(items),'links;',len(errors),'errors')
if __name__ == '__main__':
    main()
