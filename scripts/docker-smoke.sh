#!/bin/sh
set -eu

port=${SMOKE_PORT:-3099}
site=http://127.0.0.1:$port
compose() { docker compose -p chitrapothi-smoke -f compose.yaml -f scripts/docker-smoke.compose.yaml "$@"; }
fail() { echo "docker-smoke: $*" >&2; exit 1; }
get() { curl -fsS -H 'Host: 127.0.0.1:3000' "$@"; }

if curl -s -o /dev/null "$site/"; then fail "port $port is in use. Set SMOKE_PORT to a free port."; fi
[ "${SKIP_BUILD:-}" = 1 ] || docker build -t chitrapothi-smoke .
trap 'status=$?; [ $status -eq 0 ] || compose logs; compose down -v; exit $status' EXIT
compose up -d --no-build --wait --wait-timeout 90

get "$site/" | grep -q '<title>Chitrapothi</title>' || fail "/ does not serve the editor."
session=$(get "$site/api/session")
[ "$session" = '{"configured":false,"authenticated":false}' ] || fail "/api/session returned $session."

preview=$(compose exec -T app sh -c 'cd dist/assets && ls pricing-card-*.png')
compose exec -T app sh -c "grep -lq '$preview' dist/assets/*.js" || fail "the gallery bundle does not reference $preview."
type=$(get -o /dev/null -w '%{content_type}' "$site/assets/$preview")
[ "$type" = image/png ] || fail "/assets/$preview is served as $type, not image/png."
[ "$(get "$site/assets/$preview" | head -c 4 | od -An -c | tr -d ' ')" = '211PNG' ] || fail "/assets/$preview is not a PNG."
compose exec -T app test -f examples/pricing-card.json || fail "examples/ is missing from the image."

echo "docker-smoke: the image serves the editor, the session API and the example previews."
