# MOTO SCOUT

Site mobile (iPhone d'abord) de recherche, comparaison et analyse de motos A2 d'occasion. Statique, gratuit, hébergé sur GitHub Pages.

## Fonctionnement
- `index.html`, `css/`, `js/` : application (accueil, explorer, fiches, comparateur, favoris, réglages, analyse /100).
- `data/models.json` : fiches modèles (valeurs constructeur arrondies à confirmer ; champs inconnus = null).
- `data/annonces.json` : annonces issues de **flux autorisés** uniquement, écrit par `collect.py` (GitHub Actions, toutes les 6 h).
- Annonces repérées par l'utilisateur : saisie manuelle dans l'app (stockage local du navigateur).

## Sources : état réel
Leboncoin interdit l'accès automatisé sans autorisation ; La Centrale bloque ses pages moto aux robots (robots.txt). Aucune extraction n'est faite. Pour importer de vraies annonces : ajouter dans *Settings > Secrets > Actions* le secret `MOTO_PARTNER_FEEDS` (une URL https de flux JSON par ligne, format décrit en tête de `collect.py`).
Une collecte à 0 annonce fait échouer le workflow (ce n'est pas un succès).
