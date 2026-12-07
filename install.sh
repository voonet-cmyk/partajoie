#!/usr/bin/env bash
# Installe (ou met à jour) Partajoie sur cette machine.
#
#   ./install.sh                     pose les questions utiles
#   ./install.sh --url https://…     adresse publique déjà prête (nom de domaine, reverse proxy)
#   ./install.sh --local             essai sur cette machine et le réseau de la maison seulement
#
# Autres options : --name "Chez Paul"  --port 8190  --dir dossier  --yes (aucune question)
set -euo pipefail

main() {
  local REPO=https://github.com/voonet-cmyk/partajoie.git
  local URL='' NAME='' PORT='' DIR='' YES='' LOCAL='' FUNNEL=''
  while [ $# -gt 0 ]; do
    case "$1" in
      --url) URL=${2:?}; shift 2 ;;
      --name) NAME=${2:?}; shift 2 ;;
      --port) PORT=${2:?}; shift 2 ;;
      --dir) DIR=${2:?}; shift 2 ;;
      --yes) YES=1; shift ;;
      --local) LOCAL=1; shift ;;
      -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
      *) stop "Option inconnue : $1" ;;
    esac
  done

  # ---------- Machine ----------
  [ "$(uname -s)" = Linux ] || stop "Il faut une machine sous Linux (Raspberry Pi, mini-PC, NAS avec Docker…)."
  case "$(uname -m)" in
    x86_64|aarch64|arm64) ;;
    *) stop "Processeur $(uname -m) non pris en charge : il faut un système 64 bits." ;;
  esac
  command -v curl >/dev/null || stop "Il manque « curl ». Installez-le, par exemple : sudo apt install curl"

  local SUDO=''
  [ "$(id -u)" -eq 0 ] || SUDO=sudo

  if ! command -v docker >/dev/null; then
    ask "Docker n'est pas installé. L'installer maintenant (script officiel get.docker.com) ?" || stop "Docker est nécessaire."
    local tmp; tmp=$(mktemp)
    curl -fsSL https://get.docker.com -o "$tmp"
    $SUDO sh "$tmp"
    rm -f "$tmp"
  fi
  DOCKER=docker
  if ! docker info >/dev/null 2>&1; then
    $SUDO docker info >/dev/null 2>&1 || stop "Docker ne répond pas. Est-il démarré ? (sudo systemctl start docker)"
    DOCKER="$SUDO docker"
  fi
  $DOCKER compose version >/dev/null 2>&1 || stop "Il manque Docker Compose (paquet docker-compose-plugin)."

  # ---------- Programme ----------
  local here=''
  if [ -f "${BASH_SOURCE[0]:-}" ]; then here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); fi
  if [ -n "$here" ] && [ -f "$here/docker-compose.yml" ]; then
    DIR=${DIR:-$here}
    mkdir -p "$DIR"
    DIR=$(cd "$DIR" && pwd)
    if [ "$DIR" = "$here" ] && [ -d "$here/.git" ] && [ -f "$here/.env" ]; then
      git -C "$here" pull -q --ff-only || say "⚠️  Mise à jour du programme impossible : je garde la version présente."
    fi
    if [ "$DIR" != "$here" ]; then
      (cd "$here" && tar c --exclude=./data --exclude=./.env --exclude=./.git --exclude=./couchdb .) | tar x -C "$DIR"
      mkdir -p "$DIR/couchdb"
      [ -f "$DIR/couchdb/local.ini" ] || cp "$here/couchdb/local.ini" "$DIR/couchdb/"
    fi
  else
    DIR=${DIR:-$HOME/partajoie}
    if [ -d "$DIR/.git" ]; then
      say "Mise à jour du programme dans $DIR"
      git -C "$DIR" pull --ff-only
    else
      command -v git >/dev/null || stop "Il manque « git ». Installez-le, par exemple : sudo apt install git"
      git clone -q "$REPO" "$DIR"
    fi
  fi
  cd "$DIR"
  chmod -R a+rX web nginx api 2>/dev/null || true

  # ---------- Réglages (première fois seulement) ----------
  if [ -f .env ]; then
    say "Réglages existants conservés ($DIR/.env)"
    # Adresse Tailscale : on la rouvre au besoin (sans effet si elle l'est déjà).
    local known; known=$(value PUBLIC_URL)
    case "$known" in
      https://*.ts.net) FUNNEL=443 ;;
      https://*.ts.net:*) FUNNEL=${known##*:} ;;
    esac
  else
    if [ -z "$PORT" ]; then
      for PORT in 8190 8290 8390 8490; do free_port "$PORT" && break; done
    fi
    free_port "$PORT" || stop "Le port $PORT est déjà utilisé : choisissez-en un autre avec --port."

    local BIND="127.0.0.1:$PORT"
    if [ -n "$LOCAL" ]; then
      BIND=$PORT
      URL=${URL:-http://$(hostname -I | awk '{print $1}'):$PORT}
    elif [ -z "$URL" ]; then
      setup_tailscale
    else
      case "$URL" in https://*) ;; *) stop "L'adresse publique doit commencer par https://" ;; esac
    fi
    if [ -z "$NAME" ] && [ -z "$YES" ]; then
      printf "\nNom de votre installation, montré à vos voisins (ex. Chez Paul) : " >/dev/tty
      read -r NAME </dev/tty
    fi
    NAME=$(printf '%s' "${NAME:-$(hostname)}" | tr -d '"$`\\\n' | cut -c1-40)
    (
      umask 077
      cat > .env <<EOF
# Fichier généré par install.sh : ne le partagez pas.
COUCHDB_USER=admin
COUCHDB_PASSWORD=$(rand 16)
COUCHDB_SECRET=$(rand 16)
# Code à saisir pour créer le TOUT PREMIER compte (le vôtre).
SETUP_CODE=$(rand 4)
# Adresse publique de l'appli (liens d'invitation, QR codes, liaison avec les autres installations).
PUBLIC_URL=${URL%/}
SERVER_NAME="$NAME"
WEB_PORT=$BIND
EOF
    )
  fi

  # ---------- Démarrage ----------
  say "Démarrage (quelques minutes la première fois)…"
  $DOCKER compose up -d --build --quiet-pull
  $DOCKER compose restart web >/dev/null 2>&1
  local port_spec; port_spec=$(value WEB_PORT); port_spec=${port_spec##*:}
  wait_for "http://127.0.0.1:$port_spec/api/status" 90 || stop "L'appli ne répond pas. Regardez : cd $DIR && $DOCKER compose logs api"
  local public; public=$(value PUBLIC_URL)

  if [ -n "$FUNNEL" ]; then
    say "Ouverture de l'adresse publique avec Tailscale Funnel…"
    echo "   Si Tailscale affiche un lien, ouvrez-le et acceptez d'activer Funnel."
    $SUDO tailscale funnel --bg "--https=$FUNNEL" "http://127.0.0.1:$port_spec"
  fi
  if [ "${public#https}" != "$public" ]; then
    if wait_for "$public/api/peer/hello" 90; then say "✅ Adresse publique vérifiée : $public"
    else say "⚠️  $public ne répond pas encore. Attendez quelques minutes, puis relancez $DIR/install.sh"; fi
  fi

  say "✅ Partajoie est installé dans $DIR"
  if grep -q '"setupNeeded":true' <<<"$(curl -fsS "http://127.0.0.1:$port_spec/api/status")"; then
    cat <<EOF

   1. Ouvrez        $public
   2. Cliquez sur   « créez le premier compte »
   3. Code          $(value SETUP_CODE)

EOF
  fi
  echo "   Mettre à jour : relancez ce script.    Arrêter : cd $DIR && $DOCKER compose down"
}

# Adresse https publique gratuite, sans toucher à la box.
setup_tailscale() {
  cat <<'EOF'

Pour les téléphones et pour relier votre installation à celles de vos voisins, il faut une adresse
publique en https. Le plus simple est Tailscale Funnel : gratuit, sans toucher à votre box.
(Vous avez déjà un nom de domaine ? Relancez avec --url https://votre.adresse)
EOF
  if ! command -v tailscale >/dev/null; then
    ask "Tailscale n'est pas installé. L'installer maintenant (script officiel tailscale.com) ?" || stop "Relancez avec --url, ou --local pour un simple essai."
    local tmp; tmp=$(mktemp)
    curl -fsSL https://tailscale.com/install.sh -o "$tmp"
    sh "$tmp"
    rm -f "$tmp"
  fi
  if ! tailscale status >/dev/null 2>&1; then
    say "Connexion à Tailscale : ouvrez le lien affiché et créez un compte (gratuit)."
    $SUDO tailscale up
  fi
  local host p used
  host=$(tailscale status --json | grep -o '"DNSName": *"[^"]*"' | head -1 | sed 's/.*: *"//; s/\.*"$//')
  [ -n "$host" ] || stop "Tailscale n'a pas donné de nom à cette machine (activez MagicDNS dans sa console)."
  used=$(tailscale serve status --json 2>/dev/null || true)
  for p in 443 8443 10000; do
    if ! grep -q ":$p\"" <<<"$used"; then FUNNEL=$p; break; fi
  done
  [ -n "$FUNNEL" ] || stop "Les trois ports publics de Tailscale (443, 8443, 10000) sont déjà pris."
  URL="https://$host"
  [ "$FUNNEL" = 443 ] || URL="$URL:$FUNNEL"
  echo
  echo "Adresse publique : $URL"
  echo "Elle sera visible sur Internet et imprimée sur vos étiquettes : ne la changez plus ensuite."
  ask "Continuer avec cette adresse ?" || stop "Installation annulée, rien n'a été ouvert."
}

say()  { printf '\n%s\n' "$*"; }
stop() { printf '\n❌ %s\n' "$*" >&2; exit 1; }
ask()  {
  [ -z "$YES" ] || return 0
  local r
  printf '\n%s [O/n] ' "$1" >/dev/tty
  read -r r </dev/tty
  case "$r" in [nN]*) return 1 ;; esac
}
rand() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
value() { sed -n "s/^$1=//p" .env | tr -d '"'; }
free_port() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
wait_for() {
  local i
  for ((i = 0; i < $2; i++)); do
    curl -fsS -m 5 "$1" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

main "$@"
