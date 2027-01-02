#!/usr/bin/env bash
# Run from a clean Git archive on the Linux filesystem, never in the active worktree.
set -euo pipefail
umask 077
src=$(cd "$(dirname "$0")/../.." && pwd)
live="$HOME/royal-arena-lan"
state="$HOME/.local/share/royal-arena-desktop"
mkdir -p "$state"
chmod 700 "$state"
cd "$state"
sudo -v
cp "$src/deploy/desktop/compose.yaml" .
touch web.env
chmod 600 web.env
dc(){ sudo docker compose -p royal-arena-desktop --env-file "$live/.env" --env-file "$state/web.env" -f "$state/compose.yaml" "$@"; }
case ${1:-start} in
 stop) dc down; exit ;;
 status) dc ps; exit ;;
 start|google) ;;
 *) echo 'Use start, google, status, or stop'; exit 2 ;;
esac
test -r "$live/tls/ca.crt"
test -s "$live/web/engine/stockfish-19.0.2/stockfish-19-lite-single.wasm"
sudo docker network inspect royal-arena-lan_backend >/dev/null
# Verify the existing private LAN endpoint and origin before using its CA.
lan=$(awk '$1=="APP_ORIGIN:" {print $2;exit}' "$live/compose.yaml" | tr -d '\r')
[[ "$lan" =~ ^https://192\.168\.[0-9]+\.[0-9]+:8446$ ]] || { echo "Review LAN origin"; exit 1; }
curl --noproxy '*' --max-time 8 --cacert "$live/tls/ca.crt" -fsS "$lan/api/v1/ready"
echo
if [[ ${1:-} == google ]]; then
 read -rsp 'Royal Arena Web client secret (hidden): ' secret
 echo
 [[ "$secret" =~ ^[A-Za-z0-9_-]{12,512}$ ]] || { echo 'Check secret format'; exit 1; }
 printf 'DESKTOP_SECRET=%s\n' "$secret" > web.env
 unset secret
fi
dc config --quiet
# Build a disposable copy, isolated from host credentials, LAN configuration and the working tree.
build=$(mktemp -d "$state/build.XXXXXXXX")
trap 'rm -rf -- "$build"' EXIT
mkdir -p "$build"/{apps/api,packages,assets/blender}
cp "$src"/package{,-lock}.json "$build/"
cp "$src/apps/api/package.json" "$build/apps/api/"
cp "$src/assets/blender/shop_catalog.json" "$build/assets/blender/"
cp -R "$src/packages/chess-core" "$build/packages/"
cp -R "$src/apps/web" "$build/apps/"
sudo docker run --rm --pull=never --user "$(id -u):$(id -g)" -e HOME=/tmp -e NODE_ENV=development \
 -v "$build:/source" -w /source --entrypoint sh royal-arena-lan-api:1.3.2 \
 -ec 'npm ci --workspace=@arena/web --include=dev --ignore-scripts --no-audit --no-fund && cd apps/web && ../../node_modules/.bin/vite build'
dist="$build/apps/web/dist"
test -s "$dist/index.html"
cp -a "$live/web/engine" "$dist/"
chmod -R u=rwX,go=rX "$dist"
python3 - "$live/nginx.conf" "$lan" <<'PY'
from pathlib import Path
import sys
s=Path(sys.argv[1]).read_text()
host=sys.argv[2].split('//')[1]
for old,new in [('server api:3000','server desktop-api:3000'),(host,'localhost:8447'),('server_name '+host.split(':')[0]+';', 'server_name localhost;')]:
    if old not in s: raise SystemExit('Review nginx server settings')
    s=s.replace(old,new)
Path('nginx.conf').write_text(s)
PY
chmod 644 nginx.conf
if [[ ! -s localhost.crt || ! -s localhost.key ]] || ! openssl x509 -in localhost.crt -checkend 86400 -noout; then
 openssl req -new -newkey rsa:2048 -nodes -subj /CN=localhost -keyout localhost.key -out localhost.csr
 printf '%s\n' 'subjectAltName=DNS:localhost' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature,keyEncipherment' 'extendedKeyUsage=serverAuth' > localhost.ext
 openssl x509 -req -in localhost.csr -CA "$live/tls/ca.crt" -CAkey "$live/tls/ca.key" -set_serial "0x$(openssl rand -hex 16)" -days 60 -sha256 -extfile localhost.ext -out localhost.crt
fi
openssl verify -verify_hostname localhost -CAfile "$live/tls/ca.crt" localhost.crt
if [[ -e web ]]; then mv web "web.previous.$(date +%s)"; fi
mv "$dist" web
dc up -d --pull never --no-build --force-recreate
for i in {1..15}; do
 if curl --noproxy '*' -4fsS --max-time 4 --cacert "$live/tls/ca.crt" https://localhost:8447/api/v1/ready; then
   echo
   curl --noproxy '*' -4fsS --max-time 5 --cacert "$live/tls/ca.crt" https://localhost:8447/api/v1/auth/social/providers
   echo; echo 'Open https://localhost:8447 in Edge'
   exit 0
 fi
 sleep 2
done
dc ps
exit 1
