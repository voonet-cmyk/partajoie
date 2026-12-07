#!/bin/sh
# Vérifie, sur le vrai CouchDB, que les règles de sécurité fonctionnent :
# propriétaires seuls autorisés à modifier, non-membres refusés, administration de CouchDB inaccessible.
#
# À lancer UNE SEULE FOIS, juste après l'installation, AVANT de créer vos vrais comptes.
# Il crée deux comptes de test et un cercle, puis les supprime.
set -e
cd "$(dirname "$0")/.."
. ./.env
WEB_PORT=${WEB_PORT:-8080}
BASE="${1:-http://localhost:${WEB_PORT##*:}}"
J1=$(mktemp); J2=$(mktemp)
JSON='Content-Type: application/json'
HDR='X-Partage: 1'

fail() { echo "❌ ECHEC : $1"; exit 1; }
ok() { echo "✅ $1"; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
field() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" | head -1; }

curl -s "$BASE/api/status" | grep -q '"setupNeeded":true' \
  || fail "Des comptes existent déjà : ce test ne se lance que sur une installation neuve."

SID=$(curl -s "$BASE/api/status" | sed -n 's/.*"server":{"id":"\([^"]*\)".*/\1/p')
[ -n "$SID" ] || fail "identifiant de l'installation introuvable"

# --- Comptes ---
curl -s -X POST "$BASE/api/signup" -H "$HDR" -H "$JSON" \
  -d "{\"username\":\"smoketest1\",\"password\":\"motdepasse-test1\",\"displayName\":\"Test 1\",\"code\":\"$SETUP_CODE\"}" | grep -q '"ok":true' \
  || fail "création du premier compte"
ok "premier compte créé"
curl -s -c "$J1" -X POST "$BASE/couchdb/_session" -H "$JSON" -d "{\"name\":\"smoketest1@$SID\",\"password\":\"motdepasse-test1\"}" | grep -q '"ok":true' \
  || fail "connexion du premier compte"

DB=$(curl -s -b "$J1" -X POST "$BASE/api/circles" -H "$HDR" -H "$JSON" -d '{"name":"Cercle de test"}' | field db)
[ -n "$DB" ] || fail "création du cercle"
ok "cercle créé ($DB)"

CODE=$(curl -s -b "$J1" -X POST "$BASE/api/circles/$DB/invites" -H "$HDR" -H "$JSON" -d '{}' | field code)
curl -s -X POST "$BASE/api/signup" -H "$HDR" -H "$JSON" \
  -d "{\"username\":\"smoketest2\",\"password\":\"motdepasse-test2\",\"displayName\":\"Test 2\",\"code\":\"$CODE\"}" | grep -q '"ok":true' \
  || fail "inscription avec invitation"
curl -s -c "$J2" -X POST "$BASE/couchdb/_session" -H "$JSON" -d "{\"name\":\"smoketest2@$SID\",\"password\":\"motdepasse-test2\"}" >/dev/null
ok "deuxième compte créé par invitation"

# --- Droits d'écriture ---
R=$(code -b "$J1" -X PUT "$BASE/couchdb/$DB/item:t1" -H "$JSON" -d "{\"type\":\"item\",\"title\":\"Perceuse\",\"ownerId\":\"smoketest1@$SID\"}")
[ "$R" = 201 ] || fail "le propriétaire doit pouvoir créer son objet (reçu $R)"
ok "le propriétaire crée son objet"

REV=$(curl -s -b "$J1" "$BASE/couchdb/$DB/item:t1" | field _rev)
R=$(code -b "$J1" -X PUT "$BASE/couchdb/$DB/item:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",\"type\":\"item\",\"title\":\"Perceuse (modifiée)\",\"ownerId\":\"smoketest1@$SID\"}")
[ "$R" = 201 ] || fail "le propriétaire doit pouvoir modifier son objet (reçu $R)"
ok "le propriétaire modifie son objet"

R=$(code -b "$J2" -X PUT "$BASE/couchdb/$DB/item:t2" -H "$JSON" -d "{\"type\":\"item\",\"title\":\"Faux\",\"ownerId\":\"smoketest1@$SID\"}")
[ "$R" = 403 ] || fail "un membre ne doit pas créer un objet au nom d'un autre (reçu $R)"
ok "création d'un objet au nom d'un autre : refusée"

REV=$(curl -s -b "$J1" "$BASE/couchdb/$DB/item:t1" | field _rev)
R=$(code -b "$J2" -X PUT "$BASE/couchdb/$DB/item:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",\"type\":\"item\",\"title\":\"Piraté\",\"ownerId\":\"smoketest2@$SID\"}")
[ "$R" = 403 ] || fail "un membre ne doit pas modifier l'objet d'un autre (reçu $R)"
ok "modification de l'objet d'un autre : refusée"

R=$(code -b "$J2" -X DELETE "$BASE/couchdb/$DB/item:t1?rev=$REV")
[ "$R" = 403 ] || fail "un membre ne doit pas supprimer l'objet d'un autre (reçu $R)"
ok "suppression de l'objet d'un autre : refusée"

# Prêt : validé par l'emprunteur
LOAN="\"type\":\"loan\",\"itemId\":\"item:t1\",\"lenderId\":\"smoketest1@$SID\",\"borrowerId\":\"smoketest2@$SID\",\"borrowerName\":\"Test2\",\"dueAt\":null"
R=$(code -b "$J1" -X PUT "$BASE/couchdb/$DB/loan:t0" -H "$JSON" -d "{$LOAN,\"status\":\"active\"}")
[ "$R" = 403 ] || fail "un prêt à un membre ne peut pas être créé déjà validé (reçu $R)"
ok "prêt créé déjà validé : refusé"
R=$(code -b "$J1" -X PUT "$BASE/couchdb/$DB/loan:t1" -H "$JSON" -d "{$LOAN,\"status\":\"pending\"}")
[ "$R" = 201 ] || fail "le prêteur doit pouvoir proposer un prêt (reçu $R)"
REV=$(curl -s -b "$J1" "$BASE/couchdb/$DB/loan:t1" | field _rev)
R=$(code -b "$J1" -X PUT "$BASE/couchdb/$DB/loan:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",$LOAN,\"status\":\"active\"}")
[ "$R" = 403 ] || fail "le prêteur ne doit pas valider à la place de l'emprunteur (reçu $R)"
ok "validation par le prêteur : refusée"
R=$(code -b "$J2" -X PUT "$BASE/couchdb/$DB/loan:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",\"type\":\"loan\",\"itemId\":\"item:t1\",\"lenderId\":\"smoketest1@$SID\",\"borrowerId\":\"smoketest2@$SID\",\"borrowerName\":\"Test2\",\"dueAt\":\"2099-01-01\",\"status\":\"active\"}")
[ "$R" = 403 ] || fail "l'emprunteur ne doit modifier que le statut (reçu $R)"
ok "emprunteur qui change autre chose que le statut : refusé"
R=$(code -b "$J2" -X PUT "$BASE/couchdb/$DB/loan:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",$LOAN,\"status\":\"active\",\"respondedAt\":\"2099-01-01\"}")
[ "$R" = 201 ] || fail "l'emprunteur doit pouvoir valider le prêt (reçu $R)"
ok "l'emprunteur valide le prêt"

# Retour : déclaré par une partie, confirmé par l'autre
REV=$(curl -s -b "$J1" "$BASE/couchdb/$DB/loan:t1" | field _rev)
R=$(code -b "$J1" -X PUT "$BASE/couchdb/$DB/loan:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",$LOAN,\"status\":\"active\",\"respondedAt\":\"2099-01-01\",\"returnedAt\":\"2099-02-01\"}")
[ "$R" = 403 ] || fail "le prêteur ne doit pas clore seul un prêt validé (reçu $R)"
ok "retour déclaré sans l'emprunteur : refusé"
R=$(code -b "$J2" -X PUT "$BASE/couchdb/$DB/loan:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",$LOAN,\"status\":\"active\",\"respondedAt\":\"2099-01-01\",\"returnStatus\":\"pending\",\"returnBy\":\"smoketest2@$SID\"}")
[ "$R" = 201 ] || fail "l'emprunteur doit pouvoir déclarer le retour (reçu $R)"
REV=$(curl -s -b "$J1" "$BASE/couchdb/$DB/loan:t1" | field _rev)
R=$(code -b "$J2" -X PUT "$BASE/couchdb/$DB/loan:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",$LOAN,\"status\":\"active\",\"respondedAt\":\"2099-01-01\",\"returnStatus\":\"done\",\"returnBy\":\"smoketest2@$SID\",\"returnedAt\":\"2099-02-01\"}")
[ "$R" = 403 ] || fail "l'emprunteur ne doit pas confirmer son propre retour (reçu $R)"
ok "emprunteur qui confirme son propre retour : refusé"
R=$(code -b "$J1" -X PUT "$BASE/couchdb/$DB/loan:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",$LOAN,\"status\":\"active\",\"respondedAt\":\"2099-01-01\",\"returnStatus\":\"done\",\"returnBy\":\"smoketest2@$SID\",\"returnedAt\":\"2099-02-01\"}")
[ "$R" = 201 ] || fail "le prêteur doit pouvoir confirmer le retour déclaré (reçu $R)"
ok "retour déclaré par l'emprunteur, confirmé par le prêteur"

R=$(code -b "$J2" -X PUT "$BASE/couchdb/$DB/req:t1" -H "$JSON" -d "{\"type\":\"request\",\"itemId\":\"item:t1\",\"fromUser\":\"smoketest2@$SID\",\"toUser\":\"smoketest1@$SID\",\"status\":\"pending\"}")
[ "$R" = 201 ] || fail "un membre doit pouvoir faire une demande (reçu $R)"
REV=$(curl -s -b "$J1" "$BASE/couchdb/$DB/req:t1" | field _rev)
R=$(code -b "$J1" -X PUT "$BASE/couchdb/$DB/req:t1" -H "$JSON" -d "{\"_rev\":\"$REV\",\"type\":\"request\",\"itemId\":\"item:t1\",\"fromUser\":\"smoketest2@$SID\",\"toUser\":\"smoketest1@$SID\",\"status\":\"accepted\"}")
[ "$R" = 201 ] || fail "le propriétaire doit pouvoir répondre à une demande (reçu $R)"
ok "demande puis réponse du propriétaire"

R=$(code -X PUT "$BASE/couchdb/$DB/_design/x" -H "$JSON" -d '{}')
[ "$R" != 201 ] || fail "un anonyme ne doit pas écrire"
R=$(code "$BASE/couchdb/$DB/item:t1")
[ "$R" = 401 ] || fail "un anonyme ne doit pas lire un cercle (reçu $R)"
ok "accès anonyme à un cercle : refusé"

for P in _all_dbs _users/org.couchdb.user:smoketest1@$SID _utils/ _node/_local/_config; do
  R=$(code -b "$J1" "$BASE/couchdb/$P")
  [ "$R" = 403 ] || fail "$P doit être inaccessible depuis l'extérieur (reçu $R)"
done
ok "administration de CouchDB inaccessible depuis le web"

# --- Nettoyage ---
curl -s -b "$J1" -X DELETE "$BASE/api/circles/$DB" -H "$HDR" -H "$JSON" -d '{"confirmName":"Cercle de test"}' >/dev/null
if [ -z "$SKIP_CLEANUP" ]; then
  for U in smoketest1@$SID smoketest2@$SID; do
    REV=$(docker compose exec -T couchdb sh -c "curl -s -u \"\$COUCHDB_USER:\$COUCHDB_PASSWORD\" http://localhost:5984/_users/org.couchdb.user:$U" | field _rev)
    docker compose exec -T couchdb sh -c "curl -s -u \"\$COUCHDB_USER:\$COUCHDB_PASSWORD\" -X DELETE 'http://localhost:5984/_users/org.couchdb.user:$U?rev=$REV'" >/dev/null
  done
  docker compose restart api >/dev/null
  ok "comptes et cercle de test supprimés (le code du premier compte redevient utilisable)"
fi
rm -f "$J1" "$J2"
echo "Tout est en ordre."
