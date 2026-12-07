#!/bin/sh
# Génère le fichier .env avec des mots de passe aléatoires (à lancer une seule fois).
set -e
cd "$(dirname "$0")"

if [ -f .env ]; then
  echo ".env existe déjà : rien n'est modifié."
  exit 0
fi

rand() { openssl rand -hex "$1"; }

PUBLIC_URL="${1:-http://localhost:8080}"

cat > .env <<EOF
# Fichier généré par setup.sh - ne le partagez pas.
COUCHDB_USER=admin
COUCHDB_PASSWORD=$(rand 16)
COUCHDB_SECRET=$(rand 16)

# Code à saisir pour créer le TOUT PREMIER compte (le vôtre).
SETUP_CODE=$(rand 4)

# Adresse par laquelle l'appli sera ouverte (sert aux liens d'invitation et aux QR codes).
PUBLIC_URL=$PUBLIC_URL

# Port d'écoute sur vega
WEB_PORT=8080
EOF

chmod 600 .env
mkdir -p data/couchdb
echo "Fichier .env créé."
echo "Code de création du premier compte : $(grep SETUP_CODE .env | cut -d= -f2)"
echo "Démarrez ensuite avec : docker compose up -d --build"
