# Installer Partajoie chez vous

Partajoie sert à prêter, donner et vendre entre voisins. Avec votre propre installation, vos données restent chez vous, et vous ne partagez que les cercles de votre choix. Si l'installation d'un voisin s'arrête, les cercles que vous avez en commun continuent chez vous.

**Vous voulez seulement utiliser l'appli ?** N'installez rien : demandez une invitation à un voisin.

## Ce qu'il faut

- **Une petite machine Linux toujours allumée :** Raspberry Pi 4 ou 5 (système 64 bits), mini-PC ou vieux PC.
- **Environ 5 Go de place.**
- **Une adresse publique en https :** l'installateur en crée une gratuitement avec [Tailscale](https://tailscale.com). Rien à régler sur la box. Il suffit d'un compte Google, Microsoft, Apple ou GitHub.

**Vous n'aimez pas les terminaux ?** Avec un Raspberry Pi, il y a aussi une [carte mémoire prête à l'emploi](carte/README.md).

## 1. Coller une ligne

Dans un terminal, sur cette machine :

```
curl -fsSL https://raw.githubusercontent.com/voonet-cmyk/partajoie/main/install.sh | bash
```

Appuyez sur Entrée pour accepter, donnez votre prénom, et laissez faire. Il s'arrêtera une ou deux fois pour Tailscale : suivez l'étape 2.

(Il faut d'abord `curl` : s'il manque, `sudo apt install curl`.)

## 2. Les étapes Tailscale

Tailscale donne à votre appli une adresse du type `https://nom-de-la-machine.xxxx.ts.net`, gratuite et accessible de partout.

1. **Se connecter.** L'installateur affiche un lien `https://login.tailscale.com/…`. Ouvrez-le sur n'importe quel appareil (ordinateur ou téléphone) et connectez-vous avec Google, Microsoft, Apple ou GitHub : cela crée votre compte. Si la page propose « Connect », acceptez. L'installation reprend toute seule.
2. **Accepter Funnel.** Un second lien peut s'afficher, pour autoriser l'adresse publique. Ouvrez-le avec le même compte et acceptez.
3. **Patienter.** La première fois, l'adresse peut mettre dix minutes à fonctionner. Si l'installateur dit qu'elle ne répond pas encore, attendez, puis recollez la ligne de l'étape 1.
4. **Désactiver l'expiration : à ne pas oublier !** Sinon, au bout de six mois, votre appli devient inaccessible. Ouvrez la [liste de vos machines](https://login.tailscale.com/admin/machines), menu **⋯** à droite de la machine, puis **Disable key expiry**.

Vos voisins n'ont pas besoin de Tailscale : ils ouvrent simplement l'adresse. Ne renommez plus la machine ensuite, car l'adresse changerait, et les étiquettes déjà imprimées ne marcheraient plus.

**Vous avez déjà un nom de domaine** qui mène à cette machine en https ? Passez-vous de Tailscale :

```
curl -fsSL https://raw.githubusercontent.com/voonet-cmyk/partajoie/main/install.sh | bash -s -- --url https://votre.adresse
```

## 3. Scanner le QR code

À la fin, un QR code s'affiche. **Scannez-le avec votre téléphone**, choisissez un mot de passe : c'est fini. Touchez « Installer » pour mettre l'appli sur votre écran d'accueil.

**Mot de passe oublié ?** Les personnes inscrites chez vous passent par l'écran de connexion, et vous validez leur demande dans « Mon compte ». Pour le vôtre, dans le dossier `partajoie` : `docker compose exec api node reset-password.js votre-identifiant`.

## 4. Partager un cercle avec un voisin

**Pour recevoir le sien :**
1. Il ouvre son cercle, touche « Partager avec une autre installation » et vous envoie le code **en privé**.
2. Chez vous : « Mes cercles », puis « Héberger le groupe d'une autre installation ». Collez le code.

Le cercle apparaît avec tous ses objets. Le code est valable 24 heures, une seule fois.

**Pour partager le vôtre,** c'est l'inverse. Vos autres cercles restent chez vous.

**À savoir :** chaque personne qui héberge un cercle peut en lire et en modifier tout le contenu. Ne partagez qu'avec des gens de confiance.

## Ensuite

| Pour… | Faites… |
|---|---|
| Mettre à jour | coller la même ligne qu'à l'installation, puis fermer et rouvrir l'appli sur les téléphones |
| Arrêter (dans le dossier `partajoie`) | `docker compose down` |
| Redémarrer | `docker compose up -d` |
| Voir ce qui ne va pas | `docker compose logs --tail 50 api` |

Si vous partagez un cercle avec un voisin, **mettez à jour les deux installations** : une ancienne version ignore les nouveautés.

L'appli elle-même s'explique dans son aide : le bouton **?** en haut de l'écran.

**Sauvegardez** de temps en temps le dossier `data` et le fichier `.env` :

```
docker compose stop
sudo tar czf ~/sauvegarde-partajoie.tar.gz data .env
docker compose start
```

Ne remettez jamais la même sauvegarde en marche sur deux machines à la fois.

## En cas de problème

- **« Adresse publique ne répond pas » :** la première fois, cela peut prendre dix minutes. Collez de nouveau la ligne d'installation.
- **L'appli est devenue inaccessible après quelques mois :** l'accès Tailscale a sans doute expiré. Sur la machine elle-même (clavier et écran, ou réseau de la maison) : `sudo tailscale up --force-reauth`, ouvrez le lien, puis désactivez l'expiration (étape 2, point 4).
- **« Tailscale n'a pas donné de nom à cette machine » :** activez « MagicDNS » dans la [page DNS de Tailscale](https://login.tailscale.com/admin/dns), puis recollez la ligne.
- **« Installation injoignable » en collant un code :** l'une des deux adresses n'est pas accessible d'Internet. Essayez-les depuis un téléphone en 4G.
- **« L'horloge d'une des deux installations est fausse » :** `sudo timedatectl set-ntp true`.
- **« Le port … est déjà utilisé » :** ajoutez ` -s -- --port 8590` à la fin de la ligne d'installation.
- **« permission denied » avec docker :** mettez `sudo` devant la commande.

## Vos responsabilités

Si d'autres personnes s'inscrivent chez vous, vous détenez leurs données (nom, objets, prêts). Prévenez-les, et supprimez-les si elles le demandent.
