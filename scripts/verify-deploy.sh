#!/usr/bin/env bash
# Post-deploy verification (`DEPLOYMENT.md §9`, `DEPLOY-007`). Run from a laptop:
#
#   bash scripts/verify-deploy.sh            # public checks plus the origin and the box
#   ORIGIN_ONLY=1 bash scripts/verify-deploy.sh   # while public DNS or 443 is not ready yet
#
# Every check prints PASS or FAIL and the script exits non-zero if any failed, so "it looks
# fine" is never the verdict.
set -uo pipefail

HOST=${HOST:-sahamz.space}
BOX=${BOX:-vps5}
ORIGIN_IP=${ORIGIN_IP:-43.156.80.41}
fails=0

check() { # check "name" "expected" "actual"
  if [ "$2" = "$3" ]; then printf 'PASS  %-52s %s\n' "$1" "$3"
  else printf 'FAIL  %-52s got %s, want %s\n' "$1" "$3" "$2"; fails=$((fails + 1)); fi
}

echo "── the origin (the box itself, domain spoofed to it) ─────────────────"
check "origin serves the page" 200 \
  "$(ssh "$BOX" "curl -sk -o /dev/null -w '%{http_code}' --resolve $HOST:443:127.0.0.1 https://$HOST/")"
check "origin API is ok" '"ok"' \
  "$(ssh "$BOX" "curl -sk --resolve $HOST:443:127.0.0.1 https://$HOST/api/health" | python3 -c 'import sys,json;print(json.dumps(json.load(sys.stdin)["status"]))' 2>/dev/null)"
check "origin serves twelve tickers" 12 \
  "$(ssh "$BOX" "curl -sk --resolve $HOST:443:127.0.0.1 https://$HOST/api/stocks" | python3 -c 'import sys,json;print(len(json.load(sys.stdin)["data"]))' 2>/dev/null)"
check "http redirects to https" 301 \
  "$(ssh "$BOX" "curl -s -o /dev/null -w '%{http_code}' --resolve $HOST:80:127.0.0.1 http://$HOST/")"
check "www redirects to the apex" 301 \
  "$(ssh "$BOX" "curl -sk -o /dev/null -w '%{http_code}' --resolve www.$HOST:443:127.0.0.1 https://www.$HOST/")"

echo
echo "── the box ──────────────────────────────────────────────────────────"
check "the API container is healthy" "healthy" \
  "$(ssh "$BOX" "docker inspect sahamz-api --format '{{.State.Health.Status}}'" 2>/dev/null)"
check "the database container is healthy" "healthy" \
  "$(ssh "$BOX" "docker inspect sahamz-db --format '{{.State.Health.Status}}'" 2>/dev/null)"
check "both timers are scheduled" 2 \
  "$(ssh "$BOX" "systemctl list-timers 'sahamz-*' --no-pager" | grep -c 'sahamz-.*\.timer')"
# The whole point of the "never touch it" rule in DEPLOYMENT.md §0.
check "amruhar.space still answers" 200 \
  "$(ssh "$BOX" "curl -s -o /dev/null -w '%{http_code}' --resolve amruhar.space:80:127.0.0.1 http://amruhar.space/")"
check "inbound 443 reaches the box from outside" "succeeded" \
  "$(ssh "$BOX" "nc -vz -w 5 $ORIGIN_IP 443 2>&1 | grep -o succeeded" 2>/dev/null)"

if [ "${ORIGIN_ONLY:-0}" != "1" ]; then
  echo
  echo "── the public internet, through Cloudflare ──────────────────────────"
  check "https://$HOST" 200 "$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://$HOST/")"
  check "https://$HOST/api/health" '"ok"' \
    "$(curl -s --max-time 20 "https://$HOST/api/health" | python3 -c 'import sys,json;print(json.dumps(json.load(sys.stdin)["status"]))' 2>/dev/null)"
  check "https://www.$HOST redirects" 301 "$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://www.$HOST/")"
  # An edge cache in front of the API would make its own freshness report a lie
  # (`DEPLOYMENT.md §5`). What matters is that the edge is NOT serving a stored copy:
  # `BYPASS` is the cache rule doing it, `DYNAMIC` is Cloudflare not caching it anyway, and
  # `§9` accepts either. `HIT` is the failure — a reader would be shown a stored answer while
  # the app reports its own freshness.
  cache=$(curl -sI --max-time 20 "https://$HOST/api/stocks" | grep -i '^cf-cache-status:' | awk '{print toupper($2)}' | tr -d '\r')
  case "$cache" in
    BYPASS|DYNAMIC) printf 'PASS  %-52s %s\n' "the API is not edge-cached" "$cache" ;;
    *) printf 'FAIL  %-52s got %s, want BYPASS or DYNAMIC\n' "the API is not edge-cached" "$cache"; fails=$((fails + 1)) ;;
  esac
fi

echo
if [ "$fails" -eq 0 ]; then echo "all checks passed"; else echo "$fails check(s) FAILED"; fi
exit $((fails > 0))
