#!/usr/bin/env bash
# Boot smoke for the live-host image: an image can build green and still die at
# boot (a missing COPY, #87; a runtime-only module, file owner or data dir), and
# then reaches every on-prem install with the next `docker compose pull`.
#
# Starts the image the way an operator takes a first look (LIVE_AUTH=none and
# nothing else), waits for /healthz, then asks for the web app, the script it
# loads (compressed, as a browser asks for it), the build it names, a missing
# asset and two API routes, and looks for dev tools, tests and package managers in
# the image. Last, its entrypoint starts once under another init, as Fly runs it.
# Any failure prints the container's log and exits 1.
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
# compressed at build time, sent as the browser accepts it (apps/live-host/src/http/static.ts)
encoding="$(curl --silent --show-error --max-time 10 --output /dev/null --header 'Accept-Encoding: gzip, br' \
  --write-out '%header{content-encoding}' "$base$script")"
[ "$encoding" = br ] || fail "GET $script for a browser that accepts Brotli answered Content-Encoding '$encoding'"
# the build the page loads, by name; a hashed file of another build is a 404, never the page
status="$(get /api/version)"
[ "$status" = 200 ] || fail "GET /api/version answered $status"
grep -qF "\"web\":\"$script\"" "$work/body" || fail "GET /api/version: $(head -c 300 "$work/body")"
status="$(get /assets/index-of-another-build.js)"
[ "$status" = 404 ] || fail "GET of an asset that is not there answered $status"

# two API routes: the mode the host booted in, and the principal it serves
status="$(get /api/config)"
[ "$status" = 200 ] || fail "GET /api/config answered $status"
grep -q '"auth":"none"' "$work/body" || fail "GET /api/config: $(head -c 300 "$work/body")"
status="$(get /api/me)"
[ "$status" = 200 ] || fail "GET /api/me answered $status"
grep -q '"provider":"local"' "$work/body" || fail "GET /api/me: $(head -c 300 "$work/body")"

# what the image holds besides the server: the production dependencies of the Live Host,
# no package of the build's toolchain and no test (apps/live-host/Dockerfile, runtime-deps).
# A scanner reports what a dev tool carries as if the server ran it.
packages="$(docker exec "$container" ls /app/node_modules/.pnpm)" || fail "no /app/node_modules/.pnpm in the image"
toolchain="$(grep -E '^(@vitest|@playwright|@typescript-eslint|@esbuild|@rolldown|@vscode)\+|^(vite|vitest|playwright|playwright-core|typescript|eslint|monaco-editor|mermaid|esbuild|rolldown|tsdown|jsdom|electron)@' <<< "$packages" | tr '\n' ' ' || true)"
[ -z "$toolchain" ] || fail "the image holds the build's toolchain: $toolchain"
tests="$(docker exec "$container" find /app -name test -type d -not -path '*/node_modules/*' | tr '\n' ' ')" ||
  fail "could not look for tests under /app"
[ -z "$tests" ] || fail "the image holds tests: $tests"
# nor a package manager: the base image's npm bundles modules a scanner reports, and nothing runs it
managers="$(docker exec "$container" sh -c 'ls -A /usr/local/lib/node_modules 2> /dev/null
  for manager in npm npx corepack yarn pnpm; do command -v "$manager"; done; true' | tr '\n' ' ')" ||
  fail "could not look for package managers"
[ -z "$managers" ] || fail "the image holds a package manager: $managers"
# about 100 MB today; the whole install of the monorepo was 1 GB
mb="$(docker exec "$container" du -sm /app/node_modules | cut -f1)" || fail "could not measure /app/node_modules"
[ "$mb" -le 250 ] || fail "/app/node_modules holds $mb MB, more than the 250 MB of the Live Host's production dependencies"

# under a platform's own init (Fly's; docker run --init here) tini is no PID 1: it reaps only as
# the subreaper of what it starts (tini -s), and without that warns at every start
reaper="$(docker run --rm --init "$image" true 2>&1)" || fail "the entrypoint did not start \`true\` under docker run --init: $reaper"
[ -z "$reaper" ] || fail "under another init (Fly's, docker run --init) the entrypoint says: $reaper"

echo "boot smoke: $image answers /healthz, the web app (Brotli), /api/version, /api/config and /api/me, with $mb MB of dependencies and no dev tool or package manager; its entrypoint reaps under another init"
