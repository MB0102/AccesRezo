# ⚡ AccesRezo

Diagnostic de raccordement au réseau électrique français: à partir d'une **adresse** et d'une **puissance en injection et/ou soutirage**, indique s'il existe un **point de connexion au réseau à proximité avec de la place disponible**, et à **quel niveau de tension** se raccorder (BT / HTA / HTB) selon la puissance.

## Utilisation

Site statique déployé automatiquement sur GitHub Pages: **https://mb0102.github.io/AccesRezo/**

## Fonctionnement

1. **Géocodage** de l'adresse (BAN / Géoplateforme IGN)
2. **Gestionnaire de réseau** (Agence ORE, par code INSEE): Enedis ou ELD
3. **Niveau de raccordement** selon les seuils de l'arrêté du 9 juin 2020: ≤ 36 kVA → BT (C5); 36-250 kVA → BT triphasé (C4); 250 kVA - 40 MW → HTA 20 kV avec la **règle 100/d** (capacité = min(40 MW, 100/d MW), d = distance au poste source en km); > 40 MW ou hors règle 100/d → HTB (RTE)
4. **Points de connexion à proximité**, avec un **rayon adaptatif** selon le niveau (BT: 1 km, HTA: 10 km, HTB: 30 km): postes HTA/BT (Open Data Enedis, ~977 000 postes, filtre spatial sur coordonnées Lambert-93), lignes HTA aériennes/souterraines (Open Data Enedis), postes source HTB/HTA (Agence ORE), fallback OpenStreetMap en zone ELD
5. **Capacité d'accueil (CapaRéseau)**: poste source concerné + règle 100/d + file d'attente de raccordement par département (Open Data Enedis, MW en cours par tranche de puissance) + lien vers le portail officiel capareseau.fr (les capacités S3REnR poste par poste n'y sont pas exposées en API ouverte en métropole; le miroir GéoServices Esri France nécessite un token)
6. **Carte Leaflet** du site, des postes, lignes et poste source

## Sources de données

- Géocodage adresse: BAN / Géoplateforme IGN (data.geopf.fr/geocodage/search)
- Gestionnaire réseau (Enedis/ELD) + postes source HTB/HTA: Agence ORE (opendata.agenceore.fr)
- Postes HTA/BT: Open Data Enedis, dataset `poste-electrique` (opendata.enedis.fr)
- Lignes HTA: Open Data Enedis, datasets `reseau-hta`, `reseau-souterrain-hta`
- File d'attente raccordement: Open Data Enedis, dataset `repartition-de-la-file-dattente-producteur-par-departement`
- Capacités d'accueil S3REnR: portail web capareseau.fr
- Réseau (fallback ELD): OpenStreetMap / Overpass API

## Déploiement

Workflow GitHub Actions (`.github/workflows/deploy.yml`) déployé sur GitHub Pages à chaque push sur `main`.

## Limites

- Diagnostic indicatif, non engageant; seule une demande officielle (connect-racco.enedis.fr ou RTE) fait foi
- La capacité exacte d'un poste HTA/BT (transformateur) n'est pas publique; la règle 100/d et la file d'attente en sont des proxys
- Données Enedis indisponibles en zone ELD (~5% du territoire) → fallback OpenStreetMap
