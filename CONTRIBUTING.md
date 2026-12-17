# Contributing to designIQ

**There is no build step.** This repo runs raw TypeScript on Node >= 23.6 via type
stripping; `pnpm typecheck` is the only type gate. Backends and packages execute their
`.ts` sources directly — the only things that bundle are the SPAs and the VS Code
extension (`pnpm build`).

## External contributions

We're currently not accepting pull requests from outside the team. We don't have the resources to fully review and validate external contributions, so we can't guarantee that a merged change keeps the project free of bugs, free of security vulnerabilities or malicious code, and consistent with requirements that make sense for it. Pull requests opened by external contributors will be closed.

If you've found a bug or have an idea, please [open an issue](https://github.com/Miragon/design-iq/issues/new) instead. We read every one, and it's the best way to get something onto our radar.

## Toolchain

**pnpm only.** `pnpm install`, `pnpm --filter <pkg> …`, never `npm`/`yarn`. The root
`preinstall` (a line of node, nothing it downloads) fails an install that npm, yarn or bun
runs, and pnpm switches to the version `packageManager` names. npm and npx themselves keep
working in the repository, so do not name pnpm in `devEngines`: npm checks it on every command
and would refuse `npx` too. Raise the version in `packageManager` and both Dockerfiles together
(`apps/live-host/test/dockerfile.test.ts` holds them to each other), then run `pnpm install`.

## Dev setup

```bash
pnpm install
pnpm live-host      # platform server: sync + API + web app on http://localhost:8301
pnpm web:dev        # web client with hot reload (proxies to the Live Host)
```

## Local gates (mirror CI, run in this order)

```bash
pnpm lint           # eslint
pnpm arch           # dependency-cruiser — architecture boundaries (ADR 0003)
pnpm format:check   # prettier
pnpm typecheck      # the type gate — there is no compile step to catch you later
pnpm validate       # content validation of process-documentation/
pnpm test           # workspace tests
pnpm build          # SPAs + extension bundle
```

Each package's `test` script bounds every test to 5 minutes and preloads the exit guard into
each test file's process
(`node --test --test-timeout=300000 --import ../../scripts/test-exit-guard.mjs`): a test that
waits for something that never comes fails after 5 minutes, and a test file whose process a
server, a socket or a timer keeps alive 10 s after its last test fails, naming what holds it,
instead of hanging the run. Otherwise a test file's process ends by itself, after everything it
reported has reached the log; `--test-force-exit` ended it before that, and the log lost the
last tests of a file and the runner's summary (`apps/live-host/test/test-scripts.test.ts`).
Close what a test opens, in the test or in an `after` hook. The last test is the last one that
ran, also one a file registers after an `await` at module level, on Node 24 and 26; on Node 22,
whose `node:test` does not report a test's start, the 10 s start once the tests registered
before such an `await` are done, so there register every test before it. A test removes the
temporary directories it makes, also when it fails: the packages whose tests make them have a
`test/temp-dir.ts` whose `tempDir(prefix)` removes them when the test file's process exits.
In those packages `pnpm lint` refuses a `mkdtemp` of the system's temp folder anywhere else
(`no-restricted-syntax`, `eslint.config.js`).

A PR is expected green on all seven. If you edit **content** — the models under
`process-documentation/` — `pnpm validate` must pass before you finish; incomplete BPMNDI, a
dangling `callActivity` or a failing decision test are caught here (hard rule 1 in `CLAUDE.md`).
The validator's report on them is pinned too (`example*.txt` in
`packages/validator/test/fixtures/cli-report/`, `cli-report.test.ts`):
`DESIGNIQ_CLI_REPORT=write pnpm --filter @miragon/design-iq-validator test` rewrites it, and its
diff is the change of the report your edit makes.

CI runs these on Node 26, the Node of the live-host image, and the validator's and the MCP
server's tests on Node 22 as well, the oldest Node their `engines` promise. For a change that
reaches the image it also builds the image and boots it:

```bash
docker build --file apps/live-host/Dockerfile --tag designiq-live-host:smoke .
scripts/smoke-live-host-image.sh designiq-live-host:smoke
```

For a change that moves a Miragon package, the code that mounts one or a dependency of apps/web,
CI also runs `pnpm --filter @designiq/web test:browser`: the modeler contract's conformance kit
against the Miragon renderers in headless Chromium (`apps/web/README.md`). Run it too, after
installing Chromium once with `pnpm --filter @designiq/web exec playwright install --only-shell chromium`.

## Architecture rules (ADR 0003)

`domain/` is pure. `application/` never imports adapter implementations — they are injected
against `ports/`. A new vendor (GitLab, Jira, …) is a new `adapters/<vendor>/` folder
against the existing ports, never a change to a use-case. `pnpm arch` enforces all of this;
the grandfather list in `.dependency-cruiser.mjs` shrinks monotonically — the PR that moves
a module deletes its exception, and no PR adds one.

Contributing a connector? Start at [docs/extending/connectors.md](docs/extending/connectors.md).

## Commits and PRs

- **Sign-off, not CLA**: we use the [DCO](https://developercertificate.org/). Sign every
  commit with `git commit -s`.
- Keep PRs small and single-purpose — one connector, one fix, one refactor. Large PRs that
  mix concerns will be asked to split.
- Green gate before review: run the local gates above, and `test:browser` where it applies;
  CI runs the same list.
