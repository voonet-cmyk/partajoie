# Partajoie : prêter, donner et vendre entre voisins

Vocabulaire : les utilisateurs sont des **Réutiles**, les cercles s'appellent **les Emprunteurs Agréés**, et la liste des prêts s'intitule **Heureux Prêts et demandes**.

Application web installable (PWA) qui fonctionne sur Android, iPhone et PC.
Données hébergées chez vous (CouchDB), organisées en **groupes d'Emprunteurs Agréés** (famille, rue, quartier…), avec suivi des prêts par **QR code**.

## Ce que fait la version 1

- Objets : à donner, à prêter, à vendre, ou service proposé, avec photo, catégorie, état, prix.
- Un objet peut être visible dans un ou plusieurs Emprunteurs Agréés.
- Cercles avec **parrainage** : un Réutile invite par code, lien ou QR code. On sait qui a invité qui.
- Administrateurs de groupe : retirer un Réutile, nommer un autre administrateur, régler qui peut inviter.
- **Prêts** : étiquette QR par objet (imprimable). Scanner l'étiquette ouvre la fiche, puis « Prêter à… » ou « Objet rendu ». Date de retour prévue, retards signalés.
- **Demandes** : un Réutile demande un objet, le propriétaire accepte ou refuse avec un petit message.
- **Livres par ISBN** : dans « Ajouter », le bouton 📷 scanne le code-barres au dos du livre (ou saisissez l'ISBN) ; titre, auteur, éditeur et couverture se remplissent seuls. L'appli signale si vous avez déjà ce livre ou si un Réutile de vos Emprunteurs Agréés l'a. La page « Scanner » reconnaît les étiquettes QR comme les ISBN.
- **Étiquettes en lot** : « Scanner » puis « Imprimer des étiquettes vierges » (24 à 140 par page A4, quatre tailles). Collez-les sur vos objets, puis, en ajoutant chaque objet, bouton « Scanner une étiquette » pour la lui attribuer. Une étiquette libre scannée propose de créer l'objet.
- **Changer le QR code** d'un objet déjà enregistré : sur sa fiche, « Changer le QR code », puis scanner une autre étiquette ou en créer une. Si elle est sur un autre de vos objets, les deux sont échangées.
- **Prêter ou donner sans scanner** : « Prêts » puis « Prêter ou donner un objet » : on choisit le groupe, la personne, puis l'objet.
- **Le prêt est validé par l'emprunteur** : un prêt à un Réutile reste « en attente » jusqu'à ce qu'il confirme avoir reçu l'objet (pastille sur « Prêts »). S'il refuse, l'objet redevient disponible. **Les dons et les ventes à un Réutile se valident de la même façon** (bouton « Reçu »), et **le retour d'un objet est confirmé par l'autre partie** : l'emprunteur clique « Je l'ai rendu » et le prêteur confirme (ou l'inverse). Tant que l'autre n'a pas confirmé, l'objet reste prêté ; il peut répondre « Pas encore ». Un prêt à quelqu'un qui n'a pas l'appli est actif tout de suite. Les règles sont appliquées par CouchDB : le prêteur ne peut pas valider à la place de l'emprunteur.
- **Demander un objet** : la demande est envoyée aux cercles choisis ; celui qui a l'objet l'enregistre pour y répondre.
- **Cercles sans confirmation** : réglage par groupe. L'emprunteur enregistre lui-même son emprunt, et chacun peut clore le retour. Les dons et ventes se confirment toujours.
- **Invitations** : jusqu'à 50 personnes par code, lien et QR code. Le code ressemble à `ABEILLE-7K2P` (un mot de la nature, de la récup ou de la bonne humeur, puis 4 caractères). Il vaut mieux limiter le nombre de personnes et la durée quand c'est possible : un code court est plus facile à deviner qu'un code de 10 caractères, même si le nombre d'essais est limité.
- Paiement **de la main à la main** uniquement (rien n'est géré dans l'appli).
- **Hors ligne** : l'appli et vos données restent consultables sans réseau, les modifications sont envoyées au retour du réseau.
- Chaque groupe est une base de données à part : c'est ce qui permettra plus tard de répliquer un groupe vers un autre Raspberry Pi.

## Installation

Sur une machine Linux toujours allumée (Raspberry Pi 64 bits, mini-PC…), pour installer comme pour mettre à jour :

```
curl -fsSL https://raw.githubusercontent.com/voonet-cmyk/partajoie/main/install.sh | bash
```

Pas à pas complet, **avec les étapes Tailscale** : [GUIDE-VOISIN.md](GUIDE-VOISIN.md).

Vérification de sécurité facultative, sur une installation neuve seulement : `./scripts/smoke-test.sh`.

## Simulation

`demo/demo.sh start` crée deux installations fictives qui partagent un groupe (ports 8191 et 8192), avec objets, prêts et demandes. `demo/demo.sh panne camille` et `retour camille` simulent une panne, `stop` efface tout.

### Accès depuis les téléphones : il faut du HTTPS

- Sans HTTPS, l'appli fonctionne dans le navigateur, mais **le scanner intégré, l'installation sur l'écran d'accueil et le mode hors ligne sont désactivés** par les navigateurs.
- L'appareil photo du téléphone peut quand même scanner les étiquettes : elles ouvrent la fiche dans le navigateur.
- L'installateur crée une adresse https gratuite avec **Tailscale Funnel** : les étapes sont dans [GUIDE-VOISIN.md](GUIDE-VOISIN.md#2-les-étapes-tailscale). Avec un nom de domaine déjà relié (reverse proxy ou tunnel), utilisez `--url https://votre.adresse`. L'adresse est dans `PUBLIC_URL` du fichier `.env` et sert aux invitations et aux QR codes. **Les étiquettes déjà imprimées contiennent l'ancienne adresse** si vous la changez : choisissez-la avant d'imprimer.
- N'ouvrez pas d'autres ports de la box que celui du proxy ou du tunnel. CouchDB n'est volontairement pas exposé : seul nginx le joint, et il ne laisse passer que les bases des Emprunteurs Agréés.

## Plusieurs installations, des groupes en commun

Chaque voisin peut avoir sa propre installation ; on ne partage que les groupes choisis. Dans le groupe, un administrateur clique « Partager avec une autre installation » et envoie le code (24 h, usage unique). Le propriétaire de l'autre installation le colle dans « Mes cercles », « Héberger le groupe d'une autre installation ».

- Chaque hôte a une copie complète et tire les nouveautés de tous les autres (`api/federation.js`). Pas de chef : si l'un s'arrête, les autres continuent, et il se rattrape à son retour.
- Un hôte peut techniquement lire et modifier tout le groupe : ne partager qu'avec quelqu'un de confiance.
- `PUBLIC_URL` doit être une adresse https joignable depuis Internet. `SERVER_NAME` (facultatif) est le nom montré aux autres.
- Les identifiants sont en interne « nom@empreinte-du-serveur ». La clé du serveur est dans CouchDB : ne jamais faire tourner deux installations avec la même copie des données.
- Test complet : `tests/federation/run.sh` (trois installations jetables).

## Sauvegardes (important)

Toutes les données sont dans `data/couchdb/` (et le fichier `.env`). Sauvegardez ces deux éléments, par exemple vers le NAS :

```
docker compose stop couchdb && cp -a data /chemin/du/nas/partage-sauvegarde-$(date +%F) && docker compose start couchdb
```

À automatiser (cron) avant d'ouvrir l'appli à d'autres personnes.

## Recherche des livres (ISBN)

La recherche est faite par le serveur (vos Réutiles n'envoient rien à Google), auprès de Google Books puis d'Open Library, et mémorisée dans la base `partage_app` : un livre déjà cherché ne sort plus du serveur. Le serveur doit donc pouvoir joindre `www.googleapis.com` et `openlibrary.org` en HTTPS. S'il n'y arrive pas, l'appli le dit et on saisit titre et auteur à la main ; rien n'est bloqué. Le décodage des codes-barres utilise la lecture native du téléphone quand elle existe, sinon une bibliothèque (ZXing, 336 Ko) chargée seulement à la première utilisation.

## Mise à jour

Remplacez les fichiers du dossier (sauf `data/` et `.env`), puis `chmod -R a+rX web` et `docker compose up -d --build`. Sur les téléphones, fermez puis rouvrez l'appli une fois pour qu'elle charge la nouvelle version. Les règles d'écriture des Emprunteurs Agréés sont remises à jour automatiquement au démarrage.

## Organisation des fichiers

| Dossier / fichier | Rôle |
|---|---|
| `docker-compose.yml` | Les 3 services : CouchDB, API, nginx |
| `nginx/default.conf` | Sert l'appli, relaie l'API et la synchronisation, bloque le reste de CouchDB |
| `api/` | Comptes, Emprunteurs Agréés, invitations (aucune dépendance externe) |
| `api/validate_doc_update.js` | Règles d'écriture : seul le propriétaire modifie son objet ou ses prêts |
| `web/` | L'appli (HTML/JS/CSS, bibliothèques PouchDB, QR et jsQR incluses, pas de compilation) |
| `scripts/smoke-test.sh` | Vérification de sécurité sur le vrai CouchDB |

## Ce qui a été testé, et ce qui ne l'a pas été

Testé : l'API (inscription, invitations à usage unique, Emprunteurs Agréés, rôles, départ, suppression, mot de passe), les droits d'écriture, et le parcours complet dans un navigateur (compte, groupe, objet avec photo, QR, prêt, retour, invitation d'une seconde personne, demande acceptée, objet créé hors ligne puis synchronisé).

**Non testé : Docker et le vrai CouchDB.** Ces tests ont été faits contre un serveur compatible CouchDB (Docker n'était pas disponible dans l'environnement de développement). Ce serveur de remplacement ignore les modifications répliquées dès qu'une règle d'écriture existe ; ce comportement est propre à ce serveur et un vrai CouchDB le gère normalement, mais **c'est le premier point à vérifier chez vous** : après le script de vérification, créez un objet sur un téléphone, modifiez-le (prêtez-le), et contrôlez qu'il est à jour sur un second appareil. Si ce n'est pas le cas, le problème viendrait de ce point, à me signaler.

**Livres : testés avec de faux serveurs Google Books / Open Library** (l'environnement de développement n'a pas d'accès Internet) : lecture du code-barres par la caméra, ISBN-10 et ISBN-13, repli sur Open Library, livre introuvable, doublons, couverture, cache. **Le premier test réel est chez vous** : scannez un livre et vérifiez que le titre apparaît. Si « Recherche indisponible » s'affiche, regardez `docker compose logs api` (ligne « Recherche ISBN »).

## Limites connues de la version 1

- Pas de messagerie : une demande reçoit une réponse courte, la suite se règle entre vous.
- Pas de notifications : les demandes et retards apparaissent dans l'onglet « Prêts » (pastille rouge).
- Un Réutile retiré d'un groupe perd l'accès, mais ce qu'il avait déjà synchronisé sur son appareil peut y rester.
- Pas de modification du nom affiché ni de suppression de compte (à ajouter avant une ouverture large, obligation RGPD).
- Pas de réplication vers un second Raspberry Pi ni de partage de Emprunteurs Agréés entre installations de plusieurs foyers : c'est l'étape suivante. L'architecture (un groupe = une base CouchDB) a été pensée pour cela.
- Données personnelles de tiers : dès que des voisins s'inscrivent, vous êtes responsable de leurs données. Prévoyez une page de confidentialité et un moyen de contact avant d'ouvrir largement.

## Licence

Partajoie est un logiciel libre sous licence [GNU AGPL-3.0 ou ultérieure](LICENSE) : vous pouvez l'utiliser, le modifier et le redistribuer. Si vous en proposez une version modifiée, même seulement en ligne, vous devez en partager le code avec ses utilisateurs.

Les bibliothèques de `web/vendor/` gardent leur propre licence libre (Apache-2.0 ou MIT).
