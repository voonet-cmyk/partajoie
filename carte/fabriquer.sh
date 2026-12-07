#!/usr/bin/env bash
# Fabrique l'image de la carte mémoire Partajoie pour Raspberry Pi : l'image officielle de Raspberry Pi OS Lite,
# vérifiée, à laquelle on ajoute seulement un fichier de premier démarrage. Il faut Docker, et 6 Go de place.
#   carte/fabriquer.sh [dossier]
set -euo pipefail
NAME=2026-12-05-raspios-trixie-arm64-lite.img.xz
SHA=995fcc1c74bc91003f861cc381847328ac2f9718bf9b3bcf972dbb11862f1a2b
URL=https://downloads.raspberrypi.com/raspios_lite_arm64/images/raspios_lite_arm64-2026-12-05/$NAME

HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HOME/partajoie-carte}
mkdir -p "$OUT/cache"; OUT=$(cd "$OUT" && pwd)
[ -f "$OUT/cache/$NAME" ] || { curl -fL "$URL" -o "$OUT/cache/$NAME.tmp"; mv "$OUT/cache/$NAME.tmp" "$OUT/cache/$NAME"; }
echo "$SHA  $OUT/cache/$NAME" | sha256sum -c --quiet

docker run --rm -v "$HERE:/carte:ro" -v "$OUT:/out" -e NAME="$NAME" -e OWNER="$(id -u):$(id -g)" debian:trixie-slim sh -euc '
  apt-get update -qq && apt-get install -y -qq --no-install-recommends mtools fdisk xz-utils python3 >/dev/null 2>&1
  python3 -I /carte/user-data.py > /tmp/user-data
  xz -dT0 -c "/out/cache/$NAME" > /out/partajoie-carte.img
  off=$(($(sfdisk -d /out/partajoie-carte.img | sed -n "s/.*img1 : start= *\([0-9]*\).*/\1/p") * 512))
  mcopy -o -i "/out/partajoie-carte.img@@$off" /tmp/user-data ::/user-data
  mtype -i "/out/partajoie-carte.img@@$off" ::/user-data | cmp - /tmp/user-data
  xz -T0 -6 -c /out/partajoie-carte.img > /out/partajoie-carte.img.xz.tmp
  mv /out/partajoie-carte.img.xz.tmp /out/partajoie-carte.img.xz
  chown "$OWNER" /out/partajoie-carte.img /out/partajoie-carte.img.xz
'
cd "$OUT" && sha256sum partajoie-carte.img.xz | tee partajoie-carte.img.xz.sha256
ls -lh "$OUT"/partajoie-carte.img*
