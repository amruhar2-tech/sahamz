#!/usr/bin/env bash
# Deploy the API on the box, with a health gate and an automatic rollback
# (`DEPLOYMENT.md §8`, `DEPLOY-006`).
#
# Run by `.github/workflows/deploy.yml` after CI passes, and safe to run by hand:
#
#   ssh vps5 'bash /opt/sahamz/docker/deploy.sh'
#
# WHAT IT ROLLS BACK ON, AND WHAT IT DOES NOT. The gate reads `checks.database`, not the
# overall status (`HANDOFF.md`, `API-001`): `/api/health` answers 503 when the data is
# behind, and a pipeline that has not ingested yet is not a reason to reject a deploy. A
# database the API cannot reach is.
#
# 🔴 THAT IS WHY THERE IS NO `-f` ON THESE `curl`s, AND IT IS NOT A STYLE CHOICE.
# `curl -f` makes curl fail and print NOTHING on any status >= 400 — so on the very 503
# this gate is written to look inside, the body never arrived, the grep never matched, and
# a perfectly good deploy was rolled back for having stale data. The paragraph above said
# the right thing and the flag one line down did the opposite. `-sS` still fails on a
# connection refused or a timeout, which is the case that MUST fail: an empty body cannot
# match `"database":{"status":"ok"` either way.
#
# Migrations are forward-only and never rolled back (`DEPLOYMENT.md §10`): the database
# holds every ingested bar and every stored prediction, and a prediction history cannot be
# regenerated. Only the image is reverted.
set -euo pipefail

ROOT=/opt/sahamz
COMPOSE="docker compose --env-file ${ROOT}/.env -f ${ROOT}/docker/compose.prod.yml"
# Overridable so the rollback path can be REHEARSED against a port nothing serves, rather
# than trusted because it is written down:
#   ssh vps5 'HEALTH=http://127.0.0.1:9/api/health DEADLINE=3 bash /opt/sahamz/docker/deploy.sh'
HEALTH=${HEALTH:-http://127.0.0.1:8080/api/health}
DEADLINE=${DEADLINE:-60}

cd "$ROOT"

# Keep the image that is serving right now, so there is something to go back to.
if docker image inspect sahamz-api:latest >/dev/null 2>&1; then
  docker tag sahamz-api:latest sahamz-api:previous
  echo "deploy: kept the running image as sahamz-api:previous"
else
  echo "deploy: no running image yet — first deploy, nothing to roll back to"
fi

echo "deploy: building"
$COMPOSE build api

echo "deploy: migrating (forward-only)"
$COMPOSE run --rm api node packages/db/dist/migrate.js

echo "deploy: restarting"
$COMPOSE up -d api

echo "deploy: waiting up to ${DEADLINE}s for the database check to go green"
ok=false
for _ in $(seq "$DEADLINE"); do
  body=$(curl -sS --max-time 5 "$HEALTH" 2>/dev/null || true)
  if [ -n "$body" ] && printf '%s' "$body" | grep -q '"database":{"status":"ok"'; then
    ok=true
    echo "deploy: healthy — $(printf '%s' "$body" | head -c 200)"
    break
  fi
  sleep 1
done

if [ "$ok" = false ]; then
  echo "deploy: FAILED the health gate" >&2
  if docker image inspect sahamz-api:previous >/dev/null 2>&1; then
    echo "deploy: rolling back to sahamz-api:previous" >&2
    docker tag sahamz-api:previous sahamz-api:latest
    $COMPOSE up -d --no-build api
    sleep 10
    curl -sS --max-time 5 "$HEALTH" | head -c 200 >&2 || echo "deploy: the previous image is not healthy either" >&2
  fi
  exit 1
fi

echo "deploy: done"
