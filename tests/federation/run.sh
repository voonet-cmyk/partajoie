#!/bin/bash
# Test complet des groupes partagés : trois installations jetables (Alice, Bob, Chloé), coupées à tour de rôle.
# Alice démarre avec l'ancienne version (e848d58) pour vérifier aussi la migration.
# Usage : tests/federation/run.sh [dossier de travail]      KEEP=1 pour garder les installations
set -e
D=$(cd "$(dirname "$0")/../.." && pwd); F=${1:-$(mktemp -d)}; mkdir -p "$F"; cp "$D"/tests/federation/*.mjs "$F/"
dc() { local n=$1; shift; docker compose -p fed-$n --project-directory "$F/$n" "$@"; }
clean() { for n in alice bob chloe; do docker ps -aq --filter label=com.docker.compose.project=fed-$n | xargs -r docker rm -fv >/dev/null; docker volume rm -f fed-${n}_cdata >/dev/null; docker network rm fed-${n}_default >/dev/null 2>&1 || true; done; }
clean; docker network inspect fedtest >/dev/null 2>&1 || docker network create fedtest >/dev/null
install() { # nom port [commit]
  local T="$F/$1"; rm -rf "$T"; mkdir -p "$T"
  if [ -n "$3" ]; then git -C "$D" archive "$3" | tar x -C "$T"; else (cd "$D" && cp -r api couchdb nginx web scripts docker-compose.yml "$T/"); fi
  chmod -R a+rX "$T"
  printf "COUCHDB_USER=admin\nCOUCHDB_PASSWORD=pw$1\nCOUCHDB_SECRET=sec$1\nSETUP_CODE=abcd1234\nPUBLIC_URL=http://$1.test\nSERVER_NAME=$1\nWEB_PORT=127.0.0.1:$2\n" > "$T/.env"
  sed -i 's#./data/couchdb:#cdata:#' "$T/docker-compose.yml"
  printf '\nvolumes:\n  cdata:\nnetworks:\n  fedtest:\n    external: true\n' >> "$T/docker-compose.yml"
  printf 'services:\n  api:\n    environment: { INSECURE_PEERS: "1" }\n    networks: [default, fedtest]\n  web:\n    networks:\n      default: {}\n      fedtest: { aliases: ["%s.test"] }\n' "$1" > "$T/docker-compose.override.yml"
  dc $1 up -d --build --force-recreate >/dev/null 2>&1; ready $2
}
ready() { for i in $(seq 60); do curl -sf localhost:$1/api/status >/dev/null && return; sleep 1; done; echo "port $1 muet"; exit 1; }
run() { docker run --rm --network host -v "$F":/w -w /w node:22-alpine node "$@"; }
install bob 18192; install chloe 18193; install alice 18191 e848d58
run p1.mjs; install alice 18191; run p2.mjs
for s in web api couchdb; do docker stop fed-alice-$s-1 >/dev/null; done; run p3.mjs
for s in couchdb api web; do docker start fed-alice-$s-1 >/dev/null; done; ready 18191
docker network disconnect fedtest fed-alice-api-1; docker network disconnect fedtest fed-alice-web-1; run p5.mjs avant
docker network connect fedtest fed-alice-api-1; docker network connect --alias alice.test fedtest fed-alice-web-1; run p5.mjs apres
run p4.mjs
[ -n "$KEEP" ] || { clean; docker network rm fedtest >/dev/null; docker image rm fed-alice-api fed-bob-api fed-chloe-api >/dev/null 2>&1 || true; }
