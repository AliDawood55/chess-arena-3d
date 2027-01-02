#!/usr/bin/env bash
# Run as the ordinary authorized Docker user. No sudo, volume removal or credential copying.
set -euo pipefail
umask 077
live="$HOME/royal-arena-lan"
release="$(cd "$(dirname "$0")" && pwd)"
cd "$live"
docker compose ps >/dev/null
test -s "$release/api/dist/main.js"
test -s "$release/web/index.html"
test -s "$release/native-auth/package-lock.json"
backup="$live/rollback-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir "$backup"
cp -a compose.yaml Dockerfile.api api web "$backup/"
# Snapshot only the existing LAN database. Backup is private and never added to the release.
docker compose exec -T postgres pg_dump -U arena -d arena -Fc > "$backup/arena.dump"
test -s "$backup/arena.dump"
docker image tag royal-arena-lan-api:1.3 "royal-arena-lan-api:rollback-$(basename "$backup")"
cp -a "$release/api/." api/
cp -a "$release/web/." web/
mkdir -p native-auth
cp "$release/native-auth/"package*.json native-auth/
cp "$release/Dockerfile.api" Dockerfile.api
cp "$release/compose.yaml" compose.yaml
# Building does not interrupt the current containers. Migrations are transactional and idempotent.
docker compose build api gateway
docker compose run --rm migrate
docker compose up -d --no-deps api gateway
docker compose ps
# Google key availability is tested from the actual API container with normal certificate verification.
docker compose exec -T api node -e 'fetch("https://www.googleapis.com/oauth2/v3/certs",{signal:AbortSignal.timeout(10000)}).then(async r=>{if(!r.ok||!Array.isArray((await r.json()).keys))process.exit(1);console.log("Google JWKS reachable over verified HTTPS")}).catch(()=>process.exit(1))'
printf 'Private rollback directory: %s\n' "$backup"
