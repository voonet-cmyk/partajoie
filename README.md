# Partajoie

**Partage et réjouis-toi… ça fera ça de moins à acheter.**

Une appli pour prêter, donner, vendre et rendre service entre voisins, amis et famille. Elle marche sur Android, iPhone et ordinateur, s'installe sur l'écran d'accueil, et **les données restent chez vous**, sur un Raspberry Pi ou un mini-PC.

| Vous voulez… | C'est ici |
|---|---|
| seulement utiliser l'appli | demandez une invitation à quelqu'un qui l'a déjà |
| l'installer chez vous | [GUIDE-VOISIN.md](GUIDE-VOISIN.md), pas à pas |
| l'installer sans terminal, sur un Raspberry Pi | [carte/README.md](carte/README.md), la carte mémoire prête à l'emploi (version d'essai) |
| savoir vous en servir | l'aide intégrée : le bouton **?** en haut de l'appli |

## Ce qu'elle fait

Dans l'appli, les utilisateurs s'appellent des **Réutiles**, et les cercles (ou groupes) sont des **Emprunteurs Agréés**.

### Les cercles
- Chaque cercle (famille, rue, amis…) ne voit que ses propres objets. Un objet peut être dans plusieurs cercles.
- On y entre sur **invitation** : un code du type `ABEILLE-7K2P`, un lien ou un QR code, limités en durée et en nombre de personnes.
- À la création d'un cercle, on choisit parmi ses objets déjà enregistrés ceux à y partager.
- Les administrateurs nomment, retirent, et décident qui peut inviter.
- **Compteurs** : les transactions du cercle, les prêts et les emprunts de chacun.

### Les objets
- À donner, à prêter, à vendre, ou un service, avec photo, catégorie et état. Les ventes se règlent **de la main à la main**.
- Recherche, filtres (type, catégorie, cercle) et affichage en galerie ou en liste.
- **Livres** : scannez le code-barres, l'appli cherche le titre, l'auteur et la couverture.
- **Étiquettes QR** : une par objet, ou des planches A4 à imprimer d'avance (24 à 140 étiquettes). Scanner l'étiquette ouvre la fiche. On peut en changer.

### Les prêts
- **Confirmés par les deux** : l'un déclare le prêt, le don, la vente ou le retour, l'autre confirme.
- **Cercles sans confirmation**, au choix de leurs administrateurs : on emprunte en une touche, et l'un ou l'autre enregistre le retour. Les dons et les ventes se confirment toujours.
- Date de retour prévue, retards signalés. On peut aussi prêter à quelqu'un qui n'a pas l'appli.

### Les demandes
- **Un objet publié** : envoyez un message à son propriétaire, qui accepte ou refuse.
- **Un objet que personne n'a publié** : envoyez une demande aux cercles de votre choix. Celui qui l'a touche « J'ai ça » et l'enregistre.

### Et aussi
- **Hors ligne** : tout reste consultable sans réseau, et les modifications partent à son retour.
- **Plusieurs maisons** : un cercle peut être hébergé par plusieurs installations. Si l'une s'arrête, les autres continuent.
- **Mot de passe oublié** : on le demande depuis l'écran de connexion, et la personne qui héberge l'appli valide.

## Installation

Sur une machine Linux 64 bits toujours allumée (Raspberry Pi, mini-PC…) :

```
curl -fsSL https://raw.githubusercontent.com/voonet-cmyk/partajoie/main/install.sh | bash
```

La même ligne sert à **mettre à jour**. L'installateur ajoute ce qui manque (Docker, Tailscale) et crée une adresse https gratuite. Le détail, étapes Tailscale et sauvegardes comprises, est dans [GUIDE-VOISIN.md](GUIDE-VOISIN.md).

Options, après `bash -s --` :

| Option | Effet |
|---|---|
| `--url https://…` | utiliser une adresse https déjà prête, sans Tailscale |
| `--local` | essai sur le réseau de la maison seulement |
| `--name "Chez Paul"` | nom de l'installation, montré aux autres |
| `--owner Paul` | prénom à appeler en cas de mot de passe oublié |
| `--port 8190`, `--dir dossier`, `--yes` | port, dossier, aucune question |

**Pourquoi https ?** Sans lui, les navigateurs bloquent le scanner intégré, l'installation sur l'écran d'accueil et le mode hors ligne.

**Choisissez l'adresse avant d'imprimer des étiquettes** : elle est inscrite dans les QR codes.

### Réglages

Dans le fichier `.env`, créé par l'installateur. Après une modification : `docker compose up -d`.

| Variable | Rôle |
|---|---|
| `PUBLIC_URL` | adresse publique (invitations, QR codes, liaison entre installations) |
| `SERVER_NAME` | nom de l'installation |
| `OWNER_NAME` | prénom à appeler en cas de mot de passe oublié |
| `WEB_PORT` | port local de l'appli |
| `SETUP_CODE` | code du tout premier compte |
| `CARTE_DIR` | dossier de l'image de la carte mémoire proposée au téléchargement |
| `COUCHDB_USER`, `COUCHDB_PASSWORD`, `COUCHDB_SECRET` | accès à la base de données : **à garder secrets** |

## Sécurité et vie privée

- Les règles (« seul le propriétaire modifie son objet », « l'autre doit confirmer »…) sont appliquées **par le serveur**, pas seulement par l'écran.
- CouchDB n'est pas exposé : nginx ne laisse passer que les bases des cercles, réservées à leurs membres. N'ouvrez aucun autre port que celui du proxy ou du tunnel.
- **La personne qui héberge peut techniquement tout lire**, et modifier les cercles partagés avec elle. Ne partagez un cercle qu'avec quelqu'un de confiance.
- Un Réutile retiré perd l'accès, mais ce qu'il a déjà sur son appareil peut y rester.
- La recherche de livres passe par le serveur (Google Books, puis Open Library) et garde les résultats en mémoire.
- Si d'autres s'inscrivent chez vous, vous êtes responsable de leurs données.

## Limites connues

- Pas de notifications sur le téléphone : il faut ouvrir l'appli.
- Pas de messagerie : une demande reçoit une réponse courte.
- Pas de changement de prénom ni de suppression de compte depuis l'appli.
- **Pas de sauvegarde automatique** : voir le [guide](GUIDE-VOISIN.md#ensuite).
- La carte mémoire n'a pas encore été essayée sur un vrai Raspberry Pi.

## Pour les développeurs

Pas de compilation : HTML, JavaScript et CSS, avec [PouchDB](https://pouchdb.com) dans le navigateur, [CouchDB](https://couchdb.apache.org) et une petite API Node.js sans dépendance sur le serveur.

| Fichier | Rôle |
|---|---|
| `docker-compose.yml` | les trois services : CouchDB, API, nginx |
| `install.sh` | installation et mise à jour |
| `web/` | l'appli ; à chaque changement, incrémenter `CACHE` dans `web/sw.js` |
| `web/js/store.js`, `web/js/views.js` | données et synchronisation ; écrans |
| `api/server.js` | comptes, cercles, invitations |
| `api/validate_doc_update.js` | règles d'écriture, réinstallées dans chaque cercle au démarrage de l'API |
| `api/federation.js` | cercles partagés entre installations |
| `nginx/default.conf` | sert l'appli, relaie l'API et la synchronisation, bloque le reste de CouchDB |
| `carte/` | la carte mémoire : assistant et fabrication de l'image |

Après une modification de l'API : `docker compose up -d --build && docker compose restart web`.

**Entre installations.** Un cercle est une base CouchDB. Chaque hôte en a une copie complète et tire les nouveautés des autres, sans chef. Un administrateur du cercle crée un code (24 heures, usage unique) que le propriétaire de l'autre installation colle chez lui. Les identifiants sont en interne de la forme « nom@empreinte-du-serveur » ; la clé du serveur est dans CouchDB, donc **ne faites jamais tourner deux installations avec la même copie des données**. Gardez toutes les installations à jour : une ancienne version ignore les nouveautés.

**Essayer et tester**, avec Docker :

| Commande | Effet |
|---|---|
| `demo/demo.sh start` | deux installations fictives qui partagent un cercle (ports 8191 et 8192) ; `panne camille`, `retour camille`, `stop` |
| `tests/federation/run.sh` | test des cercles partagés, sur trois installations jetables |
| `scripts/smoke-test.sh` | vérification des droits, **sur une installation neuve seulement** |

Les mots de passe présents dans `demo/`, `tests/` et `scripts/` sont fictifs et ne servent qu'à ces essais.

## Licence

Partajoie est un logiciel libre sous licence [GNU AGPL-3.0 ou ultérieure](LICENSE) : vous pouvez l'utiliser, le modifier et le redistribuer. Si vous en proposez une version modifiée, même seulement en ligne, vous devez en partager le code avec ses utilisateurs.

Les bibliothèques de `web/vendor/` gardent leur propre licence libre (Apache-2.0 ou MIT).
