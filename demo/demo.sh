#!/usr/bin/env bash
# Simulation : deux installations de démonstration (« Chez Camille » et « Chez Karim ») qui partagent un groupe.
#   demo/demo.sh start    installe et remplit (ou remet à neuf)
#   demo/demo.sh stop     tout arrêter et effacer
#   demo/demo.sh panne camille | demo/demo.sh retour camille     couper ou rallumer une maison
# Accès depuis le réseau de la maison uniquement, données fictives.
set -euo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd)
DEST=${DEMO_DIR:-$HOME/partage-demo}
IP=$(hostname -I | awk '{print $1}')
declare -A PORTS=([camille]=8191 [karim]=8192) NAMES=([camille]="Chez Camille" [karim]="Chez Karim")

wipe() {
  local n
  for n in camille karim; do
    [ -f "$DEST/$n/docker-compose.yml" ] || continue
    (cd "$DEST/$n" && docker compose down --rmi local 2>/dev/null)
    # Les données appartiennent au compte interne de CouchDB : on les efface depuis un conteneur.
    docker run --rm -v "$DEST/$n":/d alpine rm -rf /d/data /d/couchdb
    rm -rf "${DEST:?}/$n"
  done
}

case "${1:-}" in
  start)
    wipe
    mkdir -p "$DEST"
    for n in camille karim; do
      mkdir -p "$DEST/$n"
      # Réglages lus par docker compose dès le premier démarrage ; projets Docker distincts de la vraie appli.
      COMPOSE_PROJECT_NAME=demo-$n INSECURE_PEERS=1 "$SRC/install.sh" --yes --local --dir "$DEST/$n" \
        --port "${PORTS[$n]}" --name "${NAMES[$n]}" --url "http://$IP:${PORTS[$n]}" >/dev/null
      printf 'INSECURE_PEERS=1\nCOMPOSE_PROJECT_NAME=demo-%s\n' "$n" >> "$DEST/$n/.env"
    done
    ;;
  stop) wipe; echo "Simulation supprimée."; exit ;;
  panne) (cd "$DEST/${2:?camille ou karim}" && docker compose stop); exit ;;
  retour) (cd "$DEST/${2:?camille ou karim}" && docker compose start); exit ;;
  *) sed -n '2,7p' "$0"; exit 1 ;;
esac

code() { sed -n 's/^SETUP_CODE=//p' "$DEST/$1/.env"; }
W=$(mktemp -d)
cp "$SRC"/demo/*.mjs "$W/"
docker run --rm -v "$W":/w -w /w mcr.microsoft.com/playwright:v1.56.0-noble sh -c 'npm i --silent --no-save playwright@1.56.0 >/dev/null 2>&1 && node photos.mjs; chmod -R a+rwX /w'
docker run --rm --network host -v "$W":/w -w /w node:22-alpine node seed.mjs "http://$IP:8191" "$(code camille)" "http://$IP:8192" "$(code karim)"
docker run --rm -v "$W":/w alpine sh -c 'rm -rf /w/*'
rmdir "$W"
