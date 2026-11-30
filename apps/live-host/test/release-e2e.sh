#!/bin/bash
# Release-flow integration test — fully offline: GitHub stub + file:// origins.
# A content repo is designiq.yml + a processes folder; a process is a .bpmn file.
#
# Verifies the release-gate behaviors end to end:
#   A1  releasing an unchanged process is rejected ("nothing to release")
#   A2  releasing an unknown process id is a 404
#   A3  a proper release pushes a branch + opens a PR with correct paths,
#       whose body says what the validator finds in the shipped model
#   A4  upstream commits the workspace never absorbed block the release
#       (a release must never silently revert merged work)
#   B   monorepo-shaped repos (process-documentation/processes) list + release
#       with full repo-relative paths, no bogus top-level tree — and this origin
#       carries only the LEGACY contract file name, which must keep working
#   C   model-anchored todos over HTTP: create → tracker issue with anchor +
#       session attribution, list with process filter, close → gone from the
#       list, empty-title 400
#   D   folder + process creation over HTTP: folder create/list (empty folders
#       survive), traversal/duplicate gates, created process is dirty
#       (untracked) in the listing, and a brand-new file releases as a PR
#   E   file-selection release: GET /changes statuses, gates, selections
#   F   moving a model into another folder (#182): delete + add in /changes,
#       and a release of either half ships the whole move as a git rename
#   G   the workspace catches up with main per file (#185): a squash-merged
#       release is no longer a change, editing on and releasing again ships
#       only the new edits (no upstream-guard 409), upstream work on untouched
#       files arrives, and a file changed on both sides is flagged, refused,
#       and resolvable either way
#   H   renaming a process: callers, todos and the release follow (#208); a
#       release of the rename alone names the caller it leaves behind (L14)
#   I   a pull request the host refuses: a rate limit is a 429 that says when to
#       try again, a refusal names GitHub's reason, no branch is left behind, no
#       internal path reaches the client, and the retry goes through (M69)
#   J   main's history rewritten (a commit force-pushed away): the workspace
#       drops it too, never ships it again, and the operator is told (M8)
#   K   the repository renamed on GitHub (same id, new name): the registry, the
#       checkout and the unreleased edits follow the new name (M9)
#
# Run: bash test/release-e2e.sh   (or: pnpm --filter @designiq/live-host test)
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$HERE/../../.." && pwd)"
FIXTURE="$REPO_ROOT/packages/validator/test/fixtures/content-repo"
E2E="$(mktemp -d "${TMPDIR:-/tmp}/designiq-release-e2e.XXXXXX")"
STUB_PORT="${STUB_PORT:-8399}"
PORT_A="${PORT_A:-8321}"
PORT_B="${PORT_B:-8322}"
PASS=0; FAIL=0
ok()  { echo "PASS  $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL  $1"; FAIL=$((FAIL+1)); }
PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null; done; rm -rf "$E2E"; }
trap cleanup EXIT
# every request is bounded: a host or stub that stops answering fails its case instead of
# hanging the suite (curl takes the last --max-time a call names, so a call's own wins)
curl() { command curl --max-time 120 "$@"; }

mkdir -p "$E2E/origin/acme" "$E2E/empty" "$E2E/data1" "$E2E/data2"

# the live host only enumerates repos when app credentials exist — a throwaway
# RSA key is enough, the stub never verifies signatures
if [ -z "${GITHUB_APP_ID:-}" ]; then
  openssl genrsa -out "$E2E/app.pem" 2048 2>/dev/null
  export GITHUB_APP_ID="4711"
  export GITHUB_APP_PRIVATE_KEY_FILE="$E2E/app.pem"
fi

edit() { # $1=file $2=search $3=replace  (portable in-place substitution)
  # with `node -e` there is no script path: user args start at process.argv[1]
  node -e 'const fs=require("fs");const[,f,s,r]=process.argv;const t=fs.readFileSync(f,"utf8");if(!t.includes(s))throw new Error(`edit: "${s}" not found in ${f}`);fs.writeFileSync(f,t.replace(s,r));' "$1" "$2" "$3"
}

# ── origin 1: plain content repo (designiq.yml at the root) ──────────
SRC1="$E2E/src1"
cp -R "$FIXTURE" "$SRC1"
printf 'models: processes\n' > "$SRC1/designiq.yml"
git -C "$SRC1" init -q -b main && git -C "$SRC1" add -A
git -C "$SRC1" -c user.name=e2e -c user.email=e2e@test commit -qm "content"
git clone -q --bare "$SRC1" "$E2E/origin/acme/bpm-processes.git"

# ── origin 2: monorepo shape, legacy contract name (→ process-documentation/processes) ──
# (the copied fixture's own designiq.yml lands in process-documentation/ — not
# at the root, so it is just a file there; the root carries only the legacy name)
SRC2="$E2E/src2"
mkdir -p "$SRC2/process-documentation"
cp -R "$FIXTURE/." "$SRC2/process-documentation/"
printf 'processes: process-documentation/processes\n' > "$SRC2/bpmiq.yml" # legacy-name-ok: pins the legacy path
echo "# a monorepo" > "$SRC2/README.md"
git -C "$SRC2" init -q -b main && git -C "$SRC2" add -A
git -C "$SRC2" -c user.name=e2e -c user.email=e2e@test commit -qm "monorepo content"
git clone -q --bare "$SRC2" "$E2E/origin/acme/monorepo.git"

# ── stub provider ─────────────────────────────────────────────────────
STUB_PORT="$STUB_PORT" node "$HERE/stub-provider.ts" >"$E2E/stub.log" 2>&1 &
PIDS+=($!)
sleep 1
curl -s -X POST -d '{"repos":["acme/bpm-processes","acme/monorepo"]}' "http://localhost:$STUB_PORT/_control" >/dev/null

start_host() { # $1=repo $2=data-dir $3=port — sets HOST_PID
  PORT="$3" LIVE_DATA_DIR="$2" LIVE_AUTH=none LIVE_LOCAL_USER=petra \
  GITHUB_REPO="$1" LIVE_HOST_CONTENT_DIR="$E2E/empty" \
  GITHUB_BASE_URL="http://localhost:$STUB_PORT" GITHUB_API_URL="http://localhost:$STUB_PORT" \
  LIVE_GIT_URL_OVERRIDE="file://$E2E/origin" \
  LIVE_PUSH_URL_OVERRIDE="file://$E2E/origin/$1.git" \
  node "$REPO_ROOT/apps/live-host/src/server.ts" >"$E2E/host-$3.log" 2>&1 &
  HOST_PID=$!
  PIDS+=($HOST_PID)
}
release() { # $1=port $2=repo $3=id
  curl -s --max-time 60 -X POST "http://localhost:$1/api/repos/$2/release/$3"
}

# ═══ Case A: plain content repo ═══
start_host "acme/bpm-processes" "$E2E/data1" "$PORT_A"
sleep 2.5
curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/processes" >/dev/null
sleep 1
WS1="$E2E/data1/workspaces/acme/bpm-processes"
[ -d "$WS1/.git" ] && ok "A: workspace cloned" || bad "A: workspace not cloned"

R=$(release "$PORT_A" acme/bpm-processes two-pool)
echo "$R" | grep -q "nothing to release" && ok "A1: no-change release rejected" || bad "A1: expected 'nothing to release', got: $R"

R=$(release "$PORT_A" acme/bpm-processes ghost)
echo "$R" | grep -q "unknown process" && ok "A2: unknown process id rejected (404)" || bad "A2: expected 'unknown process', got: $R"

# ids come from file names now — the route decodes them; a percent-encoded id
# resolves, a malformed %-escape degrades to 404 (never a 500)
R=$(release "$PORT_A" acme/bpm-processes "gh%6fst")
echo "$R" | grep -q "unknown process" && ok "A2: percent-encoded id decoded (gh%6fst → ghost)" || bad "A2: decode failed: $R"
R=$(release "$PORT_A" acme/bpm-processes "bad%zz")
echo "$R" | grep -q "unknown process" && ok "A2: malformed %-escape is a 404, not a 500" || bad "A2: expected 404 on bad escape, got: $R"

edit "$WS1/processes/two-pool/two-pool.bpmn" 'name="Send offer"' 'name="Send revised offer"'
R=$(release "$PORT_A" acme/bpm-processes two-pool)
echo "$R" | grep -q '"pr"' && ok "A3: release succeeded → PR" || bad "A3: release failed: $R"
# bot-authored (ADR 0001): the dev session carries NO user token, yet the release
# publishes — because push + PR use the app installation token
echo "$R" | grep -q '"botAuthored": *true' && ok "A3: release is bot-authored (no user token needed)" || bad "A3: expected botAuthored=true, got: $R"
git -C "$E2E/origin/acme/bpm-processes.git" branch | grep -q "release/two-pool" && ok "A3: release branch on origin" || bad "A3: no release branch on origin"
BRANCH=$(git -C "$E2E/origin/acme/bpm-processes.git" branch | grep release/two-pool | tail -1 | tr -d ' *')
git -C "$E2E/origin/acme/bpm-processes.git" show --stat "$BRANCH" | grep -q "processes/two-pool/two-pool.bpmn" && ok "A3: diff touches the process file" || bad "A3: wrong paths in release commit"
# the commit is ATTRIBUTED to the human (git author), not the bot
AUTHOR=$(git -C "$E2E/origin/acme/bpm-processes.git" show -s --format='%an' "$BRANCH")
[ "$AUTHOR" = "petra" ] && ok "A3: commit authored by the releasing user (attribution)" || bad "A3: unexpected commit author '$AUTHOR'"
git -C "$E2E/origin/acme/bpm-processes.git" show -s --format='%b' "$BRANCH" | grep -q "Co-authored-by:" && ok "A3: Co-authored-by trailer present" || bad "A3: no Co-authored-by trailer"
# the PR says what the validator finds in what it ships: live edits are never gated (review M20)
BODY=$(curl -s "http://localhost:$STUB_PORT/_control" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s).pulls;process.stdout.write(p[p.length-1]?.body??"")})')
echo "$BODY" | grep -q "### Validation" && echo "$BODY" | grep -q "finds no problems in the 1 model this release ships" \
  && ok "A3: the PR body carries the Validation section" || bad "A3: no Validation section in the PR body: $BODY"

FOREIGN="$E2E/foreign"
git clone -q "$E2E/origin/acme/bpm-processes.git" "$FOREIGN"
edit "$FOREIGN/processes/two-pool/two-pool.bpmn" 'name="Review offer"' 'name="Review offer upstream"'
git -C "$FOREIGN" -c user.name=col -c user.email=c@test commit -qam "upstream tweak"
git -C "$FOREIGN" push -q origin main
edit "$WS1/processes/two-pool/two-pool.bpmn" 'name="Review offer"' 'name="Review final offer"'
R=$(release "$PORT_A" acme/bpm-processes two-pool)
# either gate against a silent revert (a conflict the catch-up marked, or upstream commits not
# taken in): the client branches on the code, the message is English and names the file
guarded() {
  echo "$1" | grep -Eq '"code":"release/(conflict|upstream-changed)"' && echo "$1" | grep -q " changed on main " \
    && echo "$1" | grep -q '"details":{"files":\["processes/two-pool/two-pool.bpmn"\]}'
}
guarded "$R" && ok "A4: upstream guard blocks silent revert" || bad "A4: expected upstream guard, got: $R"

# ═══ Case B: monorepo-shaped repo ═══
start_host "acme/monorepo" "$E2E/data2" "$PORT_B"
sleep 2.5
PROCS=$(curl -s --max-time 60 "http://localhost:$PORT_B/api/repos/acme/monorepo/processes")
echo "$PROCS" | grep -q "two-pool" && ok "B: monorepo processes listed (legacy bpmiq.yml folder honored)" || bad "B: monorepo listing failed: $PROCS" # legacy-name-ok: pins the legacy path
echo "$PROCS" | grep -q '"bpmn": *"process-documentation/processes/two-pool/two-pool.bpmn"' && ok "B: process paths are repo-relative" || bad "B: unexpected process paths: $PROCS"
WS2="$E2E/data2/workspaces/acme/monorepo"
edit "$WS2/process-documentation/processes/two-pool/two-pool.bpmn" 'name="Send offer"' 'name="Send better offer"'
R=$(release "$PORT_B" acme/monorepo two-pool)
echo "$R" | grep -q '"pr"' && ok "B: monorepo release succeeded" || bad "B: monorepo release failed: $R"
BRANCH=$(git -C "$E2E/origin/acme/monorepo.git" branch | grep release/two-pool | tail -1 | tr -d ' *')
STAT=$(git -C "$E2E/origin/acme/monorepo.git" show --stat "$BRANCH")
echo "$STAT" | grep -q "process-documentation/processes/two-pool" && ok "B: PR paths under process-documentation/ (config prefix)" || bad "B: PR paths wrong"
echo "$STAT" | grep -qE "^ processes/" && bad "B: bogus top-level processes/ in PR" || ok "B: no bogus top-level processes/"

# ═══ Case C: model-anchored todos (HTTP route → adapter → stub issue tracker) ═══
T=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"title":"Verify credit rule","body":"Threshold looks stale.","anchor":{"notation":"bpmn","model":"two-pool","elements":[{"id":"Task_send_offer","name":"Send revised offer"}]}}' \
  "http://localhost:$PORT_A/api/repos/acme/bpm-processes/todos")
echo "$T" | grep -q '"id": *"1"' && ok "C: todo created via HTTP (tracker issue #1)" || bad "C: todo create failed: $T"
echo "$T" | grep -q '"author": *"petra"' && ok "C: author attributed from the session" || bad "C: wrong author: $T"
L=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/todos?notation=bpmn&model=two-pool")
echo "$L" | grep -q '"model": *"two-pool"' && ok "C: todo listed with parsed anchor (process filter)" || bad "C: todo list failed: $L"
CLOSE=$(curl -s --max-time 60 -X POST \
  "http://localhost:$PORT_A/api/repos/acme/bpm-processes/todos/1/close")
echo "$CLOSE" | grep -q '"ok": *true' && ok "C: todo closed via HTTP" || bad "C: todo close failed: $CLOSE"
L2=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/todos")
echo "$L2" | grep -q '"id": *"1"' && bad "C: closed todo still listed: $L2" || ok "C: closed todo gone from the open list"
BADREQ=$(curl -s --max-time 60 -X POST -d '{"title":"  "}' \
  "http://localhost:$PORT_A/api/repos/acme/bpm-processes/todos")
echo "$BADREQ" | grep -q "title must be" && ok "C: blank title rejected (400)" || bad "C: expected title validation, got: $BADREQ"
BADELEM=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"title":"x","anchor":{"notation":"bpmn","model":"two-pool","elements":[{"id":"Task_SendOffer"}]}}' \
  "http://localhost:$PORT_A/api/repos/acme/bpm-processes/todos")
echo "$BADELEM" | grep -q '"code": *"todos/unknown-element"' && echo "$BADELEM" | grep -q "closest Task_send_offer" &&
  ok "C: unknown element id rejected (400) with the closest id" || bad "C: expected the unknown element refused, got: $BADELEM"

# ═══ Case D: folder + process creation (repo view create endpoints) ═══
F=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"path":"onboarding"}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/folders")
echo "$F" | grep -q '"path": *"onboarding"' && ok "D: folder created" || bad "D: folder create failed: $F"
FL=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/folders")
echo "$FL" | grep -q '"onboarding"' && ok "D: EMPTY folder listed (survives before its first process)" || bad "D: folder missing from list: $FL"
FDUP=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"path":"onboarding"}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/folders")
echo "$FDUP" | grep -q "already exists" && ok "D: duplicate folder is a 409" || bad "D: expected 409, got: $FDUP"
FBAD=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"path":"../escape"}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/folders")
echo "$FBAD" | grep -q "invalid folder" && ok "D: traversal in the folder path refused (400)" || bad "D: expected 400, got: $FBAD"

P=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"name":"Employee Onboarding","folder":"onboarding"}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/processes")
echo "$P" | grep -q '"id": *"employee-onboarding"' && ok "D: process created (title slugged to the id)" || bad "D: process create failed: $P"
echo "$P" | grep -q '"folder": *"onboarding"' && ok "D: created row carries its folder" || bad "D: folder field wrong: $P"
[ -f "$WS1/processes/onboarding/employee-onboarding.bpmn" ] && ok "D: template written into the workspace" || bad "D: file not in workspace"
PROCS=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/processes")
echo "$PROCS" | grep -q '"bpmn": *"processes/onboarding/employee-onboarding.bpmn"' && ok "D: new process in the listing" || bad "D: not listed: $PROCS"
# untracked files must count as dirty (changedPaths includes ls-files --others)
echo "$PROCS" | grep -q '"folder": *"onboarding", *"dirty": *true' && ok "D: brand-new (untracked) process is dirty" || bad "D: expected dirty:true for the new process: $PROCS"
PDUP=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"name":"Employee Onboarding"}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/processes")
echo "$PDUP" | grep -q "already exists" && ok "D: duplicate id refused repo-wide (409)" || bad "D: expected 409, got: $PDUP"

# decisions: the .dmn sibling of the process create endpoint
DEC=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"name":"Travel Approval","folder":"onboarding"}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/decisions")
echo "$DEC" | grep -q '"id": *"travel-approval"' && ok "D: decision created (title slugged to the id)" || bad "D: decision create failed: $DEC"
[ -f "$WS1/processes/onboarding/travel-approval.dmn" ] && ok "D: dmn template written into the workspace" || bad "D: dmn file not in workspace"
grep -q '<decisionTable' "$WS1/processes/onboarding/travel-approval.dmn" && ok "D: dmn template holds a decision table" || bad "D: dmn template malformed"
DECS=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/decisions")
echo "$DECS" | grep -q '"path": *"processes/onboarding/travel-approval.dmn"' && ok "D: new decision in the listing" || bad "D: decision not listed: $DECS"
echo "$DECS" | grep -q '"dirty": *true' && ok "D: brand-new (untracked) decision is dirty" || bad "D: expected dirty:true for the new decision: $DECS"
DDUP=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"name":"Travel Approval"}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/decisions")
echo "$DDUP" | grep -q "already exists" && ok "D: duplicate decision id refused repo-wide (409)" || bad "D: expected 409, got: $DDUP"

# the never-committed file must release cleanly (worktree cp + add of a new path)
R=$(release "$PORT_A" acme/bpm-processes employee-onboarding)
echo "$R" | grep -q '"pr"' && ok "D: brand-new process released → PR" || bad "D: release of new file failed: $R"
BRANCH=$(git -C "$E2E/origin/acme/bpm-processes.git" branch | grep release/employee-onboarding | tail -1 | tr -d ' *')
git -C "$E2E/origin/acme/bpm-processes.git" show --stat "$BRANCH" | grep -q "processes/onboarding/employee-onboarding.bpmn" && ok "D: release ships the new file" || bad "D: new file missing from release commit"

# ═══ Case E: file-selection release (GET /changes + POST /release) ═══
CH=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/changes")
echo "$CH" | grep -q '"path": *"processes/onboarding/travel-approval.dmn"' && ok "E: changes lists the new decision" || bad "E: changes wrong: $CH"
echo "$CH" | grep -q '"status": *"added"' && ok "E: untracked files report status added" || bad "E: no added status: $CH"

# a modified + a deleted file join the pool
printf '<!-- release-e2e tweak -->\n' >> "$WS1/processes/order-to-cash/order-to-cash.bpmn"
rm "$WS1/processes/order-to-cash/decisions/credit-check.dmn"
CH=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/changes")
echo "$CH" | grep -q '"path": *"processes/order-to-cash/order-to-cash.bpmn", *"status": *"modified"' && ok "E: tracked edit reports modified" || bad "E: no modified status: $CH"
echo "$CH" | grep -q '"path": *"processes/order-to-cash/decisions/credit-check.dmn", *"status": *"deleted"' && ok "E: workspace delete reports deleted" || bad "E: no deleted status: $CH"

# gates: empty selection 400, unchanged file 409
R=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"files":[]}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/release")
echo "$R" | grep -q "at least one" && ok "E: empty selection refused (400)" || bad "E: expected 400, got: $R"
R=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"files":["designiq.yml"]}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/release")
echo "$R" | grep -q "not changed" && ok "E: unchanged file refused (409)" || bad "E: expected not-changed, got: $R"
# a file that moved UPSTREAM is in the pool but the guard must block it
R=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"files":["processes/two-pool/two-pool.bpmn"]}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/release")
guarded "$R" && ok "E: upstream guard blocks per selected file" || bad "E: expected upstream guard, got: $R"

# release a SELECTION: the new dmn + the deletion, NOT the modified bpmn
R=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"files":["processes/onboarding/travel-approval.dmn","processes/order-to-cash/decisions/credit-check.dmn"],"title":"Decision cleanup"}' \
  "http://localhost:$PORT_A/api/repos/acme/bpm-processes/release")
echo "$R" | grep -q '"pr"' && ok "E: file selection released → PR" || bad "E: selection release failed: $R"
echo "$R" | grep -q '"branch": *"release/decision-cleanup-' && ok "E: branch slug derives from the title" || bad "E: wrong branch: $R"
EBRANCH=$(git -C "$E2E/origin/acme/bpm-processes.git" branch | grep release/decision-cleanup | tail -1 | tr -d ' *')
ESHIP=$(git -C "$E2E/origin/acme/bpm-processes.git" show --name-status --format= "$EBRANCH")
echo "$ESHIP" | grep -q "A	processes/onboarding/travel-approval.dmn" && ok "E: new decision shipped as add" || bad "E: dmn missing from commit: $ESHIP"
echo "$ESHIP" | grep -q "D	processes/order-to-cash/decisions/credit-check.dmn" && ok "E: workspace delete shipped as delete" || bad "E: deletion missing: $ESHIP"
echo "$ESHIP" | grep -q "order-to-cash.bpmn" && bad "E: UNSELECTED file leaked into the release: $ESHIP" || ok "E: unselected modified file stays behind"

# non-ASCII filenames must survive the git listing un-quoted (core.quotepath)
printf '<definitions/>' > "$WS1/processes/onboarding/prüfung.dmn"
CH=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/changes")
echo "$CH" | grep -q '"path": *"processes/onboarding/prüfung.dmn"' && ok "E: umlaut filename listed un-quoted" || bad "E: quoted/mangled path: $CH"
R=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"files":["processes/onboarding/prüfung.dmn"],"title":"Umlaut check"}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/release")
echo "$R" | grep -q '"pr"' && ok "E: umlaut filename releases" || bad "E: umlaut release failed: $R"

# the pool is confined to the designiq.yml content scope — checkout files outside
# the processes folder never appear and never release
printf 'operator scratch\n' > "$WS1/NOTES.md"
CH=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/changes")
echo "$CH" | grep -q "NOTES.md" && bad "E: out-of-scope file leaked into the pool: $CH" || ok "E: out-of-scope file stays out of the pool"
R=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"files":["NOTES.md"]}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/release")
echo "$R" | grep -q "not changed" && ok "E: out-of-scope file refused (409)" || bad "E: expected not-changed for out-of-scope, got: $R"

# ═══ Case F: move a model into another folder (#182) ═══
OLD_IH="processes/order-to-cash/subprocesses/invoice-handling.bpmn"
NEW_IH="processes/billing/invoice-handling.bpmn"
MV=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d "{\"paths\":[\"$OLD_IH\"],\"folder\":\"billing\"}" "http://localhost:$PORT_A/api/repos/acme/bpm-processes/move")
echo "$MV" | grep -q "\"to\": *\"$NEW_IH\"" && ok "F: model moved over HTTP (folder created on the way)" || bad "F: move failed: $MV"
[ -f "$WS1/$NEW_IH" ] && [ ! -e "$WS1/$OLD_IH" ] && ok "F: file moved in the workspace" || bad "F: workspace not moved"
CH=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/bpm-processes/changes")
echo "$CH" | grep -q "\"path\": *\"$OLD_IH\", *\"status\": *\"deleted\"" && echo "$CH" | grep -q "\"path\": *\"$NEW_IH\", *\"status\": *\"added\"" \
  && ok "F: the move shows as delete + add in /changes" || bad "F: move not in the pool: $CH"
MVBAD=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"paths":["designiq.yml"],"folder":"billing"}' "http://localhost:$PORT_A/api/repos/acme/bpm-processes/move")
echo "$MVBAD" | grep -q "not a model" && ok "F: a non-model file is refused (404)" || bad "F: expected not-a-model, got: $MVBAD"
# selecting only the NEW half ships the whole move — git records a rename
R=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d "{\"files\":[\"$NEW_IH\"],\"title\":\"Move invoice handling\"}" "http://localhost:$PORT_A/api/repos/acme/bpm-processes/release")
echo "$R" | grep -q '"pr"' && ok "F: moved model released → PR" || bad "F: release of the move failed: $R"
FBRANCH=$(git -C "$E2E/origin/acme/bpm-processes.git" branch | grep release/move-invoice-handling | tail -1 | tr -d ' *')
FSHIP=$(git -C "$E2E/origin/acme/bpm-processes.git" show -M --name-status --format= "$FBRANCH")
echo "$FSHIP" | grep -qE "^R[0-9]+	$OLD_IH	$NEW_IH\$" && ok "F: one half selected → the commit is a git rename" || bad "F: expected a rename: $FSHIP"
# the per-process release (MCP release_process) ships the whole move as well
R=$(release "$PORT_A" acme/bpm-processes invoice-handling)
echo "$R" | grep -q '"pr"' && ok "F: moved process released by id → PR" || bad "F: per-process release failed: $R"
PBRANCH=$(git -C "$E2E/origin/acme/bpm-processes.git" branch | grep release/invoice-handling | tail -1 | tr -d ' *')
PSHIP=$(git -C "$E2E/origin/acme/bpm-processes.git" show -M --name-status --format= "$PBRANCH")
echo "$PSHIP" | grep -qE "^R[0-9]+	$OLD_IH	$NEW_IH\$" && ok "F: release by id is a git rename too" || bad "F: expected a rename: $PSHIP"

# ═══ Case G: catch-up with main per file (#185) ═══
CHANGES="http://localhost:$PORT_A/api/repos/acme/bpm-processes/changes"
TP="processes/two-pool/two-pool.bpmn"
OTC="processes/order-to-cash/order-to-cash.bpmn"
DOC="processes/order-to-cash/docs/overview.md"
release_files() { # $1=path $2=title — a file-selection release (second-stamped branch)
  curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
    -d "{\"files\":[\"$1\"],\"title\":\"$2\"}" "http://localhost:$PORT_A/api/repos/acme/bpm-processes/release"
}
resolve() { # $1=path $2=main|workspace
  curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
    -d "{\"path\":\"$1\",\"keep\":\"$2\"}" "http://localhost:$PORT_A/api/repos/acme/bpm-processes/conflicts"
}
# A4 left two-pool changed on both sides: released here, edited on, changed upstream
CH=$(curl -s --max-time 60 "$CHANGES")
echo "$CH" | grep -qE "\"path\": *\"$TP\"[^}]*\"conflict\": *true" && ok "G: /changes flags the file changed on both sides" || bad "G: no conflict flag: $CH"
R=$(resolve "processes/nope.bpmn" workspace)
echo "$R" | grep -q '"code": *"conflict/not-found"' && ok "G: resolving an unflagged path is a 404" || bad "G: expected conflict/not-found, got: $R"
R=$(resolve "$TP" workspace)
echo "$R" | grep -q '"keep": *"workspace"' && ok "G: conflict resolved — keep the workspace's version" || bad "G: resolve failed: $R"
R=$(release_files "$TP" "Keep final offer")
echo "$R" | grep -q '"pr"' && ok "G: the kept version releases deliberately" || bad "G: release after resolve failed: $R"
GBRANCH=$(echo "$R" | sed -E 's/.*"branch": *"([^"]+)".*/\1/')

# the PR merges (squashed — main gets a NEW commit), and someone else changes
# a file nobody touched in the workspace
git -C "$FOREIGN" fetch -q origin "$GBRANCH"
git -C "$FOREIGN" merge -q --squash FETCH_HEAD
git -C "$FOREIGN" -c user.name=col -c user.email=c@test commit -qm "squash: $GBRANCH"
printf '# Overview\n\nupdated upstream\n' > "$FOREIGN/$DOC"
git -C "$FOREIGN" -c user.name=col -c user.email=c@test commit -qam "docs upstream"
git -C "$FOREIGN" push -q origin main

# edit on, release again: only the new edit ships, no upstream-guard 409
edit "$WS1/$TP" 'name="Review final offer"' 'name="Review final offer v2"'
R=$(release_files "$TP" "Final offer v2")
echo "$R" | grep -q '"pr"' && ok "G: releasing again after the merge works (no upstream-guard 409)" || bad "G: re-release failed: $R"
GBRANCH2=$(echo "$R" | sed -E 's/.*"branch": *"([^"]+)".*/\1/')
NUM=$(git -C "$E2E/origin/acme/bpm-processes.git" diff --numstat "$GBRANCH2~1" "$GBRANCH2")
[ "$NUM" = "1	1	$TP" ] && ok "G: the second release ships only the new edit" || bad "G: unexpected diff: $NUM"
[ "$(cat "$WS1/$DOC")" = "$(git -C "$E2E/origin/acme/bpm-processes.git" show "main:$DOC")" ] && ok "G: upstream work on an untouched file reached the workspace" || bad "G: $DOC not caught up"
CH=$(curl -s --max-time 60 "$CHANGES")
echo "$CH" | grep -q "$DOC" && bad "G: upstream's file shows as a reverse change: $CH" || ok "G: upstream's file is no change"
echo "$CH" | grep -q "\"path\": *\"$OTC\"" && ok "G: a colleague's unreleased edit survived the catch-up" || bad "G: unreleased edit lost: $CH"

# changed outside the platform while the workspace holds an unreleased edit
git -C "$FOREIGN" pull -q --ff-only origin main
edit "$FOREIGN/$OTC" 'name="Validate order"' 'name="Validate order (outside)"'
git -C "$FOREIGN" -c user.name=col -c user.email=c@test commit -qam "outside edit"
git -C "$FOREIGN" push -q origin main
R=$(release_files "$OTC" "Order tweak")
echo "$R" | grep -q '"code": *"release/conflict"' && ok "G: a file changed on both sides is refused (409 release/conflict)" || bad "G: expected release/conflict, got: $R"
grep -q "release-e2e tweak" "$WS1/$OTC" && ok "G: the local version is kept" || bad "G: local edit lost"
R=$(resolve "$OTC" main)
echo "$R" | grep -q '"keep": *"main"' && ok "G: conflict resolved — take main's version" || bad "G: resolve main failed: $R"
[ "$(cat "$WS1/$OTC")" = "$(git -C "$E2E/origin/acme/bpm-processes.git" show "main:$OTC")" ] && ok "G: the file now holds main's version" || bad "G: $OTC is not main's version"
CH=$(curl -s --max-time 60 "$CHANGES")
echo "$CH" | grep -q "$OTC" && bad "G: resolved file still in the pool: $CH" || ok "G: the resolved file left the release pool"

# ═══ Case H: rename a process — callers, todos and the release follow (#208) ═══
API="http://localhost:$PORT_A/api/repos/acme/bpm-processes"
T=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d '{"title":"Dunning wording","anchor":{"notation":"bpmn","model":"invoice-handling"}}' "$API/todos")
echo "$T" | grep -q '"model": *"invoice-handling"' && ok "H: a todo is filed on invoice-handling" || bad "H: todo create failed: $T"
RN=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d "{\"path\":\"$NEW_IH\",\"name\":\"Billing run\"}" "$API/rename")
RENAMED="processes/billing/billing-run.bpmn"
echo "$RN" | grep -q "\"path\": *\"$RENAMED\"" && ok "H: renamed over HTTP (slugged)" || bad "H: rename failed: $RN"
echo "$RN" | grep -q '"todoJob"' && ok "H: the rename started the todo move" || bad "H: no todo job: $RN"
[ -f "$WS1/$RENAMED" ] && [ ! -e "$WS1/$NEW_IH" ] && ok "H: file renamed in the workspace" || bad "H: workspace not renamed"
grep -q 'calledElement="billing-run"' "$WS1/processes/order-to-cash/order-to-cash.bpmn" && ok "H: the caller's calledElement follows" || bad "H: caller not rewritten"
for _ in $(seq 1 30); do
  J=$(curl -s --max-time 10 "$API/todo-jobs")
  echo "$J" | grep -q '"state": *"done"' && break
  sleep 0.5
done
echo "$J" | grep -q '"id": *"move:bpmn:invoice-handling".*"state": *"done"' && ok "H: the todo job finished" || bad "H: todo job not done: $J"
L=$(curl -s --max-time 60 "$API/todos?notation=bpmn&model=billing-run")
echo "$L" | grep -q '"title": *"Dunning wording"' && ok "H: the todo is listed under the new id" || bad "H: todo not under billing-run: $L"
echo "$L" | grep -q '"model": *"billing-run"' && ok "H: its anchor names the new id" || bad "H: anchor not re-anchored: $L"
L=$(curl -s --max-time 60 "$API/todos?notation=bpmn&model=invoice-handling")
echo "$L" | grep -q "Dunning wording" && bad "H: todo still under the old id: $L" || ok "H: nothing left under the old id"
CH=$(curl -s --max-time 60 "$API/changes")
echo "$CH" | grep -q "\"path\": *\"$RENAMED\", *\"status\": *\"added\"[^}]*\"renamedFrom\": *\"$OLD_IH\"" \
  && ok "H: /changes names where the renamed file came from (chain: move + rename)" || bad "H: no renamedFrom: $CH"
R=$(curl -s --max-time 60 -X POST -H "Content-Type: application/json" \
  -d "{\"files\":[\"$RENAMED\"],\"title\":\"Rename invoice handling\"}" "$API/release")
echo "$R" | grep -q '"pr"' && ok "H: renamed process released → PR" || bad "H: release of the rename failed: $R"
HBRANCH=$(git -C "$E2E/origin/acme/bpm-processes.git" branch | grep release/rename-invoice-handling | tail -1 | tr -d ' *')
HSHIP=$(git -C "$E2E/origin/acme/bpm-processes.git" show -M --name-status --format= "$HBRANCH")
echo "$HSHIP" | grep -qE "^R[0-9]+	$OLD_IH	$RENAMED\$" && ok "H: one half selected → the commit is a git rename" || bad "H: expected a rename: $HSHIP"
echo "$R" | grep -q "$OTC still names invoice-handling on main" \
  && ok "H: the release names the caller it leaves naming the old id on main (L14)" || bad "H: no warning about the caller: $R"
BODY=$(curl -s "http://localhost:$STUB_PORT/_control" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s).pulls;process.stdout.write(p[p.length-1]?.body??"")})')
echo "$BODY" | grep -q "### Not in this release" && ok "H: so does the PR body" || bad "H: no 'Not in this release' section: $BODY"

# ═══ Case I: a pull request the host refuses (M69) ═══
control() { curl -s -X POST -d "$1" "http://localhost:$STUB_PORT/_control" >/dev/null; }
origin_branches() { git -C "$E2E/origin/acme/bpm-processes.git" branch --format='%(refname:short)'; }
edit "$WS1/$TP" 'name="Review final offer v2"' 'name="Review final offer v3"'
control '{"failPulls":{"count":1,"status":403,"message":"You have exceeded a secondary rate limit.","retryAfter":120}}'
R=$(release_files "$TP" "Rate limited")
echo "$R" | grep -q '"code": *"release/rate-limited"' && ok "I: a rate limit is release/rate-limited" || bad "I: expected release/rate-limited, got: $R"
echo "$R" | grep -q "nothing was released. Try again in about 2 minutes." && ok "I: it says when to try again" || bad "I: no wait named: $R"
origin_branches | grep -q "release/rate-limited" && bad "I: the pushed branch was left behind" || ok "I: no branch left behind"
control '{"failPulls":{"count":1,"status":422,"message":"Validation Failed"}}'
R=$(release_files "$TP" "Refused")
echo "$R" | grep -q "GitHub refused to open the pull request (422: Validation Failed), so nothing was released" \
  && ok "I: a refusal names GitHub's reason" || bad "I: unexpected refusal text: $R"
echo "$R" | grep -qE "Command failed|$E2E|/workspaces/" && bad "I: an internal path reached the client: $R" || ok "I: no internal path in the answer"
origin_branches | grep -q "release/refused" && bad "I: the refused branch was left behind" || ok "I: the refused branch is gone too"
R=$(release_files "$TP" "After the limit")
echo "$R" | grep -q '"pr"' && ok "I: the retry opens the pull request" || bad "I: retry failed: $R"
[ "$(origin_branches | grep -c '^release/after-the-limit')" = "1" ] && ok "I: one branch for the release that went through" || bad "I: branches: $(origin_branches)"

# ═══ Case J: main's history rewritten (M8) ═══
probe() { # $1=name: a new process released on its own (every release fetches and catches up first)
  curl -s --max-time 60 -X POST -H "Content-Type: application/json" -d "{\"name\":\"$1\"}" "$API/processes" >/dev/null
  release_files "processes/$1.bpmn" "$1"
}
git -C "$FOREIGN" pull -q --ff-only origin main
BEFORE=$(git -C "$FOREIGN" rev-parse HEAD)
printf '# Overview\n\nB ACCIDENTAL\n' > "$FOREIGN/$DOC"
git -C "$FOREIGN" -c user.name=col -c user.email=c@test commit -qam "accidental"
git -C "$FOREIGN" push -q origin main
R=$(probe probe-one)
grep -q "B ACCIDENTAL" "$WS1/$DOC" && ok "J: the accidental commit reached the workspace" || bad "J: not caught up: $R"
git -C "$FOREIGN" reset -q --hard "$BEFORE"
git -C "$FOREIGN" push -q --force origin main
R=$(probe probe-two)
echo "$R" | grep -q '"pr"' && ok "J: a release after the force-push goes through (no stuck catch-up)" || bad "J: release failed: $R"
grep -q "B ACCIDENTAL" "$WS1/$DOC" && bad "J: the removed content stayed in the workspace" || ok "J: the removed content left the workspace"
CH=$(curl -s --max-time 60 "$CHANGES")
echo "$CH" | grep -q "$DOC" && bad "J: the removed content is a change to release: $CH" || ok "J: nothing left a release could bring back"
grep -q "WARN: acme/bpm-processes: the history of main was rewritten" "$E2E/host-$PORT_A.log" \
  && ok "J: the operator is told" || bad "J: no WARN line in the host log"

# ═══ Case K: the repository renamed on GitHub (M9) ═══
edit "$WS1/$TP" 'name="Review final offer v3"' 'name="Review final offer v4"'
mv "$E2E/origin/acme/bpm-processes.git" "$E2E/origin/acme/process-models.git"
control '{"rename":{"from":"acme/bpm-processes","to":"acme/process-models"}}'
REPOS=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos?refresh=1")
echo "$REPOS" | grep -q '"acme/process-models"' && ok "K: the new name is connected" || bad "K: not listed: $REPOS"
echo "$REPOS" | grep -q '"acme/bpm-processes"' && bad "K: the old name is still connected: $REPOS" || ok "K: the old name is gone, not doubled"
WSK="$E2E/data1/workspaces/acme/process-models"
[ -d "$WSK/.git" ] && [ ! -e "$WS1" ] && ok "K: the checkout moved with it" || bad "K: checkout not moved"
CH=$(curl -s --max-time 60 "http://localhost:$PORT_A/api/repos/acme/process-models/changes")
echo "$CH" | grep -q "\"path\": *\"$TP\"" && ok "K: the unreleased edit is listed under the new name" || bad "K: unreleased edit lost: $CH"
grep -q "acme/bpm-processes is acme/process-models now" "$E2E/host-$PORT_A.log" && ok "K: the host says so" || bad "K: no log line"

echo; echo "── $PASS passed, $FAIL failed ──"
exit "$FAIL"
