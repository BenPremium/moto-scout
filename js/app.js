/* MOTO SCOUT — application (SPA statique, routage par hash, aucun serveur) */
(function () {
  'use strict';
  const A = window.MS.analysis;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isNum = (x) => typeof x === 'number' && isFinite(x);
  const ic = (n, cls) => '<svg' + (cls ? ' class="' + cls + '"' : '') + ' aria-hidden="true"><use href="#i-' + n + '"/></svg>';
  const eur = (n) => isNum(n) ? n.toLocaleString('fr-FR') + ' €' : 'Prix inconnu';
  const kmf = (n) => isNum(n) ? n.toLocaleString('fr-FR') + ' km' : 'km inconnu';
  const UNK = 'Inconnu';
  function safeUrl(u) { try { const x = new URL(String(u)); return x.protocol === 'https:' && !x.username && !x.password ? x.href : null; } catch (e) { return null; } }
  const num = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/[\s ]/g, '').replace(',', '.')); return isFinite(n) && n >= 0 ? n : null; };
  const fdate = (iso) => { if (!iso) return null; const d = new Date(iso); return isNaN(d) ? null : d.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }); };

  /* ---------- État & stockage ---------- */
  const DEF = {
    city: 'Asnières-sur-Seine', postcode: '92600', lat: 48.9146, lng: 2.2877, radius: 30, budget: 4500, yearMin: 2022, kmMax: 15000,
    seller: 'pro', a2Only: true, exclude125: true, strict: false,
    categories: ['roadster', 'trail', 'maxi-scooter'],
    favBrands: ['Honda', 'Yamaha', 'Kawasaki', 'BMW', 'Voge', 'Zontes'], theme: 'light'
  };
  const store = {
    get(k, d) { try { const v = localStorage.getItem('ms.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('ms.' + k, JSON.stringify(v)); return true; } catch (e) { toast('Stockage local indisponible (navigation privée ?)'); return false; } }
  };
  let settings = Object.assign({}, DEF, store.get('settings', {}));
  let favs = store.get('favs', []);          // [{key, snap}]
  let cmp = store.get('cmp', []);            // [key]
  let manual = store.get('manual', []);      // annonces saisies
  let models = [], feed = { items: [], sources: [], status: 'loading' }, listings = [];
  let loadError = null;
  const ui = { q: '', quick: null, sort: 'match', view: 'list', tab: 'ads', mq: '' };
  const saveSettings = () => store.set('settings', settings);

  /* ---------- Données ---------- */
  const CAT = { roadster: 'Roadsters', trail: 'Trails routiers', 'maxi-scooter': 'Maxi-scooters' };
  function modelCats(m) { const c = A.norm(m.category); const out = []; if (c.includes('roadster')) out.push('roadster'); if (c.includes('trail')) out.push('trail'); if (c.includes('scooter')) out.push('maxi-scooter'); return out; }

  function normalize(raw, origin) {
    const photos = (Array.isArray(raw.photos) ? raw.photos : (raw.image ? [raw.image] : [])).map(safeUrl).filter(Boolean).slice(0, 12);
    const text = [raw.title, raw.brand, raw.model, raw.version].filter(Boolean).join(' ');
    const model = A.matchModel(text, models);
    const l = {
      id: String(raw.id || raw.url || Math.random()), key: null, origin,
      title: String(raw.title || '').slice(0, 180) || (model ? model.brand + ' ' + model.name : 'Annonce moto'),
      price: isNum(raw.price) ? raw.price : null, year: isNum(raw.year) ? raw.year : null, km: isNum(raw.km) ? raw.km : null,
      cc: isNum(raw.cc) ? raw.cc : null, kw: isNum(raw.kw) ? raw.kw : null,
      city: raw.city ? String(raw.city).slice(0, 80) : null,
      distance_km: isNum(raw.distance_km) ? raw.distance_km : null,
      seller_type: /^pro/i.test(raw.seller_type || '') ? 'pro' : /^part/i.test(raw.seller_type || '') ? 'particulier' : null,
      seller_name: raw.seller_name ? String(raw.seller_name).slice(0, 80) : null,
      photos, url: safeUrl(raw.url), source: raw.source ? String(raw.source).slice(0, 60) : (origin === 'manuel' ? 'Saisie manuelle' : null),
      a2: typeof raw.a2 === 'boolean' ? raw.a2 : null,
      description: raw.description ? String(raw.description).slice(0, 2000) : '', equipment: raw.equipment ? String(raw.equipment).slice(0, 500) : '', maintenance: raw.maintenance ? String(raw.maintenance).slice(0, 500) : '',
      discovered_at: raw.discovered_at || null, published_at: raw.published_at || null, last_seen: raw.last_seen || null, price_history: Array.isArray(raw.price_history) ? raw.price_history : [],
      verified: origin === 'manuel' || raw.verified_listing === true, model
    };
    if (!isNum(l.distance_km) && isNum(raw.lat) && isNum(raw.lng)) l.distance_km = Math.round(haversine(settings.lat, settings.lng, raw.lat, raw.lng));
    l.key = 'l:' + l.id;
    return l;
  }
  function haversine(a, b, c, d) { const R = 6371, t = (x) => x * Math.PI / 180, dl = t(c - a), dg = t(d - b); const h = Math.sin(dl / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
  function rebuild() {
    listings = [...(feed.items || []).filter((x) => x && typeof x === 'object').map((x) => normalize(x, 'flux')), ...manual.map((x) => normalize(x, 'manuel'))];
  }
  async function loadData() {
    try {
      const [m, f] = await Promise.all([
        fetch('data/models.json').then((r) => { if (!r.ok) throw new Error('models ' + r.status); return r.json(); }),
        fetch('data/annonces.json', { cache: 'no-cache' }).then((r) => r.ok ? r.json() : { items: [], sources: [], status: 'unavailable' }).catch(() => ({ items: [], sources: [], status: 'unavailable' }))
      ]);
      models = m.models || []; feed = f && typeof f === 'object' ? f : feed; if (!Array.isArray(feed.items)) feed.items = [];
    } catch (e) { loadError = e; }
    rebuild();
  }

  /* ---------- Filtres, tri ---------- */
  function defaultQuick() {
    const q = new Set(['budget', 'year', 'km', 'dist']);
    if (settings.seller === 'pro') q.add('pro'); if (settings.seller === 'private') q.add('private');
    return q;
  }
  function filterListing(l, quick, q) {
    const unknown = []; let ok = true;
    const chk = (cond, val, label) => { if (!cond) return; if (val == null) { unknown.push(label); if (settings.strict) ok = false; } };
    if (quick.has('budget')) { chk(true, l.price, 'prix'); if (l.price != null && l.price > settings.budget) ok = false; }
    if (quick.has('year')) { chk(true, l.year, 'année'); if (l.year != null && l.year < settings.yearMin) ok = false; }
    if (quick.has('km')) { chk(true, l.km, 'km'); if (l.km != null && l.km > settings.kmMax) ok = false; }
    if (quick.has('dist')) { chk(true, l.distance_km, 'distance'); if (l.distance_km != null && l.distance_km > settings.radius) ok = false; }
    if (quick.has('pro')) { chk(true, l.seller_type, 'vendeur'); if (l.seller_type === 'particulier') ok = false; }
    if (quick.has('private')) { chk(true, l.seller_type, 'vendeur'); if (l.seller_type === 'pro') ok = false; }
    const a2 = A.a2Status(l, l.model);
    if (quick.has('a2')) { if (a2.code !== 'confirmed' && a2.code !== 'computed') ok = false; }
    else if (settings.a2Only && a2.code === 'no') ok = false;
    const cc = l.cc != null ? l.cc : (l.model && l.model.cc);
    if (settings.exclude125 && cc != null && cc <= 125) ok = false;
    if (l.model && settings.categories.length) { const mc = modelCats(l.model); if (mc.length && !mc.some((c) => settings.categories.includes(c)) && !quick.has('allcats')) ok = false; }
    if (q) { const hay = A.norm([l.title, l.model && l.model.brand, l.model && l.model.name, l.city, l.description, l.cc].join(' ')); if (!q.split(' ').every((w) => hay.includes(w))) ok = false; }
    return { ok, unknown };
  }
  const analysisCache = new Map();
  function analysisFor(item) {
    const k = item.listing ? item.listing.key : 'm:' + item.model.id;
    const sig = k + JSON.stringify(settings) + listings.length;
    const c = analysisCache.get(k);
    if (c && c.sig === sig) return c.r;
    const r = A.analyze(item, { settings, listings, year: new Date().getFullYear() });
    analysisCache.set(k, { sig, r }); return r;
  }
  const lAn = (l) => analysisFor({ listing: l, model: l.model });
  function sortList(arr, mode) {
    const n = (v, asc) => v == null ? (asc ? Infinity : -Infinity) : v;
    const f = {
      recent: (a, b) => new Date(b.published_at || b.discovered_at || 0) - new Date(a.published_at || a.discovered_at || 0),
      pasc: (a, b) => n(a.price, 1) - n(b.price, 1), pdesc: (a, b) => n(b.price, 0) - n(a.price, 0),
      kasc: (a, b) => n(a.km, 1) - n(b.km, 1), ydesc: (a, b) => n(b.year, 0) - n(a.year, 0),
      dist: (a, b) => n(a.distance_km, 1) - n(b.distance_km, 1),
      match: (a, b) => (lAn(b).score || 0) - (lAn(a).score || 0)
    }[mode] || (() => 0);
    return arr.slice().sort(f);
  }

  /* ---------- Favoris / comparateur ---------- */
  const isFav = (k) => favs.some((f) => f.key === k);
  function snapOf(k) { const l = listings.find((x) => x.key === k); if (l) return { title: l.title, price: l.price, year: l.year, km: l.km, url: l.url, city: l.city, saved_at: new Date().toISOString() }; const m = models.find((x) => 'm:' + x.id === k); return m ? { title: m.brand + ' ' + m.name } : { title: k }; }
  function toggleFav(k) {
    if (isFav(k)) { favs = favs.filter((f) => f.key !== k); toast('Retiré des favoris'); } else { favs.push({ key: k, snap: snapOf(k) }); toast('Ajouté aux favoris'); }
    store.set('favs', favs); updateBadges();
  }
  function toggleCmp(k) {
    if (cmp.includes(k)) { cmp = cmp.filter((x) => x !== k); toast('Retiré du comparateur'); }
    else if (cmp.length >= 4) { toast('4 éléments maximum dans le comparateur'); return; }
    else { cmp.push(k); toast('Ajouté au comparateur (' + cmp.length + '/4)'); }
    store.set('cmp', cmp); updateBadges();
  }
  function updateBadges() { const b = $('#cmp-badge'); if (b) { b.hidden = !cmp.length; b.textContent = cmp.length; } }
  function resolve(k) {
    if (k.startsWith('l:')) { const l = listings.find((x) => x.key === k); return l ? { key: k, listing: l, model: l.model } : null; }
    const m = models.find((x) => 'm:' + x.id === k); return m ? { key: k, listing: null, model: m } : null;
  }
  const itemTitle = (it) => it.listing ? it.listing.title : it.model.brand + ' ' + it.model.name;

  /* ---------- UI utilitaires ---------- */
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2200); }
  function applyTheme() { document.documentElement.dataset.theme = settings.theme === 'dark' ? 'dark' : 'light'; const m = $('meta[name=theme-color]'); if (m) m.content = settings.theme === 'dark' ? '#071524' : '#EDF3FC'; }
  function photoBox(l, cls) { return l && l.photos && l.photos[0] ? '<div class="ph"><img src="' + esc(l.photos[0]) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-img></div>' : '<div class="ph none">Photo indisponible</div>'; }
  function a2Tag(st) { return st.code === 'confirmed' ? '<span class="tag g">' + ic('check') + 'A2 confirmé</span>' : st.code === 'computed' ? '<span class="tag b">A2 probable</span>' : st.code === 'no' ? '<span class="tag r">Non A2</span>' : '<span class="tag o">A2 à vérifier</span>'; }
  function isNew(l) { const d = l.discovered_at && new Date(l.discovered_at); return d && !isNaN(d) && Date.now() - d < 3 * 864e5; }
  function backBtn(fallback) { return '<button class="iconbtn" data-act="back" data-fb="' + esc(fallback || '#/') + '" aria-label="Retour">' + ic('back') + '</button>'; }

  function listingCard(l) {
    const st = A.a2Status(l, l.model), tags = [];
    tags.push(a2Tag(st));
    if (l.seller_type) tags.push('<span class="tag">' + (l.seller_type === 'pro' ? 'Pro' : 'Particulier') + '</span>');
    if (l.origin === 'manuel') tags.push('<span class="tag b">Saisie perso</span>');
    else if (!l.verified) tags.push('<span class="tag o">Non vérifiée</span>');
    if (isNew(l)) tags.push('<span class="tag g">Nouvelle</span>');
    const meta = [l.year != null ? l.year : 'Année inconnue', kmf(l.km), l.city || 'Ville inconnue', l.distance_km != null ? l.distance_km + ' km' : null].filter(Boolean);
    return '<article class="lc" data-go="#/listing/' + encodeURIComponent(l.id) + '" tabindex="0" role="link" aria-label="' + esc(l.title) + '">' + photoBox(l) +
      '<div class="bd"><h3>' + esc(l.title) + '</h3><div class="price">' + esc(eur(l.price)) + '</div><div class="meta">' + meta.map((x) => '<span>' + esc(x) + '</span>').join('') + '</div>' +
      '<div class="meta"><span>' + esc(l.source || 'Source inconnue') + '</span></div><div class="tags">' + tags.join('') + '</div></div>' +
      '<button class="favb ' + (isFav(l.key) ? 'on' : '') + '" data-act="fav" data-k="' + esc(l.key) + '" aria-label="Favori" aria-pressed="' + isFav(l.key) + '">' + ic(isFav(l.key) ? 'heart-f' : 'heart') + '</button></article>';
  }
  function modelCard(m) {
    const st = A.a2Status(null, m), meta = [m.category, m.cc ? m.cc + ' cm³' : 'cm³ inconnu', m.kw ? m.kw + ' kW' : 'kW inconnu'];
    const k = 'm:' + m.id;
    return '<article class="lc" data-go="#/model/' + esc(m.id) + '" tabindex="0" role="link" aria-label="' + esc(m.brand + ' ' + m.name) + '"><div class="ph none">Fiche modèle<br>sans photo d\'annonce</div>' +
      '<div class="bd"><h3>' + esc(m.brand + ' ' + m.name) + '</h3><div class="meta">' + meta.map((x) => '<span>' + esc(x) + '</span>').join('') + '</div><div class="tags">' + a2Tag(st) + '<span class="tag">Fiabilité ' + (m.rel || '?') + '/5</span></div></div>' +
      '<button class="favb ' + (isFav(k) ? 'on' : '') + '" data-act="fav" data-k="' + esc(k) + '" aria-label="Favori">' + ic(isFav(k) ? 'heart-f' : 'heart') + '</button></article>';
  }

  /* ---------- Liens de recherche externes (aucune donnée importée) ---------- */
  function extLinks(query) {
    const q = query || '';
    const lbc = 'https://www.leboncoin.fr/recherche?category=3&text=' + encodeURIComponent(q) + '&price=min-' + settings.budget + '&regdate=' + settings.yearMin + '-max&mileage=min-' + settings.kmMax + (settings.seller === 'pro' ? '&owner_type=pro' : settings.seller === 'private' ? '&owner_type=private' : '');
    const g = (site, extra) => 'https://www.google.com/search?q=' + encodeURIComponent((site ? 'site:' + site + ' ' : '') + q + ' occasion moto ' + (extra || ''));
    return [
      { name: 'Leboncoin', url: lbc, note: 'Recherche filtrée (prix, année, km, vendeur). Ajoutez la localisation sur le site.' },
      { name: 'La Centrale Moto', url: g('lacentrale.fr'), note: 'Recherche Google ciblée sur ce site.' },
      { name: 'Le Parking Moto', url: g('leparking-moto.fr'), note: 'Recherche Google ciblée sur ce site.' },
      { name: 'Motoconcess & concessions', url: g('', 'motoconcess concession ' + settings.city), note: 'Recherche Google : concessions proches.' }
    ];
  }
  function extList(query) {
    return '<div class="list">' + extLinks(query).map((e) => '<a class="card" style="margin:0;display:block" href="' + esc(e.url) + '" target="_blank" rel="noopener noreferrer"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><b>' + esc(e.name) + '</b>' + ic('ext') + '</div><div class="small muted" style="margin-top:4px">' + esc(e.note) + '</div></a>').join('') + '</div>';
  }

  /* ---------- Vues ---------- */
  function criteriaSummary() {
    return [settings.city + ' (' + settings.postcode + ') · ' + settings.radius + ' km', '≤ ' + settings.budget.toLocaleString('fr-FR') + ' €', '≥ ' + settings.yearMin, '≤ ' + settings.kmMax.toLocaleString('fr-FR') + ' km', settings.seller === 'pro' ? 'Pros uniquement' : settings.seller === 'private' ? 'Particuliers' : 'Pros et particuliers', 'Permis A2'];
  }
  function matchCount() { const q = defaultQuick(); return listings.filter((l) => filterListing(l, q, '').ok).length; }
  const BIKE = '<svg class="bike" viewBox="0 0 320 170" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:230px;height:auto"><circle cx="70" cy="120" r="38" opacity=".9"/><circle cx="252" cy="120" r="38" opacity=".9"/><path d="M70 120 112 74h54l34 46M112 74l-14-24h-26M166 74l22-30h28l10 14M150 74l-20 46h70M205 74l47 46" opacity=".9"/><path d="M12 60h38M0 82h30" opacity=".35"/></svg>';

  function viewHome() {
    const total = listings.length, mc = matchCount(), when = fdate(feed.updated_at);
    const noSrc = !total;
    return '<div class="top"><div class="logo"><img src="icons/icon.svg" alt="" width="36" height="36"><div>MOTO SCOUT<small>Motos A2 d\'occasion</small></div></div>' +
      '<button class="iconbtn" data-act="theme" aria-label="Changer de thème">' + ic('moon') + '</button><a class="iconbtn" href="#/settings" aria-label="Réglages">' + ic('gear') + '</a></div>' +
      '<section class="hero"><h2>Trouve la moto A2 qui te correspond.</h2><p>Compare, analyse et enregistre tes favoris. Les données affichées sont réelles ou clairement signalées comme inconnues.</p>' + BIKE +
      '<div class="cta"><a class="btn light" href="#/explore">' + ic('search') + 'Rechercher ma moto</a></div></section>' +
      '<div class="quick"><a href="#/explore">' + '<span class="ic">' + ic('search') + '</span>Trouver une moto<small>Annonces & recherches</small></a>' +
      '<a href="#/compare"><span class="ic">' + ic('compare') + '</span>Comparer<small>' + cmp.length + ' sélectionné(s)</small></a>' +
      '<a href="#/favs"><span class="ic">' + ic('heart') + '</span>Favoris<small>' + favs.length + ' enregistré(s)</small></a>' +
      '<a href="#/explore?tab=models"><span class="ic">' + ic('expert') + '</span>Expert & Analyse<small>Fiches modèles & score</small></a></div>' +
      '<section class="card"><div style="display:flex;justify-content:space-between;align-items:center"><h2>Mes critères</h2><a class="btn sm ghost" href="#/settings">Modifier</a></div><div class="tags" style="gap:7px">' + criteriaSummary().map((x) => '<span class="tag b">' + esc(x) + '</span>').join('') + '</div></section>' +
      '<section class="card"><h2>En chiffres</h2><div class="stats"><div class="stat"><b>' + total + '</b><span>annonces dans les données</span></div><div class="stat"><b>' + mc + '</b><span>correspondent à mes filtres</span></div><div class="stat"><b>' + favs.length + '</b><span>favoris</span></div><div class="stat"><b style="font-size:15px;line-height:1.5">' + esc(when || 'Aucune collecte') + '</b><span>dernière actualisation</span></div></div></section>' +
      (noSrc ? '<div class="note"><span>' + ic('warn') + '</span><span><b>Aucune annonce importée pour le moment.</b> ' + esc(feed.message || 'Aucune source autorisée connectée.') + ' Utilisez les recherches externes ou ajoutez une annonce trouvée : l\'analyse s\'applique tout de suite.</span></div>' : '') +
      '<a class="btn block" href="#/add">' + ic('plus') + 'Ajouter une annonce trouvée</a>';
  }

  function resultsHtml() {
    const q = A.norm(ui.q).trim();
    const items = listings.map((l) => ({ l, f: filterListing(l, ui.quick, q) }));
    const ok = items.filter((x) => x.f.ok);
    const sorted = sortList(ok.map((x) => x.l), ui.sort);
    const unk = ok.filter((x) => x.f.unknown.length).length;
    let h = '<div class="small muted" style="margin:0 4px 10px"><b style="color:var(--text)">' + sorted.length + ' résultat' + (sorted.length > 1 ? 's' : '') + '</b> sur ' + listings.length + ' annonce(s) en base' + (unk ? ' · ' + unk + ' avec donnée(s) inconnue(s) non filtrable(s)' : '') + '</div>';
    if (sorted.length) h += '<div class="list ' + (ui.view === 'grid' ? 'grid' : '') + '">' + sorted.map(listingCard).join('') + '</div>';
    else {
      h += '<div class="card empty"><h2>' + (listings.length ? 'Aucun résultat avec ces filtres' : 'Aucune annonce importée') + '</h2><p>' +
        (listings.length ? 'Essayez « Toutes » ou élargissez budget/année dans les réglages.' : esc(feed.message || 'Aucune source autorisée n\'est connectée.') + ' Cherchez directement sur les plateformes ci-dessous ou ajoutez une annonce trouvée.') +
        '</p><a class="btn" href="#/add">' + ic('plus') + 'Ajouter une annonce</a></div>';
    }
    if (!listings.length || !sorted.length) h += '<div class="sec">Chercher sur les plateformes</div>' + extList(ui.q || 'moto A2');
    return h;
  }
  const QUICK = [['all', 'Toutes'], ['pro', 'Professionnels'], ['private', 'Particuliers'], ['a2', 'A2 confirmé'], ['budget', 'Budget'], ['year', 'Année'], ['km', 'Kilométrage'], ['dist', 'Distance']];
  const SORTS = [['match', 'Meilleure correspondance'], ['recent', 'Plus récentes'], ['pasc', 'Prix croissant'], ['pdesc', 'Prix décroissant'], ['kasc', 'Kilométrage croissant'], ['ydesc', 'Année décroissante'], ['dist', 'Distance']];

  function viewExplore(params) {
    if (params.get('tab')) ui.tab = params.get('tab');
    if (!ui.quick) ui.quick = defaultQuick();
    const head = '<div class="top">' + backBtn('#/') + '<h1>Explorer</h1><button class="iconbtn" data-act="viewmode" aria-label="Changer l\'affichage">' + ic(ui.view === 'grid' ? 'list' : 'grid') + '</button></div>' +
      '<div class="seg" role="tablist"><button class="' + (ui.tab === 'ads' ? 'on' : '') + '" data-act="tab" data-v="ads">Annonces</button><button class="' + (ui.tab === 'models' ? 'on' : '') + '" data-act="tab" data-v="models">Modèles</button><button class="' + (ui.tab === 'ext' ? 'on' : '') + '" data-act="tab" data-v="ext">Plateformes</button></div>';
    if (ui.tab === 'models') {
      return head + '<div class="searchbox">' + ic('search') + '<input id="mq" type="search" placeholder="Marque, modèle, cylindrée…" value="' + esc(ui.mq) + '" aria-label="Rechercher un modèle"></div><div id="mres">' + modelsHtml() + '</div>';
    }
    if (ui.tab === 'ext') {
      return head + '<div class="searchbox">' + ic('search') + '<input id="eq" type="search" placeholder="Modèle à chercher (ex. CB500X)" value="' + esc(ui.eq || '') + '" aria-label="Modèle"></div><p class="small muted" style="margin:0 4px 10px">Ces liens ouvrent les résultats sur les sites d\'origine. MOTO SCOUT n\'en importe aucune donnée (conditions d\'utilisation).</p><div id="eres">' + extList(ui.eq || 'moto A2') + '</div>' +
        '<div class="sec">Modèles prioritaires</div><div class="chips">' + models.map((m) => '<button class="chip" data-act="extq" data-v="' + esc(m.brand + ' ' + m.name) + '">' + esc(m.brand + ' ' + m.name) + '</button>').join('') + '</div>';
    }
    return head + '<div class="searchbox">' + ic('search') + '<input id="q" type="search" placeholder="Marque, modèle, cylindrée, mot-clé…" value="' + esc(ui.q) + '" aria-label="Rechercher"></div>' +
      '<div class="chips" id="chips">' + chipsHtml() + '</div>' +
      '<div style="display:flex;gap:8px;align-items:center;margin:0 0 10px"><div class="small muted" style="flex:1;padding-left:4px">' + esc(criteriaSummary().slice(0, 4).join(' · ')) + '</div><a class="btn sm ghost" href="#/settings">' + ic('filter') + 'Filtres</a></div>' +
      '<div class="field" style="margin-bottom:10px"><select id="sort" aria-label="Tri">' + SORTS.map((s) => '<option value="' + s[0] + '"' + (ui.sort === s[0] ? ' selected' : '') + '>' + esc(s[1]) + '</option>').join('') + '</select></div>' +
      '<div id="res">' + resultsHtml() + '</div>';
  }
  const chipsHtml = () => QUICK.map(([k, l]) => '<button class="chip ' + ((k === 'all' ? ui.quick.size === 0 : ui.quick.has(k)) ? 'on' : '') + '" data-act="quick" data-v="' + k + '" aria-pressed="' + (k === 'all' ? ui.quick.size === 0 : ui.quick.has(k)) + '">' + esc(l) + '</button>').join('');
  function modelsHtml() {
    const q = A.norm(ui.mq).trim();
    let ms = models.filter((m) => !q || q.split(' ').every((w) => A.norm([m.brand, m.name, m.category, m.cc, m.aliases.join(' ')].join(' ')).includes(w)));
    return ms.length ? '<div class="list">' + ms.map(modelCard).join('') + '</div>' : '<div class="card empty"><h2>Aucun modèle</h2><p>Essayez un autre mot-clé.</p></div>';
  }

  function gallery(l, fallback) {
    const bar = '<div class="bar">' + backBtn(fallback) + '<span class="sp"></span>' + (l ? '<button class="iconbtn" data-act="share" data-k="' + esc(l.key) + '" aria-label="Partager">' + ic('share') + '</button><button class="iconbtn ' + (isFav(l.key) ? 'fav-on' : '') + '" data-act="fav" data-k="' + esc(l.key) + '" aria-label="Favori">' + ic(isFav(l.key) ? 'heart-f' : 'heart') + '</button>' : '') + '</div>';
    if (l && l.photos.length) {
      return '<div class="gal">' + bar + '<div class="track" id="track">' + l.photos.map((p, i) => '<img src="' + esc(p) + '" alt="Photo ' + (i + 1) + ' de ' + esc(l.title) + '" ' + (i ? 'loading="lazy"' : '') + ' decoding="async" referrerpolicy="no-referrer" data-lb="' + i + '" data-img>').join('') + '</div><span class="count" id="gcount">1 / ' + l.photos.length + '</span></div>';
    }
    return '<div class="gal">' + bar + '<div class="track"><div class="none">Photo indisponible<br><span class="small" style="font-weight:400">Aucune photo autorisée fournie par la source</span></div></div></div>';
  }
  const spec = (label, val, sub) => '<div class="spec"><span>' + esc(label) + '</span><b>' + (val == null || val === '' ? UNK : esc(val)) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>';

  function analysisBlock(it) {
    const r = analysisFor(it), col = r.score == null ? 'var(--muted)' : r.score >= 70 ? 'var(--green)' : r.score >= 55 ? 'var(--orange)' : 'var(--red)';
    const li = (a) => a.map((x) => '<li>' + esc(x) + '</li>').join('');
    return '<section class="card"><h2>Analyse experte</h2><div class="score"><div class="ring" style="--p:' + (r.score || 0) + ';--c:' + col + '"><i>' + (r.score == null ? '—' : r.score) + '<small>/100</small></i></div><div><b>Score provisoire</b><div class="small muted">Confiance : <b style="color:var(--text)">' + r.confLabel + '</b> (' + Math.round(r.confidence * 100) + ' % des points évaluables)</div></div></div>' +
      '<p style="margin-top:10px"><b>' + esc(r.verdict) + '</b></p>' +
      (r.missing.length ? '<div class="note info"><span>' + ic('warn') + '</span><span><b>Données manquantes :</b> ' + esc(r.missing.join(', ')) + '. Ces critères ne sont pas notés.</span></div>' : '') +
      '<h3>Détail du score</h3>' + r.criteria.map((c) => '<div class="crit"><div class="h"><span>' + esc(c.label) + '</span><span>' + (c.pts == null ? 'non évaluable' : c.pts.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' / ' + (c.evalMax != null ? 10 : c.max)) + '</span></div>' + (c.pts != null ? '<div class="bar2"><i style="width:' + Math.round(c.pts / (c.evalMax != null ? 10 : c.max) * 100) + '%"></i></div>' : '') + '<div class="small muted">' + esc(c.note) + '</div></div>').join('') +
      (r.pros.length ? '<h3>Points forts</h3><ul class="pl g">' + li(r.pros) + '</ul>' : '') +
      (r.cons.length ? '<h3>Points faibles</h3><ul class="pl o">' + li(r.cons) + '</ul>' : '') +
      (r.risks.length ? '<h3>Signaux de vigilance</h3><ul class="pl r">' + li(r.risks) + '</ul>' : '') +
      '<h3>Questions à poser au vendeur</h3><ul class="pl">' + li(r.questions) + '</ul>' +
      '<h3>Vérifications avant achat</h3><ul class="pl">' + li(r.checks) + '</ul>' +
      '<div class="note"><span>' + ic('warn') + '</span><span>Analyse <b>automatique</b> fondée sur les données affichées et des évaluations éditoriales. Elle ne remplace <b>pas</b> une inspection mécanique réelle par un professionnel.</span></div></section>';
  }

  function viewListing(id) {
    const l = listings.find((x) => x.id === id);
    if (!l) return '<div class="top">' + backBtn('#/explore') + '<h1>Annonce introuvable</h1></div><div class="card empty"><p>Cette annonce n\'est plus présente dans les données (retirée ou jamais importée).</p><a class="btn" href="#/explore">Retour à Explorer</a></div>';
    const m = l.model, st = A.a2Status(l, m), it = { listing: l, model: m };
    const cc = l.cc != null ? l.cc : (m && m.cc);
    const rows = [['Source', l.source], ['Vendeur', l.seller_name || (l.seller_type === 'pro' ? 'Professionnel' : l.seller_type === 'particulier' ? 'Particulier' : null)], ['Ville', l.city], ['Distance', l.distance_km != null ? l.distance_km + ' km' : null], ['Publication', fdate(l.published_at)], ['Découverte', fdate(l.discovered_at)], ['Dernière vérification', fdate(l.last_seen)]];
    const hist = l.price_history.filter((h) => h && isNum(h.price)).slice(-5);
    return gallery(l, '#/explore') +
      '<div><div class="bigprice">' + esc(eur(l.price)) + '</div><h1 style="font-size:20px;letter-spacing:-.02em">' + esc(l.title) + '</h1><div class="muted small">' + esc([l.year != null ? l.year : 'année inconnue', kmf(l.km), l.city || 'ville inconnue'].join(' · ')) + '</div></div>' +
      '<div class="tags" style="margin:10px 0 14px">' + a2Tag(st) + (l.seller_type ? '<span class="tag">' + (l.seller_type === 'pro' ? 'Professionnel' : 'Particulier') + '</span>' : '') + (l.origin === 'manuel' ? '<span class="tag b">Annonce saisie par vous</span>' : l.verified ? '<span class="tag g">' + ic('check') + 'Vérifiée</span>' : '<span class="tag o">Non vérifiée</span>') + '</div>' +
      '<div class="actions" style="margin-bottom:14px">' + (l.url ? '<a class="btn block" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + ic('ext') + 'Voir l\'annonce originale</a>' : '<div class="note"><span>' + ic('warn') + '</span><span>Lien de l\'annonce inconnu : aucun contact n\'est affiché.</span></div>') +
      '<div class="row2"><button class="btn ghost" data-act="cmp" data-k="' + esc(l.key) + '">' + ic('compare') + (cmp.includes(l.key) ? 'Dans le comparateur' : 'Comparer') + '</button><a class="btn ghost" href="#analyse">' + ic('expert') + 'Analyse</a></div></div>' +
      '<p class="small muted" style="margin:-4px 4px 14px">Pour contacter le vendeur, utilisez le canal officiel de l\'annonce originale (aucun téléphone ni adresse n\'est inventé ici).</p>' +
      '<section class="card"><h2>Ce véhicule précis</h2><div class="specs">' + spec('Année', l.year) + spec('Kilométrage', l.km != null ? kmf(l.km) : null) + spec('Prix', l.price != null ? eur(l.price) : null) + spec('Cylindrée', cc ? cc + ' cm³' : null, l.cc ? 'selon l\'annonce' : (m && m.cc ? 'selon le modèle' : '')) + spec('Équipements', l.equipment || null) + spec('Entretien', l.maintenance || null) + '</div>' +
      (hist.length > 1 ? '<h3>Historique de prix</h3>' + hist.map((h) => '<div class="kv"><span>' + esc(fdate(h.date) || '') + '</span><span>' + esc(eur(h.price)) + '</span></div>').join('') : '') + '</section>' +
      (m ? '<section class="card"><h2>Caractéristiques du modèle <span class="tag">' + esc(m.brand + ' ' + m.name) + '</span></h2><div class="note info"><span>' + ic('warn') + '</span><span>Données <b>générales du modèle</b> (valeurs constructeur arrondies, à confirmer), pas mesurées sur ce véhicule.</span></div><div class="specs">' + specsModel(m) + '</div><a class="btn sm ghost" style="margin-top:12px" href="#/model/' + esc(m.id) + '">Voir la fiche modèle</a></section>' : '<div class="note"><span>' + ic('warn') + '</span><span>Modèle non reconnu dans le catalogue : caractéristiques techniques inconnues.</span></div>') +
      (l.description ? '<section class="card"><h2>Description du vendeur</h2><p style="white-space:pre-wrap;font-size:14.5px">' + esc(l.description) + '</p></section>' : '') +
      '<section class="card"><h2>Informations</h2>' + rows.map((r) => '<div class="kv"><span>' + esc(r[0]) + '</span><span>' + esc(r[1] || UNK) + '</span></div>').join('') + '</section>' +
      '<div id="analyse">' + analysisBlock(it) + '</div>' +
      (l.origin === 'manuel' ? '<button class="btn block ghost" data-act="delmanual" data-id="' + esc(l.id) + '">Supprimer cette annonce saisie</button>' : '');
  }
  function specsModel(m) {
    return spec('Cylindrée', m.cc ? m.cc + ' cm³' : null) + spec('Puissance', m.kw ? m.kw + ' kW (' + Math.round(m.kw * 1.36) + ' ch)' : null) + spec('Poids', m.weight ? m.weight + ' kg' : null, m.weight ? 'ordre de grandeur' : '') + spec('Hauteur de selle', m.seat ? m.seat + ' mm' : null) + spec('Consommation', m.fuel ? m.fuel + ' L/100' : null) + spec('Entretien estimé', m.maint ? '≈ ' + m.maint + ' €/an' : null, m.maint ? 'estimation éditoriale' : '') + spec('Catégorie', m.category) + spec('Pièces', m.parts ? m.parts + '/5' : null, 'disponibilité (éditorial)');
  }

  function viewModel(id) {
    const m = models.find((x) => x.id === id); if (!m) return '<div class="top">' + backBtn('#/explore') + '<h1>Modèle introuvable</h1></div>';
    const k = 'm:' + m.id, own = listings.filter((l) => l.model && l.model.id === m.id), st = A.a2Status(null, m);
    return '<div class="top">' + backBtn('#/explore?tab=models') + '<h1>' + esc(m.brand + ' ' + m.name) + '</h1><button class="iconbtn ' + (isFav(k) ? 'fav-on' : '') + '" data-act="fav" data-k="' + esc(k) + '" aria-label="Favori">' + ic(isFav(k) ? 'heart-f' : 'heart') + '</button></div>' +
      '<div class="tags" style="margin-bottom:12px">' + a2Tag(st) + '<span class="tag">' + esc(m.category) + '</span></div>' +
      '<div class="actions" style="margin-bottom:14px"><button class="btn ghost" data-act="cmp" data-k="' + esc(k) + '">' + ic('compare') + (cmp.includes(k) ? 'Dans le comparateur' : 'Ajouter au comparateur') + '</button></div>' +
      '<section class="card"><h2>Caractéristiques du modèle</h2><div class="note info"><span>' + ic('warn') + '</span><span>Valeurs constructeur arrondies, à confirmer sur la fiche officielle. « Inconnu » = non renseigné.</span></div><div class="specs">' + specsModel(m) + '</div></section>' +
      '<section class="card"><h2>Annonces de ce modèle</h2>' + (own.length ? '<div class="list">' + own.map(listingCard).join('') + '</div>' : '<p class="muted small">Aucune annonce de ce modèle dans les données.</p>') + '</section>' +
      '<div class="sec">Chercher sur les plateformes</div>' + extList(m.brand + ' ' + m.name) +
      '<a class="btn block ghost" style="margin-top:12px" href="#/add?model=' + esc(m.id) + '">' + ic('plus') + 'Ajouter une annonce de ce modèle</a>' +
      '<div style="margin-top:14px">' + analysisBlock({ listing: null, model: m }) + '</div>';
  }

  function viewCompare() {
    const its = cmp.map(resolve).filter(Boolean);
    if (its.length !== cmp.length) { cmp = its.map((x) => x.key); store.set('cmp', cmp); updateBadges(); }
    const head = '<div class="top">' + backBtn('#/') + '<h1>Comparer</h1></div>';
    if (its.length < 2) return head + '<div class="card empty"><h2>' + (its.length ? 'Ajoutez au moins un second élément' : 'Rien à comparer pour l\'instant') + '</h2><p>Ajoutez de 2 à 4 annonces ou modèles depuis leur fiche ou vos favoris. Vous pouvez comparer des modèles même sans annonce.</p><a class="btn" href="#/explore">Choisir des motos</a></div>' + (its.length ? '<div class="list">' + its.map((x) => x.listing ? listingCard(x.listing) : modelCard(x.model)).join('') + '</div>' : '');
    const an = its.map((x) => analysisFor(x));
    const best = (vals, dir) => { const v = vals.filter(isNum); if (v.length < 2) return -1; const t = dir === 'min' ? Math.min(...v) : Math.max(...v); return vals.findIndex((x) => x === t); };
    const row = (label, vals, dir, fmt) => { const bi = dir ? best(vals, dir) : -1; return '<tr><td>' + esc(label) + '</td>' + vals.map((v, i) => '<td class="' + (i === bi ? 'best' : '') + '">' + (v == null || v === '' ? UNK : esc(fmt ? fmt(v) : v)) + '</td>').join('') + '</tr>'; };
    const M = its.map((x) => x.model || {}), L = its.map((x) => x.listing || {});
    const cc = its.map((x, i) => L[i].cc != null ? L[i].cc : M[i].cc);
    const kw = its.map((x, i) => L[i].kw != null ? L[i].kw : M[i].kw);
    const t = '<div class="cmpwrap"><table class="cmp"><thead><tr><td></td>' + its.map((x) => '<td class="cmph">' + (x.listing ? photoBox(x.listing) : '<div class="ph none">Modèle</div>') + '<b>' + esc(itemTitle(x)) + '</b><button data-act="cmp" data-k="' + esc(x.key) + '" aria-label="Retirer">' + ic('x') + '</button></td>').join('') + '</tr></thead><tbody>' +
      row('Prix', L.map((l) => l.price), 'min', eur) + row('Année', L.map((l) => l.year), 'max') + row('Kilométrage', L.map((l) => l.km), 'min', kmf) +
      row('Cylindrée', cc, null, (v) => v + ' cm³') + row('Puissance', kw, 'max', (v) => v + ' kW') + row('Poids', M.map((m) => m.weight), 'min', (v) => v + ' kg') +
      '<tr><td>Permis A2</td>' + an.map((a) => '<td>' + esc(a.a2.label) + '</td>').join('') + '</tr>' +
      row('Consommation', M.map((m) => m.fuel), 'min', (v) => v + ' L/100') + row('Entretien /an', M.map((m) => m.maint), 'min', (v) => '≈ ' + v + ' €') +
      '<tr><td>Score expert</td>' + an.map((a, i) => '<td class="' + (i === best(an.map((x) => x.score), 'max') ? 'best' : '') + '"><b>' + (a.score == null ? UNK : a.score + '/100') + '</b><div class="small muted">confiance ' + a.confLabel + '</div></td>').join('') + '</tr>' +
      '<tr><td>Avantages</td>' + an.map((a) => '<td>' + (a.pros.slice(0, 3).map((x) => '• ' + esc(x)).join('<br>') || UNK) + '</td>').join('') + '</tr>' +
      '<tr><td>Inconvénients</td>' + an.map((a) => '<td>' + (a.cons.slice(0, 3).map((x) => '• ' + esc(x)).join('<br>') || UNK) + '</td>').join('') + '</tr>' +
      '</tbody></table></div>';
    // recommandation prudente
    const scored = an.map((a, i) => ({ a, i })).filter((x) => x.a.score != null).sort((p, q) => q.a.score - p.a.score);
    let reco;
    if (scored.length < 2) reco = 'Données insuffisantes pour désigner une meilleure correspondance.';
    else {
      const w = scored[0], r = scored[1], diff = w.a.score - r.a.score, lowConf = Math.min(w.a.confidence, r.a.confidence) < 0.5;
      reco = '<b>' + esc(itemTitle(its[w.i])) + '</b> arrive en tête avec ' + w.a.score + '/100 (confiance ' + w.a.confLabel + '), devant ' + esc(itemTitle(its[r.i])) + ' (' + r.a.score + '/100). ' +
        (diff < 5 ? 'L\'écart est faible : les deux se valent sur les données connues. ' : '') + (lowConf ? 'Attention : la confiance est faible sur au moins un élément, ce classement est provisoire. ' : '') +
        'Atouts : ' + esc((w.a.pros.slice(0, 2).map((x) => x.replace(/\.$/, '')).join(' ; ')) || 'aucun point fort identifié') + '.';
    }
    return head + t + '<section class="card" style="margin-top:12px"><h2>Quelle moto correspond le mieux à mes critères ?</h2><p style="font-size:15px">' + reco + '</p><p class="small muted" style="margin-top:8px">Le classement n\'utilise que les données affichées ; les critères inconnus ne sont pas notés. Il ne remplace pas une inspection.</p></section>' +
      '<button class="btn block ghost" data-act="clearcmp">Vider le comparateur</button>';
  }

  function viewFavs() {
    const head = '<div class="top">' + backBtn('#/') + '<h1>Favoris</h1></div>';
    if (!favs.length) return head + '<div class="card empty"><h2>Aucun favori</h2><p>Touchez le cœur sur une annonce ou un modèle pour l\'enregistrer. Vos favoris restent sur cet appareil.</p><a class="btn" href="#/explore">Explorer</a></div>';
    return head + '<div class="small muted" style="margin:0 4px 10px">' + favs.length + ' enregistré(s) sur cet appareil</div><div class="list">' + favs.map((f) => {
      const it = resolve(f.key);
      if (it) return (it.listing ? listingCard(it.listing) : modelCard(it.model)) + (it.listing ? '<div class="small muted" style="margin:-6px 6px 4px">Dernière vérification : ' + esc(fdate(it.listing.last_seen) || 'jamais vérifiée automatiquement') + '</div>' : '');
      const s = f.snap || {};
      return '<article class="card" style="margin:0"><div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(s.title || 'Annonce') + '</b><button class="iconbtn fav-on" data-act="fav" data-k="' + esc(f.key) + '" aria-label="Retirer">' + ic('heart-f') + '</button></div>' +
        '<div class="small muted">' + esc([isNum(s.price) ? eur(s.price) : null, s.year, isNum(s.km) ? kmf(s.km) : null].filter(Boolean).join(' · ')) + '</div>' +
        '<div class="tags" style="margin:8px 0"><span class="tag o">Plus présente dans les données</span></div>' + (safeUrl(s.url) ? '<a class="btn sm ghost" href="' + esc(safeUrl(s.url)) + '" target="_blank" rel="noopener noreferrer">' + ic('ext') + 'Ouvrir l\'annonce d\'origine</a>' : '') + '</article>';
    }).join('') + '</div>' + (favs.filter((f) => resolve(f.key)).length >= 2 ? '<button class="btn block ghost" style="margin-top:12px" data-act="favcmp">' + ic('compare') + 'Comparer mes favoris (4 max)</button>' : '');
  }

  function viewSettings() {
    const s = settings, sw = (id, label, v) => '<label class="switch"><span>' + esc(label) + '</span><input type="checkbox" id="' + id + '" ' + (v ? 'checked' : '') + '></label>';
    const brands = [...new Set(models.map((m) => m.brand))];
    return '<div class="top">' + backBtn('#/') + '<h1>Réglages</h1></div>' +
      '<section class="card"><h2>Localisation</h2><div class="row2"><div class="field"><label for="s-city">Ville</label><input type="text" id="s-city" value="' + esc(s.city) + '"></div><div class="field"><label for="s-pc">Code postal</label><input type="text" id="s-pc" inputmode="numeric" value="' + esc(s.postcode) + '"></div></div>' +
      '<div class="field"><label for="s-rad">Rayon (km)</label><input type="number" id="s-rad" inputmode="numeric" min="1" max="500" value="' + s.radius + '"></div><button class="btn sm ghost" data-act="geo">Localiser depuis le code postal</button><p class="small muted" id="geo-msg" style="margin-top:6px">Position utilisée pour la distance : ' + s.lat.toFixed(3) + ', ' + s.lng.toFixed(3) + '</p></section>' +
      '<section class="card"><h2>Critères</h2><div class="row2"><div class="field"><label for="s-bud">Budget max (€)</label><input type="number" id="s-bud" inputmode="numeric" value="' + s.budget + '"></div><div class="field"><label for="s-yr">Année min</label><input type="number" id="s-yr" inputmode="numeric" value="' + s.yearMin + '"></div></div>' +
      '<div class="field"><label for="s-km">Kilométrage max</label><input type="number" id="s-km" inputmode="numeric" value="' + s.kmMax + '"></div>' +
      '<div class="field"><label for="s-sel">Vendeurs</label><select id="s-sel"><option value="pro"' + (s.seller === 'pro' ? ' selected' : '') + '>Professionnels uniquement</option><option value="all"' + (s.seller === 'all' ? ' selected' : '') + '>Professionnels et particuliers</option><option value="private"' + (s.seller === 'private' ? ' selected' : '') + '>Particuliers uniquement</option></select></div>' +
      sw('s-a2', 'Permis A2 uniquement (exclut les motos non A2 connues)', s.a2Only) + sw('s-125', 'Exclure les 125 cm³', s.exclude125) + sw('s-strict', 'Mode strict : masquer les annonces dont une donnée filtrée est inconnue', s.strict) + '</section>' +
      '<section class="card"><h2>Catégories</h2><div class="pillsel">' + Object.entries(CAT).map(([k, v]) => '<button class="chip ' + (s.categories.includes(k) ? 'on' : '') + '" data-act="cat" data-v="' + k + '" aria-pressed="' + s.categories.includes(k) + '">' + v + '</button>').join('') + '</div>' +
      '<h3>Marques favorites</h3><div class="pillsel">' + brands.map((b) => '<button class="chip ' + (s.favBrands.includes(b) ? 'on' : '') + '" data-act="brand" data-v="' + esc(b) + '" aria-pressed="' + s.favBrands.includes(b) + '">' + esc(b) + '</button>').join('') + '</div></section>' +
      '<section class="card"><h2>Apparence</h2><div class="seg" style="margin:0"><button class="' + (s.theme !== 'dark' ? 'on' : '') + '" data-act="settheme" data-v="light">Clair</button><button class="' + (s.theme === 'dark' ? 'on' : '') + '" data-act="settheme" data-v="dark">Sombre</button></div></section>' +
      '<section class="card"><h2>Sources et données</h2>' + sourcesHtml() + '</section>' +
      '<section class="card"><h2>Données locales</h2><p class="small muted">Réglages, favoris, comparateur et annonces saisies sont stockés uniquement dans ce navigateur. Aucun compte, aucun suivi.</p><div class="actions" style="margin-top:10px"><button class="btn ghost" data-act="export">Exporter mes données</button><button class="btn ghost" data-act="resetall" style="color:var(--red)">Tout effacer</button></div></section>' +
      '<p class="small muted" style="text-align:center">Vue 3D : indisponible (aucun modèle 3D autorisé et fidèle aux versions exactes).<br>MOTO SCOUT · gratuit · sans abonnement</p>';
  }
  function sourcesHtml() {
    const st = { no_source_configured: 'Aucune source configurée', ok: 'Source(s) active(s)', empty: 'Source configurée mais 0 annonce récupérée', error: 'Erreur de collecte', loading: 'Chargement', unavailable: 'Données indisponibles' }[feed.status] || feed.status;
    let h = '<div class="kv"><span>Statut</span><span>' + esc(st) + '</span></div><div class="kv"><span>Dernière synchronisation</span><span>' + esc(fdate(feed.updated_at) || 'Jamais') + '</span></div><div class="kv"><span>Annonces importées</span><span>' + (feed.items || []).length + '</span></div><div class="kv"><span>Annonces saisies par vous</span><span>' + manual.length + '</span></div>';
    (feed.sources || []).forEach((s) => { h += '<div class="kv"><span>' + esc(s.name || s.id) + '</span><span>' + esc(s.error ? 'Erreur : ' + s.error : (s.count != null ? s.count + ' annonce(s)' : '—')) + '</span></div>'; });
    return h + '<div class="note info"><span>' + ic('warn') + '</span><span>Leboncoin interdit l\'accès automatisé sans autorisation et La Centrale bloque ses pages moto aux robots : MOTO SCOUT ne les extrait pas et propose des liens de recherche. Les annonces importables viennent uniquement de flux autorisés ou de votre saisie.</span></div>';
  }

  function viewAdd(params) {
    const pm = models.find((x) => x.id === params.get('model'));
    const f = (id, label, type, ph, extra) => '<div class="field"><label for="' + id + '">' + label + '</label><input id="' + id + '" type="' + type + '" placeholder="' + esc(ph || '') + '" ' + (extra || '') + '></div>';
    return '<div class="top">' + backBtn('#/explore') + '<h1>Ajouter une annonce</h1></div>' +
      '<div class="note info"><span>' + ic('warn') + '</span><span>Vous avez repéré une annonce réelle ? Saisissez ce que vous voyez : MOTO SCOUT l\'analyse et la compare. Laissez vide ce que vous ne savez pas : ce sera « inconnu ».</span></div>' +
      '<form id="addform" class="card" autocomplete="off" novalidate>' + f('a-url', 'Lien de l\'annonce (https)', 'url', 'https://…') + f('a-title', 'Titre / modèle *', 'text', 'ex. Honda CB500X 2022', pm ? 'value="' + esc(pm.brand + ' ' + pm.name) + '"' : '') +
      '<div class="row2">' + f('a-price', 'Prix (€)', 'number', '', 'inputmode="numeric"') + f('a-year', 'Année', 'number', '', 'inputmode="numeric"') + '</div>' +
      '<div class="row2">' + f('a-km', 'Kilométrage', 'number', '', 'inputmode="numeric"') + f('a-city', 'Ville', 'text', '') + '</div>' +
      '<div class="row2"><div class="field"><label for="a-sell">Vendeur</label><select id="a-sell"><option value="">Inconnu</option><option value="pro">Professionnel</option><option value="particulier">Particulier</option></select></div>' + f('a-sname', 'Nom du pro', 'text', '') + '</div>' +
      '<div class="field"><label for="a-a2">Compatible A2 ?</label><select id="a-a2"><option value="">Inconnu / à vérifier</option><option value="yes">Oui, indiqué dans l\'annonce</option><option value="no">Non</option></select></div>' +
      '<div class="field"><label for="a-photo">Lien d\'une photo (https, facultatif)</label><input id="a-photo" type="url" placeholder="https://…"><div class="small muted" style="margin-top:4px">N\'ajoutez que des photos que vous avez le droit d\'afficher ; sinon laissez vide.</div></div>' +
      '<div class="field"><label for="a-desc">Description (facultatif)</label><textarea id="a-desc" placeholder="Copiez la description : carnet, factures, entretien… (améliore l\'analyse)"></textarea></div>' +
      '<p class="small muted" id="a-err" style="color:var(--red);min-height:1.2em"></p><button class="btn block" type="submit">Enregistrer l\'annonce</button></form>';
  }
  function submitAdd() {
    const v = (id) => $('#' + id).value.trim(), err = (m) => { $('#a-err').textContent = m; };
    if (!v('a-title')) return err('Le titre / modèle est obligatoire.');
    if (v('a-url') && !safeUrl(v('a-url'))) return err('Le lien doit commencer par https://');
    if (v('a-photo') && !safeUrl(v('a-photo'))) return err('Le lien de photo doit commencer par https://');
    const y = num(v('a-year')); if (y != null && (y < 1990 || y > new Date().getFullYear() + 1)) return err('Année invalide.');
    const raw = { id: 'm' + Date.now().toString(36), title: v('a-title').slice(0, 180), url: safeUrl(v('a-url')), price: num(v('a-price')), year: y, km: num(v('a-km')), city: v('a-city') || null, seller_type: v('a-sell'), seller_name: v('a-sname') || null, a2: v('a-a2') === 'yes' ? true : v('a-a2') === 'no' ? false : null, photos: v('a-photo') ? [safeUrl(v('a-photo'))] : [], description: v('a-desc'), discovered_at: new Date().toISOString(), source: safeUrl(v('a-url')) ? new URL(safeUrl(v('a-url'))).hostname : 'Saisie manuelle' };
    manual.push(raw); store.set('manual', manual); rebuild(); analysisCache.clear(); toast('Annonce enregistrée'); location.hash = '#/listing/' + encodeURIComponent(raw.id);
  }

  /* ---------- Routeur ---------- */
  const view = $('#view'); const scrollPos = new Map(); let curHash = null; let depth = 0;
  function render() {
    if (curHash != null) scrollPos.set(curHash, window.scrollY);
    const raw = location.hash || '#/'; curHash = raw;
    const [pathRaw, qs] = raw.slice(1).split('?'); const params = new URLSearchParams(qs || '');
    const parts = pathRaw.split('/').filter(Boolean); const r = parts[0] || 'home';
    const dec = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
    let html, tab = r;
    try {
      if (loadError) html = '<div class="card empty"><h2>Chargement impossible</h2><p>Les données du site n\'ont pas pu être chargées. Vérifiez votre connexion puis réessayez.</p><button class="btn" data-act="reload">Réessayer</button></div>';
      else if (r === 'home') html = viewHome();
      else if (r === 'explore') html = viewExplore(params);
      else if (r === 'listing') { html = viewListing(dec(parts[1] || '')); tab = 'explore'; }
      else if (r === 'model') { html = viewModel(parts[1]); tab = 'explore'; }
      else if (r === 'compare') html = viewCompare();
      else if (r === 'favs') html = viewFavs();
      else if (r === 'settings') html = viewSettings();
      else if (r === 'add') { html = viewAdd(params); tab = 'explore'; }
      else { html = viewHome(); tab = 'home'; }
    } catch (e) { console.error(e); html = '<div class="card empty"><h2>Une erreur est survenue</h2><p>Retournez à l\'accueil et réessayez.</p><a class="btn" href="#/">Accueil</a></div>'; }
    view.innerHTML = html;
    $$('.tabbar a').forEach((a) => { const on = a.dataset.tab === (tab === 'home' ? 'home' : tab); a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    updateBadges(); bindView();
    const keep = ['explore', 'favs'].includes(r) && scrollPos.has(raw);
    window.scrollTo(0, keep ? scrollPos.get(raw) : 0);
    if (r === 'add') { const f = $('#addform'); if (f) f.addEventListener('submit', (e) => { e.preventDefault(); submitAdd(); }); }
  }
  function bindView() {
    $$('img[data-img]', view).forEach((im) => im.addEventListener('error', () => { const p = im.closest('.ph, .track'); if (im.closest('.ph')) { p.className = 'ph none'; p.textContent = 'Photo indisponible'; } else { im.replaceWith(Object.assign(document.createElement('div'), { className: 'none', textContent: 'Photo indisponible' })); } }, { once: true }));
    const q = $('#q'); if (q) q.addEventListener('input', debounce(() => { ui.q = q.value; const r = $('#res'); if (r) r.innerHTML = resultsHtml(); }, 150));
    const mq = $('#mq'); if (mq) mq.addEventListener('input', debounce(() => { ui.mq = mq.value; const r = $('#mres'); if (r) r.innerHTML = modelsHtml(); }, 150));
    const eq = $('#eq'); if (eq) eq.addEventListener('input', debounce(() => { ui.eq = eq.value; const r = $('#eres'); if (r) r.innerHTML = extList(ui.eq || 'moto A2'); }, 250));
    const so = $('#sort'); if (so) so.addEventListener('change', () => { ui.sort = so.value; $('#res').innerHTML = resultsHtml(); });
    const tr = $('#track'); if (tr) tr.addEventListener('scroll', () => { const i = Math.round(tr.scrollLeft / tr.clientWidth) + 1; const c = $('#gcount'); if (c) c.textContent = i + ' / ' + tr.children.length; }, { passive: true });
    // réglages : enregistrement immédiat
    const bind = (id, fn) => { const e = $('#' + id); if (e) e.addEventListener('change', () => { fn(e); saveSettings(); analysisCache.clear(); toast('Enregistré'); }); };
    bind('s-city', (e) => { settings.city = e.value.trim().slice(0, 80) || DEF.city; }); bind('s-pc', (e) => { settings.postcode = e.value.trim().slice(0, 10); });
    bind('s-rad', (e) => { settings.radius = Math.max(1, Math.min(500, num(e.value) || DEF.radius)); }); bind('s-bud', (e) => { settings.budget = num(e.value) || DEF.budget; });
    bind('s-yr', (e) => { settings.yearMin = num(e.value) || DEF.yearMin; }); bind('s-km', (e) => { settings.kmMax = num(e.value) || DEF.kmMax; });
    bind('s-sel', (e) => { settings.seller = e.value; ui.quick = null; }); bind('s-a2', (e) => { settings.a2Only = e.checked; }); bind('s-125', (e) => { settings.exclude125 = e.checked; }); bind('s-strict', (e) => { settings.strict = e.checked; });
  }
  const debounce = (fn, ms) => { let t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; };

  async function geocode() {
    const msg = $('#geo-msg'); const pc = ($('#s-pc').value || '').trim();
    if (!/^\d{5}$/.test(pc)) { msg.textContent = 'Saisissez un code postal à 5 chiffres.'; return; }
    msg.textContent = 'Recherche en cours…';
    try {
      const r = await fetch('https://api-adresse.data.gouv.fr/search/?type=municipality&limit=1&q=' + encodeURIComponent(($('#s-city').value || '') + ' ' + pc) + '&postcode=' + pc);
      const j = await r.json(); const f = j.features && j.features[0];
      if (!f) { msg.textContent = 'Position introuvable : la position précédente est conservée.'; return; }
      settings.lng = f.geometry.coordinates[0]; settings.lat = f.geometry.coordinates[1]; settings.postcode = pc; settings.city = f.properties.city || settings.city; saveSettings(); rebuild(); analysisCache.clear();
      msg.textContent = 'Position enregistrée : ' + settings.city + ' (' + settings.lat.toFixed(3) + ', ' + settings.lng.toFixed(3) + ')';
    } catch (e) { msg.textContent = 'Service de localisation indisponible : la position précédente est conservée.'; }
  }

  /* ---------- Événements globaux ---------- */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act]');
    if (t) {
      const a = t.dataset.act, k = t.dataset.k;
      if (a === 'fav') { e.preventDefault(); e.stopPropagation(); toggleFav(k); if (['favs', 'explore'].some((x) => location.hash.includes(x)) || location.hash.includes('listing') || location.hash.includes('model')) { const y = window.scrollY; render(); window.scrollTo(0, y); } return; }
      if (a === 'cmp') { toggleCmp(k); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
      if (a === 'back') { if (depth > 0) history.back(); else location.hash = t.dataset.fb || '#/'; return; }
      if (a === 'theme') { settings.theme = settings.theme === 'dark' ? 'light' : 'dark'; saveSettings(); applyTheme(); return; }
      if (a === 'settheme') { settings.theme = t.dataset.v; saveSettings(); applyTheme(); render(); return; }
      if (a === 'viewmode') { ui.view = ui.view === 'grid' ? 'list' : 'grid'; render(); return; }
      if (a === 'tab') { ui.tab = t.dataset.v; render(); return; }
      if (a === 'extq') { ui.eq = t.dataset.v; render(); return; }
      if (a === 'quick') { const v = t.dataset.v; if (v === 'all') ui.quick = new Set(); else { if (ui.quick.has(v)) ui.quick.delete(v); else { ui.quick.add(v); if (v === 'pro') ui.quick.delete('private'); if (v === 'private') ui.quick.delete('pro'); } } $('#chips').innerHTML = chipsHtml(); $('#res').innerHTML = resultsHtml(); return; }
      if (a === 'cat') { const v = t.dataset.v, c = settings.categories; settings.categories = c.includes(v) ? c.filter((x) => x !== v) : [...c, v]; saveSettings(); render(); return; }
      if (a === 'brand') { const v = t.dataset.v, c = settings.favBrands; settings.favBrands = c.includes(v) ? c.filter((x) => x !== v) : [...c, v]; saveSettings(); render(); return; }
      if (a === 'geo') { geocode(); return; }
      if (a === 'clearcmp') { cmp = []; store.set('cmp', cmp); render(); return; }
      if (a === 'favcmp') { cmp = favs.map((f) => f.key).filter((k2) => resolve(k2)).slice(0, 4); store.set('cmp', cmp); location.hash = '#/compare'; return; }
      if (a === 'delmanual') { if (confirm('Supprimer cette annonce saisie ?')) { manual = manual.filter((x) => x.id !== t.dataset.id); store.set('manual', manual); rebuild(); analysisCache.clear(); location.hash = '#/explore'; } return; }
      if (a === 'export') { const blob = new Blob([JSON.stringify({ settings, favs, cmp, manual }, null, 1)], { type: 'application/json' }); const u = URL.createObjectURL(blob); const an = document.createElement('a'); an.href = u; an.download = 'moto-scout-donnees.json'; an.click(); setTimeout(() => URL.revokeObjectURL(u), 2000); return; }
      if (a === 'resetall') { if (confirm('Effacer réglages, favoris, comparateur et annonces saisies ?')) { ['settings', 'favs', 'cmp', 'manual'].forEach((x) => { try { localStorage.removeItem('ms.' + x); } catch (er) { /* noop */ } }); location.hash = '#/'; location.reload(); } return; }
      if (a === 'reload') { location.reload(); return; }
      if (a === 'share') { const l = listings.find((x) => x.key === k); const url = (l && l.url) || location.href; const data = { title: l ? l.title : 'MOTO SCOUT', url }; if (navigator.share) navigator.share(data).catch(() => { }); else if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('Lien copié'), () => toast('Copie impossible')); else toast('Partage indisponible'); return; }
    }
    const lb = e.target.closest('[data-lb]');
    if (lb) { const l = listings.find((x) => 'l:' + x.id === (resolveCurrentKey())); if (l) openLightbox(l.photos, Number(lb.dataset.lb)); return; }
    const go = e.target.closest('[data-go]'); if (go && !e.target.closest('a,button')) { location.hash = go.dataset.go; }
  });
  document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-go]')) { e.preventDefault(); location.hash = e.target.dataset.go; } if (e.key === 'Escape') closeLightbox(); });
  const resolveCurrentKey = () => { const m = (location.hash || '').match(/^#\/listing\/([^?]+)/); if (!m) return ''; try { return 'l:' + decodeURIComponent(m[1]); } catch (e) { return ''; } };
  // lien d'ancre interne « #analyse » : défilement sans changer de route
  document.addEventListener('click', (e) => { const a = e.target.closest('a[href="#analyse"]'); if (a) { e.preventDefault(); const t = $('#analyse'); if (t) t.scrollIntoView({ behavior: 'smooth' }); } });

  function openLightbox(photos, i) {
    const lb = $('#lightbox'); lb.innerHTML = '<div class="track" id="ltrack">' + photos.map((p) => '<img src="' + esc(p) + '" alt="" referrerpolicy="no-referrer">').join('') + '</div><button id="lbclose" aria-label="Fermer">' + ic('x') + '</button><div class="cnt" id="lcnt">' + (i + 1) + ' / ' + photos.length + '</div>';
    lb.hidden = false; const tr = $('#ltrack'); tr.scrollLeft = i * tr.clientWidth;
    tr.addEventListener('scroll', () => { $('#lcnt').textContent = Math.round(tr.scrollLeft / tr.clientWidth) + 1 + ' / ' + photos.length; }, { passive: true });
    $('#lbclose').addEventListener('click', closeLightbox); document.body.style.overflow = 'hidden';
  }
  function closeLightbox() { const lb = $('#lightbox'); if (!lb.hidden) { lb.hidden = true; lb.innerHTML = ''; document.body.style.overflow = ''; } }

  let popped = false;
  window.addEventListener('popstate', () => { popped = true; });
  window.addEventListener('hashchange', () => { if (popped) { depth = Math.max(0, depth - 1); popped = false; } else depth++; closeLightbox(); render(); });

  /* ---------- Démarrage ---------- */
  applyTheme();
  view.innerHTML = '<div class="list"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>';
  loadData().then(() => { render(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
})();
