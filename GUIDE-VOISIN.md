# Installer Partajoie chez vous

Partajoie sert à prêter, donner et vendre entre voisins. Avec votre propre installation, vos données restent chez vous, et vous ne partagez que les groupes de votre choix. Si l'installation d'un voisin s'arrête, les groupes que vous avez en commun continuent chez vous.

**Vous voulez seulement utiliser l'appli ?** N'installez rien : demandez une invitation à un voisin.

## Ce qu'il faut

- **Une petite machine Linux toujours allumée :** Raspberry Pi 4 ou 5 (système 64 bits), mini-PC ou vieux PC.
- **Environ 5 Go de place.**
- **Une adresse publique en https :** l'installateur en crée une gratuitement avec [Tailscale](https://tailscale.com). Rien à régler sur la box. Il suffit d'un compte Google, Microsoft, Apple ou GitHub.

Comptez une demi-heure.

## 1. Installer

Dans un terminal, sur cette machine :

```
git clone https://github.com/voonet-cmyk/partajoie.git
cd partajoie
./install.sh
```

Votre voisin vous a donné un fichier `partajoie.tar.gz` ? Alors plutôt :

```
tar xzf partajoie.tar.gz
cd partajoie
./install.sh
```

L'installateur pose quelques questions ; en cas de doute, appuyez sur Entrée. Il peut afficher des liens Tailscale : ouvrez-les pour vous connecter et accepter « Funnel ».

À la fin, il affiche **l'adresse de votre appli** et **un code**. Notez-les.

## 2. Créer votre compte

1. Ouvrez l'adresse affichée.
2. Cliquez sur « créez le premier compte » et saisissez le code.
3. Sur votre téléphone, ouvrez la même adresse et installez l'appli : menu du navigateur, « Installer l'application » (Android), ou Partager, « Sur l'écran d'accueil » (iPhone).

**Mot de passe oublié ?** Les personnes inscrites chez vous passent par l'écran de connexion, et vous validez leur demande dans « Mon compte ». Pour le vôtre, dans le dossier `partajoie` : `docker compose exec api node reset-password.js votre-identifiant`.

## 3. Partager un groupe avec un voisin

**Pour recevoir le sien :**
1. Il ouvre son groupe, touche « Partager avec une autre installation » et vous envoie le code **en privé**.
2. Chez vous : « Mes cercles », puis « Héberger le groupe d'une autre installation ». Collez le code.

Le groupe apparaît avec tous ses objets. Le code est valable 24 heures, une seule fois.

**Pour partager le vôtre,** c'est l'inverse. Vos autres groupes restent chez vous.

**À savoir :** chaque personne qui héberge un groupe peut en lire et en modifier tout le contenu. Ne partagez qu'avec des gens de confiance.

## Ensuite

| Pour… | Faites… |
|---|---|
| Mettre à jour (installé avec git) | `./install.sh` dans le dossier `partajoie` |
| Mettre à jour (installé avec un fichier) | décompresser le nouveau fichier au même endroit, puis `./install.sh` |
| Arrêter | `docker compose down` |
| Redémarrer | `docker compose up -d` |
| Voir ce qui ne va pas | `docker compose logs --tail 50 api` |

**Sauvegardez** de temps en temps le dossier `data` et le fichier `.env` :

```
docker compose stop
sudo tar czf ~/sauvegarde-partajoie.tar.gz data .env
docker compose start
```

Ne remettez jamais la même sauvegarde en marche sur deux machines à la fois.

## En cas de problème

- **« Adresse publique ne répond pas » :** la première fois, cela peut prendre dix minutes. Relancez `./install.sh`.
- **« Installation injoignable » en collant un code :** l'une des deux adresses n'est pas accessible d'Internet. Essayez-les depuis un téléphone en 4G.
- **« L'horloge d'une des deux installations est fausse » :** `sudo timedatectl set-ntp true`.
- **« permission denied » avec docker :** mettez `sudo` devant la commande.

## Vos responsabilités

Si d'autres personnes s'inscrivent chez vous, vous détenez leurs données (nom, objets, prêts). Prévenez-les, et supprimez-les si elles le demandent.
