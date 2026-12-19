// ============================================================
// AccesRezo - Diagnostic de raccordement au réseau électrique FR
// Sources: BAN (Géoplateforme IGN), Agence ORE, Open Data Enedis,
// CapaRéseau (RTE/Enedis), OpenStreetMap (fallback)
// ============================================================

var API = {
  geocode: (a) => 'https://data.geopf.fr/geocodage/search?q=' + encodeURIComponent(a) + '&limit=1',
  agenceORE: (ds, params) => 'https://opendata.agenceore.fr/api/explore/v2.1/catalog/datasets/' + ds + '/records?' + params,
  enedis: (ds, params) => 'https://opendata.enedis.fr/api/explore/v2.1/catalog/datasets/' + ds + '/records?' + params,
  overpass: 'https://overpass-api.de/api/interpreter',
  capareseau: 'https://www.capareseau.fr/',
  capareseauRegions: 'https://capareseau.fr/medias/24B998AA-7308-DBD0-9918-5F882F2F83BB',   // liste des régions (JSON)
};

// Codes région INSEE (2 chiffres du code commune) -> code page Caparéseau
var REGION_CAPARESEAU = {
  '01':'28','02':'32','03':'84','04':'93','05':'76','06':'11','07':'84','08':'44','09':'76','10':'44',
  '11':'11','12':'76','13':'93','14':'28','15':'84','16':'75','17':'75','18':'24','19':'75','21':'27',
  '22':'53','23':'75','24':'24','25':'27','26':'84','27':'28','28':'24','29':'53','30':'76','31':'76',
  '32':'76','33':'75','34':'76','35':'53','36':'24','37':'24','38':'84','39':'27','40':'75','41':'24',
  '42':'84','43':'84','44':'52','45':'24','46':'76','47':'75','48':'76','49':'52','50':'28','51':'44',
  '52':'44','53':'52','54':'44','55':'44','56':'53','57':'44','58':'27','59':'32','60':'32','61':'28',
  '62':'32','63':'84','64':'75','65':'76','66':'76','67':'44','68':'44','69':'84','70':'27','71':'27',
  '72':'52','73':'84','74':'84','75':'11','76':'28','77':'11','78':'11','79':'75','80':'32','81':'76',
  '82':'76','83':'93','84':'84','85':'52','86':'75','87':'75','88':'44','89':'27','90':'27','91':'11',
  '92':'11','93':'93','94':'11','95':'11','2A':'94','2B':'94'
};

// Données CapaRéseau embarquées (snapshot) : un JSON par région, copié depuis
// capareseau.fr/medias/<uuid> (capareseau.fr n'ouvre pas CORS). À rafraîchir périodiquement.
var CAPA_POSTS_FILE = {
  '11':'data/capareseau/region-11.json','24':'data/capareseau/region-24.json','27':'data/capareseau/region-27.json',
  '28':'data/capareseau/region-28.json','32':'data/capareseau/region-32.json','44':'data/capareseau/region-44.json',
  '52':'data/capareseau/region-52.json','53':'data/capareseau/region-53.json','75':'data/capareseau/region-75.json',
  '76':'data/capareseau/region-76.json','84':'data/capareseau/region-84.json','93':'data/capareseau/region-93.json',
  '94':null
};

async function capareseauRegionFile(regionCode) {
  const f = CAPA_POSTS_FILE[regionCode];
  if (!f) throw new Error('CapaRéseau: pas de snapshot pour la région ' + regionCode);
  return f;
}

var DS = {
  grd: 'distributeurs-denergie-par-commune',
  postesSource: 'postes-source',
  postesHTABT: 'poste-electrique',
  lignesHTAaerien: 'reseau-hta',
  lignesHTAsout: 'reseau-souterrain-hta',
  lignesBTaerien: 'reseau-bt',
  lignesBTsout: 'reseau-souterrain-bt',
  fileAttente: 'repartition-de-la-file-dattente-producteur-par-departement'
};

var SEUILS = { BT_SIMPLE: 36, BT_MAX: 250, HTA_MAX: 40000, REGLE_100D: 100 };

function rayonPourNiveau(niveau) {
  if (niveau === 'BT') return 1000;
  if (niveau === 'HTA') return 10000;
  return 30000;
}

// WGS84 -> Lambert-93 (EPSG:2154)
var L93 = { n: 0.7256077650532665, C: 11754255.426096, xs: 700000, ys: 12655612.049876, lambda0: 3 * Math.PI / 180, e: 0.08181919106 };
function wgs84toLambert93(lon, lat) {
  const lambda = lon * Math.PI / 180;
  const phi = lat * Math.PI / 180;
  const sinPhi = Math.sin(phi);
  const isoLat = Math.log(Math.tan(Math.PI / 4 + phi / 2) * Math.pow((1 - L93.e * sinPhi) / (1 + L93.e * sinPhi), L93.e / 2));
  const R = L93.C * Math.exp(-L93.n * isoLat);
  const gamma = L93.n * (lambda - L93.lambda0);
  return { x: L93.xs + R * Math.sin(gamma), y: L93.ys - R * Math.cos(gamma) };
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371e3, d = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * d / 2) ** 2 + Math.cos(lat1 * d) * Math.cos(lat2 * d) * Math.sin((lon2 - lon1) * d / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function distPointSegment(p, a, b) {
  const latM = (p[1] + a[1] + b[1]) / 3 * Math.PI / 180;
  const kx = 111320 * Math.cos(latM), ky = 110540;
  const px = p[0] * kx, py = p[1] * ky, ax = a[0] * kx, ay = a[1] * ky, bx = b[0] * kx, by = b[1] * ky;
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function distPointLigne(p, coords) {
  let min = Infinity;
  for (let i = 0; i < coords.length - 1; i++) min = Math.min(min, distPointSegment(p, coords[i], coords[i + 1]));
  return min;
}

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' sur ' + url.substring(0, 120));
  return res.json();
}
async function fetchAll(baseFn, params, maxRecords = 2000) {
  const out = [];
  let offset = 0;
  while (offset < maxRecords) {
    const sep = params ? '&' : '';
    const data = await fetchJSON(baseFn(params + sep + 'limit=100&offset=' + offset));
    const results = data.results || data.records || [];
    out.push(...results);
    const total = data.total_count;
    if (!total || out.length >= total || results.length < 100) break;
    offset += 100;
  }
  return out;
}
function parseGeom(g) {
  if (!g) return null;
  if (typeof g === 'string') { try { return JSON.parse(g); } catch (e) { return null; } }
  return g;
}

async function geocoder(adresse) {
  const data = await fetchJSON(API.geocode(adresse));
  if (!data.features || data.features.length === 0) throw new Error('Adresse non trouvée. Vérifiez la saisie.');
  const f = data.features[0], p = f.properties;
  return {
    lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
    label: p.label, city: p.city, postcode: p.postcode, citycode: p.citycode,
    context: p.context, score: p.score
  };
}

// Auto-complétion d'adresse via la BAN (Géoplateforme IGN), avec debounce.
// Retourne [{label, citycode, lon, lat, ...}] ; max 8 suggestions.
async function autocompleteAdresse(texte) {
  if (!texte || texte.trim().length < 3) return [];
  const data = await fetchJSON('https://data.geopf.fr/geocodage/search?q=' + encodeURIComponent(texte.trim()) + '&limit=8');
  return (data.features || []).map(f => {
    const p = f.properties;
    return {
      label: p.label, city: p.city, postcode: p.postcode, citycode: p.citycode,
      lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], score: p.score,
      type: p.type, context: p.context
    };
  });
}

function installerAutocompletion() {
  const input = document.getElementById('adresse');
  if (!input) return;
  let box = document.createElement('ul');
  box.id = 'adresse-suggestions';
  box.className = 'autocomplete-list';
  box.setAttribute('role', 'listbox');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', 'adresse-suggestions');
  input.parentNode.style.position = 'relative';
  input.parentNode.appendChild(box);
  let timer = null, items = [], actif = -1;

  function fermer() {
    box.classList.add('hidden');
    box.innerHTML = '';
    input.setAttribute('aria-expanded', 'false');
    actif = -1;
  }
  function ouvrir(liste) {
    items = liste;
    box.innerHTML = '';
    liste.forEach((s, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.id = 'sugg-' + i;
      li.textContent = s.label;
      li.addEventListener('mousedown', (e) => { e.preventDefault(); choisir(i); });
      box.appendChild(li);
    });
    box.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
  }
  function choisir(i) {
    if (!items[i]) return;
    input.value = items[i].label;
    input.dataset.citycode = items[i].citycode;
    input.dataset.lat = items[i].lat;
    input.dataset.lon = items[i].lon;
    fermer();
    input.focus();
  }
  input.addEventListener('input', () => {
    clearTimeout(timer);
    actif = -1;
    timer = setTimeout(async () => {
      try {
        const liste = await autocompleteAdresse(input.value);
        if (liste.length) ouvrir(liste); else fermer();
      } catch (e) { fermer(); }
    }, 250);
  });
  input.addEventListener('keydown', (e) => {
    if (box.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); actif = Math.min(actif + 1, items.length - 1); surligner(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); actif = Math.max(actif - 1, 0); surligner(); }
    else if (e.key === 'Enter' && actif >= 0) { e.preventDefault(); choisir(actif); }
    else if (e.key === 'Escape') { fermer(); }
  });
  function surligner() {
    Array.from(box.children).forEach((li, i) => {
      li.classList.toggle('actif', i === actif);
      li.setAttribute('aria-selected', i === actif ? 'true' : 'false');
    });
    input.setAttribute('aria-activedescendant', actif >= 0 ? 'sugg-' + actif : '');
  }
  document.addEventListener('click', (e) => { if (!box.contains(e.target) && e.target !== input) fermer(); });
}

async function detecterGestionnaire(codeInsee) {
  try {
    const where = encodeURIComponent("code_insee_commune_2='" + codeInsee + "'");
    const data = await fetchJSON(API.agenceORE(DS.grd, 'where=' + where + '&limit=1'));
    const recs = data.results || data.records || [];
    if (recs.length > 0) {
      const f = recs[0];
      let nom = 'Enedis';
      if (Array.isArray(f.grd_elec) && f.grd_elec.length) nom = f.grd_elec[0];
      else if (typeof f.grd_elec === 'string' && f.grd_elec) nom = f.grd_elec;
      else if (f.denomination_gestionnaire) nom = f.denomination_gestionnaire;
      return { gestionnaire: nom, estEnedis: /enedis/i.test(nom), code: Array.isArray(f.code_grd_elec_1) ? f.code_grd_elec_1[0] : (f.code_grd_elec_1 || null) };
    }
  } catch (e) { console.warn('Agence ORE GRD indisponible', e); }
  return { gestionnaire: 'Enedis (par défaut)', estEnedis: true, code: null };
}

function determinerNiveau(puissanceKVA, distPosteSourceKm) {
  const p = puissanceKVA;
  if (p <= SEUILS.BT_SIMPLE) return { niveau: 'BT', domaine: 'Basse Tension (230/400V)', gestionnaire: 'Enedis/GRD', segment: 'C5', couleur: '#22c55e', description: 'Branchement individuel BT simple (≤36 kVA). Raccordement direct sur le réseau BT existant via un poste HTA/BT.' };
  if (p <= SEUILS.BT_MAX) return { niveau: 'BT', domaine: 'Basse Tension triphasé (230/400V)', gestionnaire: 'Enedis/GRD', segment: 'C4', couleur: '#84cc16', description: 'Branchement BT de puissance (36-250 kVA). Poste HTA/BT dédié ou capacité disponible nécessaire.' };
  if (p <= SEUILS.HTA_MAX) {
    let capa = SEUILS.HTA_MAX / 1000;
    if (distPosteSourceKm && distPosteSourceKm > 0) capa = Math.min(capa, SEUILS.REGLE_100D / distPosteSourceKm);
    const ok = (p / 1000) <= capa;
    return ok
      ? { niveau: 'HTA', domaine: 'Haute Tension A (20 kV)', gestionnaire: 'Enedis/GRD', segment: 'HTA', couleur: '#eab308', capaTheoMW: capa, description: 'Raccordement en HTA sur le départ du poste source. Règle 100/d: capacité théorique ' + capa.toFixed(1) + ' MW à cette distance du poste source.' }
      : { niveau: 'HTB', domaine: 'Haute Tension B (63-400 kV)', gestionnaire: 'RTE', segment: 'HTB', couleur: '#ef4444', capaTheoMW: capa, description: 'Puissance (' + (p/1000).toFixed(1) + ' MW) supérieure à la capacité théorique HTA (règle 100/d: ' + capa.toFixed(1) + ' MW). Raccordement HTB RTE nécessaire.' };
  }
  return { niveau: 'HTB', domaine: 'Haute Tension B (63-400 kV)', gestionnaire: 'RTE', segment: 'HTB', couleur: '#ef4444', description: 'Très forte puissance (>40 MW). Raccordement direct au réseau de transport RTE.' };
}

async function chercherPostesHTABT(lat, lon, rayonM) {
  const { x, y } = wgs84toLambert93(lon, lat);
  const where = encodeURIComponent('x>' + (x - rayonM) + ' AND x<' + (x + rayonM) + ' AND y>' + (y - rayonM) + ' AND y<' + (y + rayonM));
  try {
    const recs = await fetchAll((p) => API.enedis(DS.postesHTABT, p), 'where=' + where, 1000);
    const postes = recs.map(r => {
      const g = parseGeom(r.geometry);
      if (!g || !g.coordinates) return null;
      const [lon2, lat2] = g.coordinates;
      return { commune: r.nom_commune, codeCommune: r.code_commune, lat: lat2, lon: lon2, distance: Math.round(haversine(lat, lon, lat2, lon2)) };
    }).filter(Boolean);
    postes.sort((a, b) => a.distance - b.distance);
    return postes;
  } catch (e) {
    console.warn('postes HTA/BT Enedis indisponibles', e);
    return [];
  }
}

async function chercherPostesSource(codeDept) {
  try {
    const where = encodeURIComponent("code_departement='" + codeDept + "'");
    const recs = await fetchAll((p) => API.agenceORE(DS.postesSource, p), 'where=' + where, 500);
    return recs.map(r => {
      const gp = r.geo_point_2d;
      let lat, lon;
      if (gp && typeof gp === 'object') { lat = gp.lat; lon = gp.lon; }
      else if (typeof gp === 'string') { const [a, b] = gp.split(',').map(Number); lat = a; lon = b; }
      else { const g = parseGeom(r.geo_shape); if (g && g.coordinates) { lon = g.coordinates[0]; lat = g.coordinates[1]; } }
      if (lat == null) return null;
      return { nom: r.nom_ps || 'Poste source', grd: r.nom_grd || '?', commune: r.commune, departement: r.departement, lat, lon, dateMaj: r.date_maj };
    }).filter(Boolean);
  } catch (e) {
    console.warn('postes source Agence ORE indisponibles', e);
    return [];
  }
}

// ---------- CapaRéseau : postes source + capacités réelles (S3REnR) ----------
// Le portail sert un JSON par région (clé lue dans la page /region/<code>) contenant
// pour chaque poste source ses coordonnées (Lambert-93) et les champs INFO_* / GRD1_* :
//   INFO_CR  = capacité réservée EnR au titre du S3REnR (MW)
//   INFO_NA  = capacité S3REnR restant à affecter (MW)  -> dispo "réserve S3REnR"
//   GRD1_CDR = capacité restante vue du GRD, hors travaux (MW) -> dispo "hors réserve"
function capaNumber(v) {
  if (v == null) return null;
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

async function chercherCapacitesPostesSource(geo) {
  const regionInsee = (geo.citycode || '').slice(0, 2);
  const regionCapa = REGION_CAPARESEAU[regionInsee];
  if (!regionCapa) throw new Error('Région non cartographiée par CapaRéseau (' + regionInsee + ')');
  const file = await capareseauRegionFile(regionCapa);
  const postes = await fetchJSON(file);
  const out = postes.map(p => {
    if (typeof p.X_l93 !== 'number' || typeof p.Y_l93 !== 'number') return null;
    const v = p.values || {};
    return {
      code: p.code, nom: p.name, commune: p.territory_name || '',
      htbType: p.htb_type || 'HTA',
      lat: p.Y, lon: p.X,                       // WGS84 déjà fournis
      x93: p.X_l93, y93: p.Y_l93,
      updated: p.updated || '',
      grd: (p.grd1 && p.grd1.name) || '',
      s3renr: { reservee: capaNumber(v.INFO_CR), resteAffecter: capaNumber(v.INFO_NA), fileAttente: capaNumber(v.INFO_FAS3R), enService: capaNumber(v.INFO_ESS3R) },
      horsReserve: capaNumber(v.GRD1_CDR),      // capacité restante hors S3REnR (travaux GRD non inclus)
      rteCdr: capaNumber(v.RTE_CDR),
      tx: v.INFO_TX || ''
    };
  }).filter(Boolean);
  for (const p of out) p.distance = Math.round(haversine(geo.lat, geo.lon, p.lat, p.lon));
  out.sort((a, b) => a.distance - b.distance);
  return out;
}

// Capacité réellement disponible selon la nature du site (DTR Enedis-NMO-RES_032E) :
//  - production EnR (injection) ou mixte avec injection -> réserve S3REnR : INFO_NA (reste à affecter)
//  - EnR + BESS dont l'injection nette est nulle/limitée (recharge réseau = soutirage) -> HORS S3REnR : GRD1_CDR
//  - consommation pure -> hors réserve : GRD1_CDR
// Le paramètre `modeBess` ne compte que pour le type 'enr-bess' : 'soutirage' = hors S3REnR,
// 'injection' = relève du S3REnR (comportement producteur classique).
function capaDispoPourProjet(poste, typeProjet, modeBess) {
  // BESS pur (stockage seul) : cadre dérogatoire HORS S3REnR (DTR Enedis-NMO-RES_032E)
  if (typeProjet === 'bess') {
    return { capa: poste.horsReserve, dansReserve: false,
      motif: 'hors S3REnR (BESS pur, cadre dérogatoire DTR Enedis-NMO-RES_032E) — capacité restante GRD' };
  }
  const estProducteurAvecInjection =
    typeProjet === 'production' ||
    typeProjet === 'mixte' ||
    (typeProjet === 'enr-bess' && modeBess !== 'soutirage');
  const dansReserve = estProducteurAvecInjection && poste.s3renr.reservee != null && poste.s3renr.reservee > 0;
  const capa = dansReserve ? poste.s3renr.resteAffecter : poste.horsReserve;
  const motif = dansReserve
    ? 'réserve S3REnR (reste à affecter)'
    : (typeProjet === 'enr-bess' && modeBess === 'soutirage'
        ? 'hors S3REnR (EnR+BESS en soutirage, DTR Enedis-NMO-RES_032E) — capacité restante GRD'
        : 'hors réserve S3REnR (capacité restante GRD)');
  return { capa, dansReserve, motif };
}

// Lignes d'un niveau de tension donné (HTA ou BT) dans la commune, filtrées à rayonM.
// NB : reseau-bt / reseau-souterrain-bt n'ont pas de champ x/y interrogeable -> on pagine
// par code_commune (limité à maxRecords) puis on filtre la distance côté client.
async function chercherLignesNiveau(datasets, labels, codeCommune, lat, lon, rayonM, maxRecords) {
  const lignes = [];
  for (let i = 0; i < datasets.length; i++) {
    const ds = datasets[i], label = labels[i];
    try {
      const where = encodeURIComponent("code_commune='" + codeCommune + "'");
      const recs = await fetchAll((p) => API.enedis(ds, p), 'where=' + where, maxRecords);
      for (const r of recs) {
        const g = parseGeom(r.geometry);
        if (!g || g.type !== 'LineString' || !g.coordinates) continue;
        const d = distPointLigne([lon, lat], g.coordinates);
        if (d <= rayonM) lignes.push({ coords: g.coordinates, distance: Math.round(d), type: label, commune: r.nom_commune, niveau: label.startsWith('BT') ? 'BT' : 'HTA' });
      }
    } catch (e) { console.warn('lignes ' + ds + ' indisponibles', e); }
  }
  lignes.sort((a, b) => a.distance - b.distance);
  return lignes;
}

async function chercherLignesHTA(codeCommune, lat, lon, rayonM) {
  return chercherLignesNiveau(
    [DS.lignesHTAaerien, DS.lignesHTAsout],
    ['HTA aérienne', 'HTA souterraine'],
    codeCommune, lat, lon, rayonM, 2000
  );
}

async function chercherLignesBT(codeCommune, lat, lon, rayonM) {
  return chercherLignesNiveau(
    [DS.lignesBTaerien, DS.lignesBTsout],
    ['BT aérienne', 'BT souterraine'],
    codeCommune, lat, lon, rayonM, 1500
  );
}

async function chercherFileAttente(codeDept) {
  try {
    const where = encodeURIComponent("code_departement='" + codeDept + "'");
    const recs = await fetchAll((p) => API.enedis(DS.fileAttente, p), 'where=' + where, 500);
    if (!recs.length) return null;
    const dernierTrim = recs.map(r => r.fin_de_trimestre).filter(Boolean).sort().pop();
    const duTrimestre = recs.filter(r => r.fin_de_trimestre === dernierTrim);
    let totalMW = 0, totalNbr = 0;
    const parTranche = {};
    for (const r of duTrimestre) {
      const mw = r.fa_en_cours_puiss || 0, n = r.fa_en_cours_nbr || 0;
      totalMW += mw; totalNbr += n;
      const t = r.tranche || '?';
      if (!parTranche[t]) parTranche[t] = { mw: 0, n: 0 };
      parTranche[t].mw += mw; parTranche[t].n += n;
    }
    return { trimestre: dernierTrim, totalMW: Math.round(totalMW * 10) / 10, totalNbr, parTranche };
  } catch (e) {
    console.warn('file d’attente indisponible', e);
    return null;
  }
}

async function chercherReseauOSM(lat, lon, rayonM) {
  const q = '[out:json][timeout:25];(' +
    'node[power=substation](around:' + rayonM + ',' + lat + ',' + lon + ');' +
    'way[power=substation](around:' + rayonM + ',' + lat + ',' + lon + ');' +
    'node[power=transformer](around:' + rayonM + ',' + lat + ',' + lon + ');' +
    'way[power=line](around:' + rayonM + ',' + lat + ',' + lon + ');' +
    'way[power=cable](around:' + rayonM + ',' + lat + ',' + lon + ');' +
    ');out center tags;';
  try {
    const res = await fetch(API.overpass, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    const data = await res.json();
    return (data.elements || []).map(el => {
      const la = el.lat || (el.center && el.center.lat), lo = el.lon || (el.center && el.center.lon);
      if (la == null) return null;
      const tags = el.tags || {};
      return { nom: tags.name || tags['substation'] || (tags.power === 'line' ? 'Ligne ' + (tags.voltage || 'BT') : 'Poste'), type: tags.power, voltage: tags.voltage || '', operateur: tags.operator || '', lat: la, lon: lo, distance: Math.round(haversine(lat, lon, la, lo)) };
    }).filter(Boolean).sort((a, b) => a.distance - b.distance);
  } catch (e) {
    console.warn('Overpass indisponible', e);
    return [];
  }
}

function evaluerVerdict(niveau, puissanceKVA, postesBT, postesSource, lignesHTA, fileAttente, rayonM, ctxCapa) {
  const pMW = puissanceKVA / 1000;
  const posteBT = postesBT[0] || null;
  const ps = postesSource[0] || null;
  const distPSkm = ps ? ps.distance / 1000 : null;
  const capa100d = distPSkm && distPSkm > 0 ? Math.min(40, SEUILS.REGLE_100D / distPSkm) : null;
  // Données CapaRéseau (postes source avec capacités réelles), passées si dispo
  const postesCapa = (ctxCapa && ctxCapa.postesCapa) || [];
  const plusProche = (ctxCapa && ctxCapa.plusProcheAvecCapa) || null;
  const typeProjet = (ctxCapa && ctxCapa.typeProjet) || 'production';
  const modeBess = (ctxCapa && ctxCapa.modeBess) || 'injection';
  const horsS3renr = typeProjet === 'consommation' || typeProjet === 'bess' || (typeProjet === 'enr-bess' && modeBess === 'soutirage');
  let dispo, confiance, detail, couleur;
  if (niveau.niveau === 'BT') {
    if (posteBT && posteBT.distance <= 1000) {
      dispo = true; confiance = 'moyenne'; couleur = '#22c55e';
      detail = 'Poste HTA/BT à ' + posteBT.distance + ' m (' + posteBT.commune + '). ' +
        (niveau.segment === 'C5' ? 'Branchement ≤36 kVA: raccordement BT probablement direct (segment C5).' : '36-250 kVA: raccordement C4 envisageable, capacité du transformateur à confirmer par le GRD.');
    } else {
      dispo = false; confiance = 'faible'; couleur = '#f97316';
      detail = posteBT
        ? 'Poste HTA/BT le plus proche à ' + posteBT.distance + ' m (>1 km). Extension de réseau BT nécessaire, coût et délai à étudier.'
        : 'Aucun poste HTA/BT trouvé dans un rayon de 2 km (données Enedis).';
    }
  } else if (niveau.niveau === 'HTA') {
    const ligne = lignesHTA[0] || null;
    if (postesCapa.length && plusProche) {
      dispo = true; confiance = 'haute'; couleur = '#22c55e';
      detail = 'Poste source « ' + plusProche.poste.nom + ' » à ' + fmtDist(plusProche.poste.distance) +
        ' avec ' + plusProche.capa + ' MW disponibles en ' + plusProche.motif + ' ≥ projet (' + pMW.toFixed(2) + ' MW). ' +
        (ligne ? 'Ligne HTA à ' + ligne.distance + ' m. ' : '') +
        'Règle 100/d: ' + (capa100d != null ? capa100d.toFixed(1) + ' MW' : 'n/a') + ' à cette distance.';
    } else if (postesCapa.length) {
      dispo = false; confiance = 'haute'; couleur = '#ef4444';
      detail = 'Aucun poste source HTB/HTA (parmi les ' + postesCapa.length + ' de la région) n’a de capacité ≥ ' + pMW.toFixed(2) + ' MW en ' +
        (horsS3renr ? 'hors réserve S3REnR' : 'réserve S3REnR') +
        '. File d’attente probable : contacter le GRD. Poste le plus proche: ' + (postesCapa[0] ? '« ' + postesCapa[0].nom + ' » à ' + fmtDist(postesCapa[0].distance) : 'n/a') + '.';
    } else if (ps && capa100d != null && pMW <= capa100d) {
      dispo = true; confiance = 'moyenne'; couleur = '#eab308';
      detail = 'Poste source « ' + ps.nom + ' » (' + ps.grd + ') à ' + ps.distance + ' m. Règle 100/d: capacité théorique ' + capa100d.toFixed(1) + ' MW ≥ projet (' + pMW.toFixed(2) + ' MW). ' +
        (ligne ? 'Ligne HTA à ' + ligne.distance + ' m. ' : '') + 'Capacité réelle à confirmer sur CapaRéseau.';
    } else if (ps) {
      dispo = false; confiance = 'moyenne'; couleur = '#ef4444';
      detail = 'Poste source « ' + ps.nom + ' » à ' + ps.distance + ' m: règle 100/d donne ' + (capa100d != null ? capa100d.toFixed(1) : '?') + ' MW < projet (' + pMW.toFixed(2) + ' MW). Raccordement HTB (RTE) probablement nécessaire.';
    } else {
      dispo = null; confiance = 'faible'; couleur = '#f97316';
      detail = 'Aucun poste source trouvé (Agence ORE + CapaRéseau indisponible). Vérifier manuellement sur capareseau.fr.';
    }
  } else {
    if (postesCapa.length && plusProche) {
      dispo = true; confiance = 'haute'; couleur = '#22c55e';
      detail = 'Projet HTB. Poste source « ' + plusProche.poste.nom + ' » à ' + fmtDist(plusProche.poste.distance) + ' avec ' + plusProche.capa + ' MW en ' + plusProche.motif + '. Étude à mener avec RTE.';
    } else {
      dispo = null; confiance = 'faible'; couleur = '#ef4444';
      detail = 'Projet HTB (>40 MW ou hors règle 100/d): étude exploratoire à mener directement avec RTE. Poste source le plus proche: ' + (ps ? '« ' + ps.nom + ' » à ' + ps.distance + ' m' : (postesCapa[0] ? '« ' + postesCapa[0].nom + ' » à ' + fmtDist(postesCapa[0].distance) : 'non identifié')) + '.';
    }
  }
  return { dispo, confiance, detail, couleur, posteBT, posteSource: ps, capa100d, distPSkm };
}

var map = null;
function initMap(lat, lon) {
  if (map) map.remove();
  map = L.map('map').setView([lat, lon], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap contributors' }).addTo(map);
  L.marker([lat, lon]).addTo(map).bindPopup('Votre site').openPopup();
  return map;
}

function fmtDist(m) { return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : m + ' m'; }

function afficherResultat(ctx) {
  const { geo, gestionnaire, puissanceTotale, niveau, rayonM, postesBT, postesSource, postesCapa, plusProcheAvecCapa, typeProjet, modeBess, lignesHTA, fileAttente, verdict, osmFallback } = ctx;
  const libelleType = typeProjet === 'production' ? 'producteur EnR'
    : typeProjet === 'bess' ? 'BESS pur (stockage seul, hors S3REnR)'
    : typeProjet === 'enr-bess' ? (modeBess === 'soutirage' ? 'EnR + BESS en soutirage (hors S3REnR)' : 'EnR + BESS avec injection (S3REnR)')
    : typeProjet === 'consommation' ? 'consommation' : 'mixte';
  const panel = document.getElementById('result-panel');
  panel.classList.remove('hidden');
  const ps = verdict.posteSource;
  const dept = (geo.context || '').split(',')[0];
  const estHTA = niveau.niveau !== 'BT';
  let html = '';

  html += '<div class="result-card"><h4>Site analysé</h3>' +
    '<p><strong>' + geo.label + '</strong></p>' +
    '<p class="small">Commune ' + geo.city + ' (' + geo.citycode + ') · Département ' + dept + ' · Score géocodage ' + Math.round(geo.score * 100) + '%</p></div>';

  html += '<div class="result-card"><h4>Gestionnaire de réseau de distribution</h3>' +
    '<p><strong>' + gestionnaire.gestionnaire + '</strong>' + (gestionnaire.estEnedis ? ' (zone Enedis)' : ' (ELD: données détaillées Enedis non applicables, fallback OpenStreetMap)') + '</p></div>';

  html += '<div class="result-card"><h4>Niveau de raccordement requis</h3>' +
    '<p><span class="niveau-badge" style="background:' + niveau.couleur + '">' + niveau.niveau + ' · ' + niveau.domaine + '</span></p>' +
    '<p><strong>Gestionnaire compétent:</strong> ' + niveau.gestionnaire + ' · <strong>Segment:</strong> ' + niveau.segment + '</p>' +
    '<p>' + niveau.description + '</p>' +
    '<p class="small">Puissance analysée: <strong>' + puissanceTotale + ' kVA</strong> · Rayon de recherche: <strong>' + fmtDist(rayonM) + '</strong></p></div>';

  // ---- Points de connexion : sémantique selon le niveau ----
  html += '<div class="result-card"><h4>' + (estHTA ? 'Postes source HTB/HTA à proximité' : 'Points de connexion au réseau à proximité') + '</h3>';
  if (osmFallback && !estHTA) html += '<p class="small">Zone non Enedis: recherche via OpenStreetMap.</p>';

  if (estHTA) {
    if (postesCapa.length) {
      const pMW = puissanceTotale / 1000;
      const lignes = postesCapa.slice(0, 8).map(p => {
        const d = capaDispoPourProjet(p, typeProjet, modeBess);
        const star = (plusProcheAvecCapa && plusProcheAvecCapa.poste.code === p.code) ? ' ★' : '';
        const capaTxt = d.capa != null ? d.capa + ' MW' : '—';
        const suff = d.capa != null && d.capa >= pMW ? ' (≥ projet)' : (d.capa != null ? ' (< projet)' : '');
        return '<tr' + (star ? ' class="row-best"' : '') + '><td>' + p.nom + star + '</td><td>' + p.htbType + '</td><td>' + (p.grd || '—') + '</td><td>' + p.commune + '</td><td>' + fmtDist(p.distance) + '</td><td>' + capaTxt + suff + '</td><td class="small">' + d.motif + '</td></tr>';
      }).join('');
      html += '<p><strong>Postes source HTB/HTA</strong> triés par distance, avec capacité disponible selon la nature du site (' + libelleType + ') — données CapaRéseau' + (postesCapa[0] && postesCapa[0].updated ? ' au ' + postesCapa[0].updated : '') + ':</p>' +
        '<table class="postes-table"><thead><tr><th>Poste</th><th>Niv.</th><th>GRD</th><th>Commune</th><th>Distance</th><th>Capa. dispo</th><th>Source capa.</th></tr></thead>' + lignes + '</table>';
      if (plusProcheAvecCapa) {
        html += '<p class="best-line">★ Poste le plus proche avec de la capacité disponible: <strong>' + plusProcheAvecCapa.poste.nom + '</strong> à <strong>' + fmtDist(plusProcheAvecCapa.poste.distance) + '</strong> — <strong>' + plusProcheAvecCapa.capa + ' MW</strong> disponibles en ' + plusProcheAvecCapa.motif + ' (projet: ' + pMW.toFixed(2) + ' MW).</p>';
      } else {
        html += '<p class="best-line ko">Aucun poste source HTB/HTA dans un rayon raisonnable n’a de capacité disponible ≥ ' + pMW.toFixed(2) + ' MW (' + (typeProjet === 'production' || typeProjet === 'mixte' ? 'réserve S3REnR' : 'hors réserve') + '). Voir la file d’attente ci-dessous et contacter le GRD.</p>';
      }
    } else {
      html += '<p class="small">CapaRéseau indisponible pour cette région: postes source issus d’Agence ORE (sans capacité).</p>';
      if (postesSource.length) {
        html += '<table class="postes-table"><thead><tr><th>Nom</th><th>GRD</th><th>Commune</th><th>Distance</th></tr></thead>' +
          postesSource.slice(0, 5).map(p => '<tr><td>' + p.nom + '</td><td>' + p.grd + '</td><td>' + p.commune + '</td><td>' + fmtDist(p.distance) + '</td></tr>').join('') + '</table>';
      }
    }
    if (lignesHTA.length > 0) {
      const lblNiveau = estHTA ? 'Lignes HTA' : 'Lignes BT';
      html += '<p style="margin-top:8px"><strong>' + lblNiveau + '</strong> à moins de ' + fmtDist(rayonM) + ' (cliquez sur un tracé sur la carte pour l’éclairer):</p>' +
        '<table class="postes-table"><thead><tr><th>Type</th><th>Commune</th><th>Distance</th></tr></thead>' +
        lignesHTA.slice(0, 5).map(l => '<tr><td>' + l.type + '</td><td>' + l.commune + '</td><td>' + fmtDist(l.distance) + '</td></tr>').join('') + '</table>';
    }
  } else {
    if (postesBT.length > 0) {
      html += '<p><strong>Postes HTA/BT</strong> à moins de 2 km:</p>' +
        '<table class="postes-table"><thead><tr><th>Commune</th><th>Distance</th></tr></thead>' +
        postesBT.slice(0, 5).map(p => '<tr><td>' + p.commune + '</td><td>' + fmtDist(p.distance) + '</td></tr>').join('') + '</table>';
    } else {
      html += '<p class="small">Aucun poste HTA/BT trouvé à moins de 2 km.</p>';
    }
    if (postesSource.length > 0) {
      html += '<p style="margin-top:8px"><strong>Poste source HTB/HTA</strong> le plus proche (Agence ORE):</p>' +
        '<table class="postes-table"><thead><tr><th>Nom</th><th>GRD</th><th>Commune</th><th>Distance</th></tr></thead>' +
        postesSource.slice(0, 3).map(p => '<tr><td>' + p.nom + '</td><td>' + p.grd + '</td><td>' + p.commune + '</td><td>' + fmtDist(p.distance) + '</td></tr>').join('') + '</table>';
    }
    if (lignesHTA.length > 0) {
      html += '<p style="margin-top:8px"><strong>Lignes BT</strong> à moins de ' + fmtDist(rayonM) + ' (cliquez sur un tracé sur la carte pour l’éclairer):</p>' +
        '<table class="postes-table"><thead><tr><th>Type</th><th>Commune</th><th>Distance</th></tr></thead>' +
        lignesHTA.slice(0, 5).map(l => '<tr><td>' + l.type + '</td><td>' + l.commune + '</td><td>' + fmtDist(l.distance) + '</td></tr>').join('') + '</table>';
    }
  }
  html += '</div>';

  html += '<div class="result-card"><h4>Capacité d’accueil (CapaRéseau RTE/GRD)</h3>';
  if (estHTA && postesCapa.length) {
    const pMW = puissanceTotale / 1000;
    const nbAvecCapa = postesCapa.filter(p => { const d = capaDispoPourProjet(p, typeProjet, modeBess); return d.capa != null && d.capa >= pMW; }).length;
    const capaPriseEnCompte = (typeProjet === 'production' || typeProjet === 'mixte' || (typeProjet === 'enr-bess' && modeBess !== 'soutirage'))
      ? 'réserve S3REnR (reste à affecter, INFO_NA)'
      : 'hors réserve S3REnR (GRD1_CDR' + (typeProjet === 'bess' ? ', BESS pur — cadre dérogatoire DTR Enedis-NMO-RES_032E' : typeProjet === 'enr-bess' ? ', EnR+BESS en soutirage, DTR Enedis-NMO-RES_032E' : '') + ')';
    html += '<p class="small">Données CapaRéseau' + (postesCapa[0].updated ? ' au ' + postesCapa[0].updated : '') + ' — ' + postesCapa.length + ' postes source dans la région. Pour un site ' + libelleType + ', la capacité prise en compte est celle de la <strong>' + capaPriseEnCompte + '</strong>.</p>';
    html += '<div class="kpi-row">' +
      '<div class="kpi"><div class="val">' + nbAvecCapa + '</div><div class="lbl">postes source avec capa ≥ ' + pMW.toFixed(2) + ' MW</div></div>' +
      (plusProcheAvecCapa ? '<div class="kpi"><div class="val">' + fmtDist(plusProcheAvecCapa.poste.distance) + '</div><div class="lbl">plus proche avec capacité (' + plusProcheAvecCapa.poste.nom + ', ' + plusProcheAvecCapa.capa + ' MW)</div></div>' : '') +
      (verdict.capa100d != null ? '<div class="kpi"><div class="val">' + verdict.capa100d.toFixed(1) + ' MW</div><div class="lbl">Capacité théorique HTA (règle 100/d)</div></div>' : '') +
      '<div class="kpi"><div class="val">' + pMW.toFixed(2) + ' MW</div><div class="lbl">Puissance de votre projet</div></div>' +
      '</div>';
  } else if (ps) {
    html += '<p>Poste source concerné: <strong>« ' + ps.nom + ' »</strong> (' + ps.grd + ', ' + ps.commune + ') à <strong>' + fmtDist(ps.distance) + '</strong>' + (ps.dateMaj ? ' · données au ' + ps.dateMaj : '') + '</p>';
    if (verdict.capa100d != null) {
      html += '<div class="kpi-row">' +
        '<div class="kpi"><div class="val">' + verdict.capa100d.toFixed(1) + ' MW</div><div class="lbl">Capacité théorique HTA (règle 100/d à ' + verdict.distPSkm.toFixed(1) + ' km)</div></div>' +
        '<div class="kpi"><div class="val">' + (puissanceTotale / 1000).toFixed(2) + ' MW</div><div class="lbl">Puissance de votre projet</div></div>' +
        '</div>';
    }
  }
  if (fileAttente) {
    html += '<p>File d’attente de raccordement en production, département ' + dept + ' (trimestre ' + fileAttente.trimestre + '): <strong>' + fileAttente.totalMW + ' MW</strong> en cours pour <strong>' + fileAttente.totalNbr + ' projets</strong>.</p>';
    const tranches = Object.entries(fileAttente.parTranche).sort();
    if (tranches.length) html += '<p class="small">Détail par tranche: ' + tranches.map(([t, v]) => t + ' kVA: ' + Math.round(v.mw * 10) / 10 + ' MW (' + v.n + ' proj.)').join(' · ') + '</p>';
  }
  html += '<p style="margin-top:8px">Portail officiel des capacités par poste source: <a class="link-capareseau" href="' + API.capareseau + '" target="_blank" rel="noopener">capareseau.fr</a>' + (ps ? ' (chercher « ' + ps.nom + ' »)' : '') + '.</p></div>';

  const titre = verdict.dispo === true ? 'Point de connexion potentiellement disponible' : verdict.dispo === false ? 'Contrainte identifiée' : 'Hors périmètre automatique';
  html += '<div class="result-card verdict-card" data-dispo="' + (verdict.dispo === true ? 'ok' : verdict.dispo === false ? 'ko' : 'info') + '"><h4>Disponibilité estimée — ' + titre + '</h3>' +
    '<p>' + verdict.detail + '</p>' +
    '<p class="small">Confiance: ' + verdict.confiance + ' · Sources: Open Data Enedis, Agence ORE, CapaRéseau (règle 100/d), arrêté du 9 juin 2020</p></div>';

  html += '<div class="disclaimer"><p>Diagnostic indicatif basé sur des données ouvertes. Il ne remplace pas une demande officielle de raccordement: <a href="https://connect-racco.enedis.fr" target="_blank" rel="noopener">connect-racco.enedis.fr</a> (Enedis/GRD) ou <a href="https://www.services-rte.com" target="_blank" rel="noopener">services-rte.com</a> (RTE pour HTB).</p></div>';

  document.getElementById('result-content').innerHTML = html;
  panel.scrollIntoView({ behavior: 'smooth' });
}

// ---------- Historique (localStorage) ----------
var HIST_KEY = 'accesrezo_historique';
function chargerHistorique() {
  const ul = document.getElementById('history-list');
  const box = document.getElementById('history');
  let hist = [];
  try { hist = JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch (e) { hist = []; }
  if (!hist.length) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  ul.innerHTML = '';
  hist.slice(0, 8).forEach((h, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<a href="#" data-i="' + i + '">' + h.date + ' · ' + h.adresse + ' · ' + h.puissance + ' kVA → ' + h.niveau + '</a>';
    li.querySelector('a').addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('adresse').value = h.adresse;
      document.getElementById('puissance-injection').value = h.inj;
      document.getElementById('puissance-soutirage').value = h.sout;
      document.getElementById('type-projet').value = h.type;
      document.getElementById('project-form').dispatchEvent(new Event('submit'));
    });
    ul.appendChild(li);
  });
}
function sauvegarderHistorique(h) {
  let hist = [];
  try { hist = JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch (e) {}
  hist.unshift(h);
  hist = hist.slice(0, 20);
  try { localStorage.setItem(HIST_KEY, JSON.stringify(hist)); } catch (e) {}
  chargerHistorique();
}

// ---------- Orchestration ----------
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('project-form');

  const selType = document.getElementById('type-projet');
  const fieldBess = document.getElementById('field-mode-bess');
  function majChampBess() {
    // Le réglage "comportement du stockage" n'a de sens QUE pour EnR+BESS.
    // Pour un BESS pur il est hors S3REnR d'office : on masque le champ pour éviter toute ambiguïté.
    fieldBess.style.display = (selType.value === 'enr-bess') ? '' : 'none';
  }
  selType.addEventListener('change', majChampBess);
  majChampBess();
  document.querySelectorAll('.btn-example').forEach(b => {
    b.addEventListener('click', () => {
      if (b.dataset.adresse) document.getElementById('adresse').value = b.dataset.adresse;
      document.getElementById('puissance-injection').value = b.dataset.inj;
      document.getElementById('puissance-soutirage').value = b.dataset.sout;
      document.getElementById('type-projet').value = b.dataset.type;
      if (b.dataset.bess) document.getElementById('mode-bess').value = b.dataset.bess;
      document.getElementById('adresse').focus();
    });
  });
  document.getElementById('btn-print').addEventListener('click', () => window.print());
  chargerHistorique();
  installerAutocompletion();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('form-error');
    const showError = (msg) => { errBox.textContent = msg; errBox.classList.remove('hidden'); };
    const clearError = () => { errBox.textContent = ''; errBox.classList.add('hidden'); };
    const adresse = document.getElementById('adresse').value.trim();
    const pInj = parseFloat(document.getElementById('puissance-injection').value) || 0;
    const pSout = parseFloat(document.getElementById('puissance-soutirage').value) || 0;
    if (!adresse) { showError('Veuillez saisir une adresse du site, ou choisissez un exemple.'); document.getElementById('adresse').focus(); return; }
    if (pInj === 0 && pSout === 0) { showError('Saisissez au moins une puissance (injection ou soutirage), ou choisissez un exemple.'); return; }
    clearError();

    const btn = form.querySelector('.btn-primary');
    btn.disabled = true; btn.classList.add('loading');
    form.querySelector('.btn-label').textContent = 'Analyse en cours…';
    const rc = document.getElementById('result-content');
    document.getElementById('result-panel').classList.remove('hidden');
    rc.innerHTML = '<p class="loading">Géocodage de l’adresse...</p>';

    try {
      const geo = await geocoder(adresse);
      rc.innerHTML = '<p class="loading">Détection du gestionnaire de réseau...</p>';
      const dept = (geo.context || '').split(',')[0].trim();

      const gestionnaire = await detecterGestionnaire(geo.citycode);

      const typeProjet = document.getElementById('type-projet').value;
      const modeBess = document.getElementById('mode-bess') ? document.getElementById('mode-bess').value : 'injection';
      // Puissance vue du réseau : pour EnR+BESS en soutirage (injection nette nulle),
      // le raccordement se traite comme un SOUTIRAGE (hors S3REnR) -> on retient le soutirage.
      const puissanceTotale = typeProjet === 'consommation' ? pSout
        : typeProjet === 'production' ? pInj
        : Math.max(pInj, pSout);  // mixte, enr-bess, bess : max(injection, soutirage)

      rc.innerHTML = '<p class="loading">Recherche des postes source du département ' + dept + '...</p>';
      const postesSourceBruts = await chercherPostesSource(dept);
      for (const p of postesSourceBruts) p.distance = Math.round(haversine(geo.lat, geo.lon, p.lat, p.lon));
      postesSourceBruts.sort((a, b) => a.distance - b.distance);
      const distPSkm = postesSourceBruts[0] ? postesSourceBruts[0].distance / 1000 : null;

      const niveau = determinerNiveau(puissanceTotale, distPSkm);
      const rayonM = rayonPourNiveau(niveau.niveau);

      // Postes source HTB/HTA avec capacités CapaRéseau (indispensable pour HTA/HTB)
      let postesCapa = [];
      if (niveau.niveau !== 'BT') {
        rc.innerHTML = '<p class="loading">Capacités des postes source HTB/HTA (CapaRéseau, région ' + ((REGION_CAPARESEAU[(geo.citycode || '').slice(0, 2)]) || '?') + ')...</p>';
        try {
          postesCapa = await chercherCapacitesPostesSource(geo);
        } catch (e) {
          console.warn('CapaRéseau indisponible', e);
          postesCapa = [];
        }
      }

      rc.innerHTML = '<p class="loading">Recherche des points de connexion à ' + fmtDist(rayonM) + '...</p>';
      // Lignes affichées selon le niveau : BT -> lignes BT, sinon lignes HTA
      const chercherLignes = niveau.niveau === 'BT' ? chercherLignesBT : chercherLignesHTA;
      let postesBT = [], lignesReseau = [], fileAttente = null, osmFallback = false;
      if (gestionnaire.estEnedis) {
        [postesBT, lignesReseau, fileAttente] = await Promise.all([
          chercherPostesHTABT(geo.lat, geo.lon, 2000),
          chercherLignes(geo.citycode, geo.lat, geo.lon, rayonM),
          chercherFileAttente(dept)
        ]);
      } else {
        osmFallback = true;
        const osm = await chercherReseauOSM(geo.lat, geo.lon, rayonM);
        postesBT = osm.filter(o => o.type === 'substation' || o.type === 'transformer').map(o => ({ commune: o.nom, lat: o.lat, lon: o.lon, distance: o.distance }));
        lignesReseau = osm.filter(o => o.type === 'line' || o.type === 'cable').map(o => ({ coords: [[o.lon, o.lat]], distance: o.distance, type: (o.voltage && parseInt(o.voltage) > 1000) ? 'HTA' : 'BT', commune: '', niveau: (o.voltage && parseInt(o.voltage) > 1000) ? 'HTA' : 'BT' }));
        fileAttente = await chercherFileAttente(dept);
      }
      const lignesHTA = lignesReseau;

      // Pour HTA/HTB : calcul du plus proche poste source AVEC capacité disponible (CapaRéseau)
      let plusProcheAvecCapa = null;
      if (niveau.niveau !== 'BT' && postesCapa.length) {
        const pMW = puissanceTotale / 1000;
        for (const p of postesCapa) {
          const d = capaDispoPourProjet(p, typeProjet, modeBess);
          if (d.capa != null && d.capa >= pMW) { plusProcheAvecCapa = { poste: p, ...d }; break; }
        }
      }

      const verdict = evaluerVerdict(niveau, puissanceTotale, postesBT, postesSourceBruts, lignesHTA, fileAttente, rayonM,
        { postesCapa, plusProcheAvecCapa, typeProjet, modeBess });

      afficherResultat({ geo, gestionnaire, puissanceTotale, niveau, rayonM, postesBT, postesSource: postesSourceBruts, postesCapa, plusProcheAvecCapa, typeProjet, modeBess, lignesHTA, fileAttente, verdict, osmFallback });

      sauvegarderHistorique({
        date: new Date().toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
        adresse: geo.label, inj: pInj, sout: pSout, type: typeProjet,
        puissance: puissanceTotale, niveau: niveau.niveau + ' (' + niveau.segment + ')'
      });

      document.getElementById('map-panel').classList.remove('hidden');
      initMap(geo.lat, geo.lon);
      L.circle([geo.lat, geo.lon], { radius: rayonM, color: '#3b82f6', fillOpacity: 0.04, dashArray: '6,6' }).addTo(map);
      postesBT.slice(0, 10).forEach(p => {
        L.circleMarker([p.lat, p.lon], { radius: 7, color: 'white', weight: 2, fillColor: '#f97316', fillOpacity: 0.9 })
          .addTo(map).bindPopup('<b>Poste HTA/BT</b><br>' + p.commune + '<br>Distance: ' + fmtDist(p.distance));
      });
      const nbSources = (niveau.niveau !== 'BT' && postesCapa.length) ? postesCapa.length : 3;
      const sources = (niveau.niveau !== 'BT' && postesCapa.length) ? postesCapa : postesSourceBruts;
      sources.slice(0, Math.min(8, nbSources)).forEach(p => {
        const avecCapa = plusProcheAvecCapa && plusProcheAvecCapa.poste.code === p.code;
        const d = (niveau.niveau !== 'BT' && postesCapa.length) ? capaDispoPourProjet(p, typeProjet, modeBess) : null;
        L.circleMarker([p.lat, p.lon], {
          radius: avecCapa ? 13 : 10,
          color: avecCapa ? '#1f6b3a' : 'white',
          weight: avecCapa ? 3 : 2,
          fillColor: avecCapa ? '#1f6b3a' : '#ef4444',
          fillOpacity: 0.95
        }).addTo(map).bindPopup(
          '<b>Poste source ' + p.htbType + '</b> ' + (avecCapa ? '★ avec capacité disponible' : '') + '<br>' +
          p.nom + ' (' + (p.grd || p.grd || '?') + ')<br>' + (p.commune || '') + ' · ' + fmtDist(p.distance) +
          (d && d.capa != null ? '<br>Capacité dispo: <b>' + d.capa + ' MW</b> (' + d.motif + ')' : '')
        );
      });
      // Lignes HTA/BT : tracés cliquables qui s'illuminent au clic (et s'atténuent au clic ailleurs)
      var lignesDessinees = [];
      function dessinerLigne(l) {
        var couleur = l.niveau === 'BT' ? '#0e7490' : '#a16207';   // BT = bleu-vert, HTA = brun
        var layer = L.polyline(l.coords.map(c => [c[1], c[0]]), {
          color: couleur, weight: 4, opacity: 0.55, dashArray: /souterraine/.test(l.type) ? '2,6' : null,
          className: 'ligne-reseau ligne-' + l.niveau
        }).addTo(map);
        layer.bindPopup('<b>Ligne ' + l.type + '</b><br>' + (l.commune || '') + ' · à ' + fmtDist(l.distance) + ' du site');
        layer.on('click', function () {
          var actif = layer.options.illumine;
          lignesDessinees.forEach(function (x) {
            x.setStyle({ weight: 4, opacity: 0.55, color: x.options.couleurBase });
            x.options.illumine = false;
          });
          if (!actif) {
            layer.setStyle({ weight: 9, opacity: 1, color: couleur });
            layer.options.illumine = true;
          }
        });
        layer.options.couleurBase = couleur;
        lignesDessinees.push(layer);
        return layer;
      }
      lignesHTA.slice(0, 12).forEach(dessinerLigne);  // HTA en haut, BT en bas : 12 HTA max si HTA, sinon 12 BT
      const bounds = L.latLngBounds([[geo.lat, geo.lon]]);
      postesBT.slice(0, 10).forEach(p => bounds.extend([p.lat, p.lon]));
      sources.slice(0, Math.min(8, nbSources)).forEach(p => bounds.extend([p.lat, p.lon]));
      map.fitBounds(bounds.pad(0.3));

    } catch (err) {
      rc.innerHTML = '<p style="color:#ef4444">Erreur: ' + err.message + '</p>';
      console.error(err);
    } finally {
      btn.disabled = false; btn.classList.remove('loading');
      form.querySelector('.btn-label').textContent = 'Analyser le raccordement';
    }
  });
});
