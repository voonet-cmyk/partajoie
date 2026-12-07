# La carte mémoire prête à l'emploi

Pour avoir son Partajoie sans écran, clavier ni terminal : on grave une carte, on branche, on ouvre une page.

> **À essayer.** La carte a été testée dans un Raspberry Pi émulé et l'installation dans une machine virtuelle, pas encore sur un vrai Raspberry Pi.

## Ce qu'il faut

- Un **Raspberry Pi 4 ou 5** (2 Go de mémoire ou plus) et son alimentation.
- Une **carte microSD de 16 Go ou plus**. Tout son contenu sera effacé.
- Un **câble réseau** entre le Raspberry Pi et la box (pas de wifi).
- Le fichier **`partajoie-carte.img.xz`**, à télécharger dans le Partajoie d'un voisin : « Mon compte », « La carte mémoire prête à l'emploi ».

## 1. Graver la carte

1. Sur un ordinateur, installez [Raspberry Pi Imager](https://www.raspberrypi.com/software/).
2. Choisissez votre modèle, puis, comme système, **« Utiliser une image personnalisée »** (*Use custom*) et le fichier `partajoie-carte.img.xz`.
3. Choisissez la carte microSD et lancez l'écriture. S'il propose de personnaliser les réglages, répondez **non**.

## 2. Brancher

Mettez la carte dans le Raspberry Pi, branchez le câble réseau, puis l'alimentation. Attendez cinq minutes.

## 3. Ouvrir la page

Sur un téléphone connecté au wifi de la maison, ouvrez **http://partajoie.local** et laissez-vous guider : votre prénom, deux boutons Tailscale, puis la création de votre compte. Comptez une demi-heure, surtout de l'attente.

La page ne s'ouvre pas ? Cherchez l'appareil « partajoie » dans la liste de la box et ouvrez `http://` suivi de son adresse (par exemple `http://192.168.1.50`).

## Ensuite

La même page montre si tout va bien, met à jour Partajoie et reconnecte Tailscale. Elle n'est visible que depuis la maison. Les correctifs de sécurité du système s'installent seuls.

**Une carte mémoire finit par s'user, et rien n'est sauvegardé tout seul.** Partager ses cercles avec un voisin en garde une copie chez lui, mais pas les comptes ni les cercles non partagés.

Tant que votre compte n'est pas créé, toute personne sur le réseau de la maison peut le créer à votre place : faites-le tout de suite.

## Fabriquer l'image

`carte/fabriquer.sh` (il faut Docker) télécharge Raspberry Pi OS Lite, vérifie son empreinte et y ajoute un fichier de premier démarrage, qui installe l'assistant [`assistant.py`](assistant.py). Rien d'autre n'est modifié.
