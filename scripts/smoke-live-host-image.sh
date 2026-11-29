#!/usr/bin/env bash
# Boot smoke for the live-host image: an image can build green and still die at
# boot (a missing COPY, #87; a runtime-only module, file owner or data dir), and
# then reaches every on-prem install with the next `docker compose pull`.
#
# Starts the image the way an operator takes a first look (LIVE_AUTH=none and
# nothing else), waits for /healthz, then asks for the web app, the script it
# loads and two API routes. Any failure prints the container's log and exits 1.
# validate.yml runs it on a pull request that changes what goes into the image,
# release.yml before anything is pushed.
#
#   scripts/smoke-live-host-image.sh <image>
#
# SMOKE_PORT publishes the container on that host port (default: one Docker picks).
set -euo pipefail

image="${1:?usage: scripts/smoke-live-host-image.sh <image>}"
container="designiq-smoke-$$"
work="$(mktemp -d)"

cleanup() {
  docker rm --force "$container" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

fail() {
  echo "::error::boot smoke of $image: $*"
  echo "--- container log ---"
  docker logs "$container" 2>&1 | tail -n 200 || true
  exit 1
}

docker run --detach --name "$container" --env LIVE_AUTH=none \
  --publish "127.0.0.1:${SMOKE_PORT:-}:8080" "$image" > /dev/null
# none once the container has stopped, which a crash at start does before this line
port="$(docker port "$container" 8080/tcp 2> /dev/null | head -n 1)" || true
[ -n "$port" ] || fail "the container stopped before Docker published its port"
base="http://${port}"

# GET <path> into $work/body; prints the status code
get() { curl --silent --show-error --max-time 10 --output "$work/body" --write-out '%{http_code}' "$base$1"; }

ready=false
for _ in $(seq 1 60); do
  [ "$(docker inspect --format '{{.State.Running}}' "$container")" = true ] ||
    fail "the container exited before /healthz answered"
  if [ "$(get /healthz 2> /dev/null)" = 200 ]; then
    ready=true
    break
  fi
  sleep 1
done
$ready || fail "/healthz did not answer 200 within 60 s"
grep -q ok "$work/body" || fail "/healthz answered: $(head -c 300 "$work/body")"

# the web app (apps/web/dist in the image) and the script it starts with
status="$(get /)"
[ "$status" = 200 ] || fail "GET / answered $status"
script="$(grep -oE '<script[^>]+src="/assets/[^"]+\.js"' "$work/body" | head -n 1 | sed -E 's/.*src="([^"]+)"$/\1/')"
[ -n "$script" ] || fail "GET / is not the web app (no /assets/*.js script): $(head -c 300 "$work/body")"
status="$(get "$script")"
[ "$status" = 200 ] || fail "GET $script answered $status"

# two API routes: the mode the host booted in, and the principal it serves
status="$(get /api/config)"
[ "$status" = 200 ] || fail "GET /api/config answered $status"
grep -q '"auth":"none"' "$work/body" || fail "GET /api/config: $(head -c 300 "$work/body")"
status="$(get /api/me)"
[ "$status" = 200 ] || fail "GET /api/me answered $status"
grep -q '"provider":"local"' "$work/body" || fail "GET /api/me: $(head -c 300 "$work/body")"

echo "boot smoke: $image answers /healthz, the web app, /api/config and /api/me"
