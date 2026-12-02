/* MOTO SCOUT — moteur d'analyse (fonctions pures, testables sous Node).
   Principe : un critère sans donnée est « non évaluable » et n'est jamais noté arbitrairement.
   Le score est ramené aux seules données évaluables et accompagné d'un niveau de confiance. */
(function (root) {
  'use strict';
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const median = (arr) => { const s = [...arr].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
  const isNum = (x) => typeof x === 'number' && isFinite(x);

  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ');

  function matchModel(text, models) {
    const t = ' ' + norm(text) + ' ';
    let best = null, len = 0;
    for (const m of models) {
      for (const a of m.aliases || []) {
        const na = norm(a);
        if (na.length > len && t.includes(na)) { best = m; len = na.length; }
      }
    }
    return best;
  }

  /* A2 : puissance <= 35 kW, rapport puissance/poids <= 0,2 kW/kg (poids à vide), et — pour une moto bridée — moto d'origine > 2x la puissance limitée (non vérifiable ici). */
  function a2Status(listing, model) {
    if (listing && listing.a2 === true) return { code: 'confirmed', label: 'A2 confirmé par la source', ok: true };
    if (listing && listing.a2 === false) return { code: 'no', label: 'Non A2 selon la source', ok: false };
    const kw = (listing && isNum(listing.kw)) ? listing.kw : (model && model.kw);
    const w = model && model.weight;
    if (isNum(kw) && kw > 35) return { code: 'no', label: 'Puissance > 35 kW : non A2 sans bridage', ok: false };
    if (isNum(kw) && isNum(w)) {
      const ratio = kw / w;
      if (ratio <= 0.2) return { code: 'computed', label: 'A2 probable (35 kW max, ' + ratio.toFixed(3).replace('.', ',') + ' kW/kg)', ok: true };
      return { code: 'no', label: 'Rapport puissance/poids > 0,2 kW/kg', ok: false };
    }
    return { code: 'unknown', label: 'A2 à vérifier sur la carte grise', ok: null };
  }

  function matchesCriteria(l, s) {
    const out = { fails: [], unknown: [], passes: [] };
    const test = (key, label, val, okFn) => {
      if (val == null) out.unknown.push(label); else if (okFn(val)) out.passes.push(label); else out.fails.push(label);
    };
    test('price', 'prix', l.price, (v) => v <= s.budget);
    test('year', 'année', l.year, (v) => v >= s.yearMin);
    test('km', 'kilométrage', l.km, (v) => v <= s.kmMax);
    test('dist', 'distance', l.distance_km, (v) => v <= s.radius);
    return out;
  }

  const KW = {
    carnet: /carnet|livret/, factures: /factur/, revision: /r[ée]vision|entretien|vidange/, garantie: /garantie/, main: /premi[èe]re main|1[èe]re main|1 ?main|un seul propri/,
    sinistre: /accident|sinistre|chute|tomb[ée]|[ée]pave|\bvge\b|vir/, neuf: /pneus? neufs?|chaine neuve|kit chaine|plaquettes neuves/
  };

  function analyze(item, ctx) {
    // item: { listing|null, model|null }, ctx: { settings, listings (autres annonces), year }
    const l = item.listing || null, m = item.model || null, s = ctx.settings, year = ctx.year || new Date().getFullYear();
    const crit = [];
    const missing = [];
    const pros = [], cons = [], risks = [], questions = [], checks = [];

    // 1) Prix & valeur (25)
    let c = { key: 'price', label: 'Prix et valeur', max: 25, pts: null, note: '' };
    if (!l || !isNum(l.price)) { c.note = 'Prix inconnu : non évaluable.'; missing.push('prix'); }
    else {
      const comps = (ctx.listings || []).filter((x) => x !== l && x.model && m && x.model.id === m.id && isNum(x.price));
      if (comps.length >= 4) {
        const med = median(comps.map((x) => x.price)); const ratio = l.price / med;
        c.pts = Math.round(25 * clamp(1 - (ratio - 0.85) / 0.30 * 0.68, 0.32, 1) * 10) / 10;
        c.note = 'Comparé à la médiane de ' + comps.length + ' annonces du même modèle (' + Math.round(med) + ' €) : ' + Math.round((ratio - 1) * 100) + ' %.';
        c.ratio = ratio;
      } else {
        c.note = 'Moins de 4 annonces comparables dans les données : valeur de marché non évaluable.';
        missing.push('comparaison de marché');
      }
      if (l.price > s.budget) { cons.push('Prix au-dessus de votre budget (' + s.budget + ' €).'); } else pros.push('Dans votre budget.');
    }
    crit.push(c);

    // 2) Fiabilité du modèle (20)
    c = { key: 'rel', label: 'Fiabilité du modèle', max: 20, pts: null, note: '' };
    if (m && isNum(m.rel)) { c.pts = m.rel * 4; c.note = 'Évaluation éditoriale ' + m.rel + '/5 (jugement, pas une mesure).'; if (m.rel >= 5) pros.push('Modèle réputé très fiable.'); if (m.rel <= 3) risks.push('Fiabilité/recul limités sur ce modèle : contrôle approfondi conseillé.'); }
    else { c.note = 'Modèle non identifié.'; missing.push('modèle identifié'); }
    crit.push(c);

    // 3) Année & km (15)
    c = { key: 'agekm', label: 'Année et kilométrage', max: 15, pts: null, note: '' };
    const parts = [];
    if (l && isNum(l.year)) { const age = Math.max(0, year - l.year); parts.push(clamp(1 - age / 10, 0, 1)); } else missing.push('année');
    if (l && isNum(l.km)) parts.push(clamp(1 - l.km / 30000, 0, 1)); else missing.push('kilométrage');
    if (parts.length) { c.pts = Math.round(15 * parts.reduce((a, b) => a + b, 0) / parts.length * 10) / 10; c.note = parts.length === 2 ? 'Année et kilométrage connus.' : 'Une seule des deux données est connue.'; }
    else c.note = 'Année et kilométrage inconnus.';
    if (l && isNum(l.km) && l.km > s.kmMax) cons.push('Kilométrage au-dessus de votre maximum (' + s.kmMax + ' km).');
    if (l && isNum(l.year) && l.year < s.yearMin) cons.push('Année antérieure à ' + s.yearMin + '.');
    crit.push(c);

    // 4) Adaptation à l'usage (15)
    c = { key: 'fit', label: 'Adaptation à votre usage', max: 15, pts: null, note: '' };
    if (m) {
      const w = { newbie: 3, urban: 2, daily: 2, highway: 1 }; let sum = 0, tw = 0;
      for (const k in w) if (isNum(m[k])) { sum += m[k] * w[k]; tw += w[k]; }
      if (tw) { c.pts = Math.round(15 * (sum / tw) / 5 * 10) / 10; c.note = 'Jeune permis A2, ville, trajets quotidiens, autoroute occasionnelle (jugement éditorial).'; }
      if (m.newbie >= 5) pros.push('Très adaptée à un jeune permis A2.');
      if (m.highway <= 2) cons.push('Peu à l\'aise sur autoroute.');
      if (m.urban >= 5) pros.push('Très à l\'aise en ville.');
    } else { c.note = 'Modèle non identifié.'; }
    crit.push(c);

    // 5) Entretien & état documenté (15)
    c = { key: 'maint', label: 'Entretien et état documenté', max: 15, pts: null, note: '' };
    const text = norm((l && (l.description || '') + ' ' + (l.maintenance || '') + ' ' + (l.equipment || '')) || '');
    if (l && text.trim().length > 12) {
      let hits = 0; const found = [];
      for (const k of ['carnet', 'factures', 'revision', 'garantie', 'main', 'neuf']) if (KW[k].test(text)) { hits++; found.push(k); }
      c.pts = Math.min(15, hits === 0 ? 3 : 4 + hits * 2.2);
      c.note = hits ? 'Éléments mentionnés : ' + found.map((k) => ({ carnet: 'carnet', factures: 'factures', revision: 'révision/entretien', garantie: 'garantie', main: 'première main', neuf: 'pièces neuves' }[k])).join(', ') + '. Déclaratif, à prouver.' : 'Aucun élément d\'entretien mentionné dans la description.';
      if (hits >= 2) pros.push('Entretien/documents mentionnés dans l\'annonce (à vérifier sur pièces).'); else cons.push('Historique d\'entretien peu ou pas documenté dans l\'annonce.');
      if (KW.sinistre.test(text)) risks.push('Le texte évoque une chute/un accident/une épave : demander les détails et rapports d\'expert.');
    } else { c.note = 'Pas de description : état et entretien non évaluables.'; missing.push('description et entretien'); }
    crit.push(c);

    // 6) A2 & critères (10)
    c = { key: 'a2', label: 'Compatibilité A2 et critères', max: 10, pts: null, note: '' };
    const a2 = a2Status(l, m);
    let pts = 0, mx = 0, notes = [];
    if (a2.code !== 'unknown') { mx += 4; pts += a2.code === 'confirmed' ? 4 : a2.code === 'computed' ? 3 : 0; notes.push(a2.label); } else { missing.push('statut A2 vérifié'); notes.push(a2.label); }
    if (l) {
      const mc = matchesCriteria(l, s);
      if (isNum(l.price)) { mx += 2; pts += l.price <= s.budget ? 2 : 0; }
      if (isNum(l.year)) { mx += 2; pts += l.year >= s.yearMin ? 2 : 0; }
      if (isNum(l.km)) { mx += 2; pts += l.km <= s.kmMax ? 2 : 0; }
      if (mc.unknown.length) notes.push('Critères non vérifiables : ' + mc.unknown.join(', ') + '.');
    }
    if (mx > 0) { c.max = 10; c.evalMax = mx; c.pts = Math.round(pts / mx * 10 * 10) / 10; }
    c.note = notes.join(' ');
    crit.push(c);

    // agrégation
    let got = 0, evalMax = 0;
    for (const k of crit) { if (k.pts != null) { const em = k.evalMax != null ? 10 : k.max; got += k.pts; evalMax += em; } }
    const confidence = evalMax / 100;
    const score = evalMax > 0 ? Math.round(got / evalMax * 100) : null;
    const confLabel = confidence >= 0.75 ? 'bonne' : confidence >= 0.5 ? 'moyenne' : 'faible';

    // vigilance
    if (!l) { /* analyse modèle seul */ } else {
      if (!l.photos || !l.photos.length) risks.push('Aucune photo exploitable : exigez des photos complètes avant de vous déplacer.');
      if (isNum(l.year) && isNum(l.km) && l.km / Math.max(1, year - l.year) > 12000) risks.push('Kilométrage annuel élevé pour cette année-modèle : usage intensif possible.');
      if (isNum(l.year) && isNum(l.km) && year - l.year >= 2 && l.km < 1500) risks.push('Kilométrage très faible pour l\'âge : vérifier la cohérence (compteur, historique).');
      if (l.seller_type === 'particulier') risks.push('Vente entre particuliers : pas de garantie légale de conformité professionnelle.');
      if (l.seller_type === 'pro') pros.push('Vendeur professionnel : garantie légale de conformité applicable.');
    }
    if (m) { (m.pros || []).slice(0, 3).forEach((x) => pros.push(x)); (m.cons || []).slice(0, 3).forEach((x) => cons.push(x)); (m.watch || []).forEach((x) => checks.push(x)); }

    questions.push('Pouvez-vous m\'envoyer le carnet d\'entretien et les factures ?');
    questions.push('Combien de propriétaires, et pourquoi la vendez-vous ?');
    questions.push('A-t-elle déjà chuté ou été accidentée (même légèrement) ?');
    questions.push('Quand ont été changés pneus, chaîne/kit transmission (ou courroie), plaquettes et liquide de frein ?');
    if (!l || !isNum(l.km)) questions.push('Quel est le kilométrage exact ?');
    if (a2.code !== 'confirmed') questions.push('La carte grise (case P.2 / mentions) confirme-t-elle la compatibilité A2 ?');
    checks.push('Numéro de série (VIN) identique sur le cadre et la carte grise');
    checks.push('Certificat de situation administrative (non-gage) et certificat de cession');
    checks.push('Essai à froid : démarrage, bruits, fuites, freins, direction, fourche');
    checks.push('Faire contrôler par un mécanicien indépendant avant achat');

    // verdict prudent
    let verdict, tone;
    const valueOk = c0(crit, 'price') != null && crit[0].ratio != null;
    if (score == null) { verdict = 'Données insuffisantes pour conclure.'; tone = 'o'; }
    else if (confidence < 0.5) { verdict = 'Score provisoire (' + score + '/100) : trop de données manquantes pour un avis fiable.'; tone = 'o'; }
    else if (score >= 78 && confidence >= 0.7 && valueOk && crit[0].ratio <= 0.92) { verdict = 'Profil très intéressant, sous la médiane du marché observé — à confirmer par une inspection.'; tone = 'g'; }
    else if (score >= 70) { verdict = 'Profil solide sur les données connues. Aucune affirmation sur la « bonne affaire » sans comparaison de marché suffisante.'; tone = 'g'; }
    else if (score >= 55) { verdict = 'Profil correct avec des réserves : vérifiez les points de vigilance.'; tone = 'o'; }
    else { verdict = 'Profil peu convaincant sur les données connues.'; tone = 'r'; }

    return { criteria: crit, score, confidence, confLabel, missing: [...new Set(missing)], pros: [...new Set(pros)], cons: [...new Set(cons)], risks, questions, checks: [...new Set(checks)], verdict, tone, a2 };
  }
  function c0(crit, k) { const x = crit.find((y) => y.key === k); return x ? x.pts : null; }

  const api = { norm, matchModel, a2Status, matchesCriteria, analyze, median };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.MS = root.MS || {}).analysis = api;
})(typeof window !== 'undefined' ? window : globalThis);
