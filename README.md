# Omnira — lecteur de radios Internet (PWA)

> « Omnira » est un nom provisoire : tout renommage se fait en une commande (voir [Nom et domaine](#nom-et-domaine)).

Application principalement statique : HTML, CSS et JavaScript natif, Bootstrap 5.3.3. Les dépendances frontend sont hébergées dans `assets/vendor/`. La météo utilise Open-Meteo via une Cloudflare Pages Function (`functions/api/weather.js`) et un module partagé avec le serveur Express de développement (`functions/_shared/weather.js`). Aucun compte ni secret API n'est nécessaire pour l'API gratuite non commerciale. Déployé sur Cloudflare Pages, installable comme application (PWA) et empaqueté en application Android (TWA, `.well-known/assetlinks.json`).

## Arborescence

```
index.html                 application (une seule page, vues #accueil / #radios / #favoris)
404.html                   page d'erreur (sinon Cloudflare Pages renverrait index.html en 200 pour toute adresse)
privacy-policy.html, legal-notice.html, terms-of-use.html    pages légales (anglais)
manifest.webmanifest       PWA (nom, icônes, captures, raccourcis)
service-worker.js          cache de l'interface (jamais des flux audio)
_headers                   en-têtes Cloudflare Pages : CSP, sécurité, cache
robots.txt, sitemap.xml    référencement
site.config.json           nom, slogan, domaine, package Android (lu par tools/rebrand.mjs)
assets/
  css/                     style.css (thèmes clair/sombre), legal.css
  js/theme-init.js         applique le thème avant l'affichage (pas de flash)
  js/i18n.js               moteur de traduction
  js/locales/en.js, fr.js  textes de l'interface
  js/stations.js           sélection éditoriale pour l'accueil et secours hors ligne
  js/ads.js                infrastructure Google AdSense + Consent Mode v2
  js/app.js                logique du lecteur et exploration mondiale
  logos/                   logos des stations (hébergés localement)
  icons/, images/          icônes de l'app, captures, og-image.jpg (aperçu de partage)
  vendor/                  Bootstrap 5.3.3, sous-ensemble Bootstrap Icons 1.11.3, hls.js 1.7.3 (+ licences)
tools/                     scripts de maintenance (Node / Python, non nécessaires au site)
functions/api/stations.js  endpoint annuaire mondial Radio Browser Cloudflare Pages
functions/api/weather.js   endpoint météo Cloudflare Pages en production
functions/_shared/         logique partagée (http.js, radio-directory.js, weather.js)
tests/                     tests unitaires (*.test.mjs) et test navigateur (smoke.mjs)
```

## Ajouter une station

Dans `assets/js/stations.js`, copier un bloc existant (le commentaire en tête du fichier décrit chaque champ) :

```js
{
  id: "ma-radio",                                  // unique, ne plus jamais le changer (favoris/historique)
  name: "Ma Radio",
  country: "France",                               // en anglais : le drapeau est généré automatiquement
  language: "French",                              // plusieurs : "French / Arabic" ; "Instrumental" = sans paroles ; "Mixed"
  genre: "Pop, Hits",                              // en anglais, séparés par des virgules
  streamUrl: "https://exemple.org/flux.mp3",       // HTTPS obligatoire en pratique ; MP3, AAC ou HLS (.m3u8)
  logoUrl: "assets/logos/ma-radio.png",            // facultatif (fichier local de préférence)
  website: "https://exemple.org"                   // facultatif
}
```

Puis vérifier : `node tools/check-streams.mjs ma-radio` (lit le flux dans un vrai Chromium via l'application).

- Les genres sont regroupés en **familles** (Pop et tubes, Rock, Électro, Classique, Info et débats, Culture, Spirituel…) par
  mots-clés (`FAMILIES` en haut de `app.js`). Ces familles servent à la fois aux cartes de l'accueil et au filtre « Genre ».
- Les **activités** (concentration, sport, sommeil…) sont déduites de la même façon (`THEMES`), ou forcées avec `themes: ["focus"]`.
- Les flux **HLS** (`.m3u8`) sont lus nativement quand le navigateur sait le faire (Safari, Chrome récent), sinon par hls.js,
  chargé à la demande uniquement.
- Les flux **HTTP** sont bloqués par les navigateurs sur un site HTTPS : 3 stations sont désactivées pour cette raison
  (en commentaire à la fin de `stations.js`, à réactiver si une adresse HTTPS est trouvée).

## Nom et domaine

Le nom, le slogan et le domaine sont définis dans `site.config.json`. Pour les changer partout (pages, manifest, traductions,
pages légales, sitemap, balises de partage, données structurées) :

```bash
node tools/rebrand.mjs --name "NouveauNom" --tagline "Nouveau slogan." --domain nouveaunom.app
node tools/make-og-image.mjs      # régénère l'image de partage avec le nouveau nom (Playwright requis)
node tests/smoke.mjs              # vérifie que tout fonctionne
```

Le domaine actuel est `omnira-88c.pages.dev` (adresse de l'application Android).
`--dry-run` liste les fichiers concernés sans rien modifier. Le package Android (`--android-package`) ne doit être changé
qu'avant la première publication sur le Play Store.

## Application Android (Google Play)

L'application [com.weblocalis.omnira](https://play.google.com/store/apps/details?id=com.weblocalis.omnira) est une
TWA (Trusted Web Activity) qui affiche **https://omnira-88c.pages.dev**. Conséquences :

- `.well-known/assetlinks.json` doit rester servi sur cette adresse, avec l'empreinte SHA-256 de la clé de **signature
  d'application Play** (Play Console > Intégrité de l'application). Sinon, une barre d'adresse apparaît dans l'app.
- **Ne jamais rediriger `omnira-88c.pages.dev` vers un autre domaine** tant que l'app publiée pointe dessus : une redirection
  vers une autre origine casse la vérification de la TWA. Après l'achat d'un domaine, ajouter le domaine dans Cloudflare
  Pages (les deux adresses servent alors le même site), lancer `tools/rebrand.mjs --domain …` (les balises `canonical`
  évitent le contenu dupliqué), puis publier une mise à jour de l'app pointant vers le nouveau domaine, avec le même
  `assetlinks.json` servi sur les deux.
- Le package `com.weblocalis.omnira` est définitif. Le nom affiché de l'app peut changer (fiche Play + `rebrand.mjs`).
- Toute modification du site est immédiatement visible dans l'app, sans nouvelle version sur le Play Store.
- Le lien « Google Play » du pied de page n'apparaît que dans un navigateur, jamais dans l'app installée.
- La fiche Play renvoie à `/privacy-policy` : compléter les marqueurs `[…]` des pages légales.

## Déploiement (Cloudflare Pages)

1. Workers & Pages > Create > Pages > Connect to Git, choisir ce dépôt.
2. Framework preset **None**, Build command **vide**, Build output directory **`/`**. Aucun workflow GitHub Actions n'est requis.
3. Aucune variable secrète n'est nécessaire pour la météo Open-Meteo. L'API gratuite est limitée à un usage non commercial (10 000 appels/jour maximum) ; tout usage commercial ou avec publicité nécessite une licence commerciale Open-Meteo. Vérifier les conditions avant d'activer AdSense ou toute monétisation.
4. Après l'achat du domaine : Pages > Custom domains > ajouter le domaine, puis `node tools/rebrand.mjs --domain …`, commit.
5. Ne pas rediriger `omnira-88c.pages.dev` vers le nouveau domaine (voir « Application Android »).
6. Déclarer le site dans Google Search Console et y soumettre `https://<domaine>/sitemap.xml`.

Cloudflare Pages détecte automatiquement le dossier `functions/` : la route `GET /api/weather` est publiée comme Function. Le serveur Express reste disponible pour le développement local avec `npm start` ; il utilise le même proxy Open-Meteo sans variable d'environnement. Cloudflare Pages sert les pages sans extension (`/privacy-policy.html` → `/privacy-policy`). À chaque modification d'un fichier frontend précaché, incrémenter `CACHE_VERSION` dans `service-worker.js`.

## Sécurité et confidentialité

- **CSP stricte** (`_headers`) : styles, polices et code applicatif depuis le site ; les scripts et cadres officiels Google AdSense sont autorisés dans la CSP pour l'activation publicitaire, sans script ni style inline.
  Les flux audio (`media-src https:`) et HLS (`connect-src https:`) restent autorisés vers toutes les radios.
- Favoris, historique, réglages, consentement publicitaire (`radio.adConsent`) et météo locale (`radio.weatherLocation`) restent dans le `localStorage` de l'appareil.

## Publicité Google AdSense (prête à activer)

L'infrastructure publicitaire est intégrée (`assets/js/ads.js`, `ads.txt`, emplacements `#ad-home-container` et `#ad-catalog-container`, bannière Consent Mode v2 et gestion du consentement dans Paramètres) et reste **masquée tant qu'aucun compte éditeur n'est renseigné**.

Pour activer Google AdSense :
1. Ouvrir `assets/js/ads.js`, renseigner `publisherId` (`'ca-pub-XXXXXXXXXXXXXXXX'`) ainsi que les identifiants `slots.home` et `slots.catalog`, puis passer `enabled` à `true`.
2. Compléter le fichier `ads.txt` à la racine du projet (servi sur `/ads.txt`) avec votre identifiant éditeur `pub-XXXXXXXXXXXXXXXX`.
3. Remplacer les marqueurs `[…]` dans `privacy-policy.html` et `legal-notice.html` avant de soumettre le site à la validation AdSense.

## Traductions

Interface en anglais et en français (détection automatique, choix dans Paramètres). Pour ajouter une langue : copier
`assets/js/locales/en.js` en `<code>.js`, traduire les valeurs, ajouter la balise `<script>` dans `index.html` et le fichier
dans `APP_FILES` (`service-worker.js`). Les noms et informations des stations ne sont pas traduits. Les pages légales
n'existent qu'en anglais.

## Outils

| Commande | Rôle |
|---|---|
| `npm test` | Tests unitaires Node.js (annuaire mondial Radio Browser et API météo Open-Meteo) |
| `node tests/smoke.mjs` | Test dans Chromium : accueil, catalogue, filtres, recherche, favoris, thème, langue, pages légales, 404, absence d'erreur CSP |
| `node tools/check-streams.mjs [ids…]` | Lit chaque flux dans Chromium et signale ceux qui ne passent pas (`NOHLS=1` force hls.js) |
| `node tools/rebrand.mjs …` | Renomme l'app / fixe le domaine partout |
| `node tools/make-og-image.mjs` | Génère `assets/images/og-image.jpg` (1200×630) |
| `python3 tools/build-icons.py` | Régénère le sous-ensemble d'icônes après l'ajout d'une icône `bi-…` |

Les tests unitaires utilisent le runner intégré à Node.js : aucune dépendance supplémentaire. Les scripts navigateur nécessitent Playwright : `npm i -g playwright && npx playwright install chromium`.

## Interruptions audio (appels, WhatsApp, GPS)

Chrome Android gère seul le focus audio : il met en pause ou baisse le son quand une autre application parle, puis reprend.
Une pause qui ne vient pas d'un bouton de l'app est traitée comme une interruption (état « Interrompu ») : le flux est
conservé pour permettre la reprise ; après plus de 20 s, il est relancé pour revenir au direct. La notification Android
(Media Session) affiche la station avec Lecture/Pause. Une PWA ne peut pas savoir *pourquoi* la lecture s'est arrêtée.

## Limitations connues

- Certaines radios sont géo-restreintes (ex. Hotmix hors de France, peut-être Europa Plus hors de Russie).
- Pas de titre du morceau en cours (métadonnées ICY non accessibles depuis l'élément audio).
- Pas d'écoute hors ligne (seule l'interface est en cache).
- Les pages légales contiennent des marqueurs `[…]` à compléter avant publication (rechercher `legal-placeholder`).
