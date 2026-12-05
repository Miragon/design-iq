# designIQ Live Host — the collaborative modeling server (Hocuspocus sync + REST API +
# web app + /mcp on ONE port). Multi-repo: connected repos are cloned on demand, so the
# runtime needs git. Build context = the monorepo root (pnpm workspace).
#
# Published as ghcr.io/miragon/designiq-live-host by .github/workflows/release.yml —
# the same image serves on-prem installs and Miragon's hosted cells (ADR 0004).
#
# Four stages: `base` (pnpm), `build` (every workspace dependency, to build the web
# app), `runtime-deps` (the production dependencies of the Live Host and its workspace
# packages alone) and the runtime, which takes the web app's bundle from the second
# and node_modules from the third. No dev tool, test, bundler or package manager reaches
# the image an operator runs and a scanner reads (test/dockerfile.test.ts holds it to that).

# Both base stages by digest: a tag can be moved under us. Dependabot (docker) raises
# the digest with the tag, in both FROM lines at once.
FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS base
# pnpm at exactly the version of the root package.json's "packageManager": Node 26
# no longer bundles Corepack, and an unpinned install would run whatever version
# was published last (test/dockerfile.test.ts holds the two together)
RUN npm install --global pnpm@11.1.3
WORKDIR /app
# workspace manifests first (better layer caching for installs)
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json .npmrc ./
# the patches pnpm-workspace.yaml applies at install (patchedDependencies)
COPY patches ./patches/

FROM base AS build
COPY apps/live-host/package.json ./apps/live-host/
COPY apps/web/package.json ./apps/web/
COPY apps/vscode/package.json ./apps/vscode/
COPY packages/notations/package.json ./packages/notations/
COPY packages/decisions/package.json ./packages/decisions/
COPY packages/ui-kit/package.json ./packages/ui-kit/
COPY packages/api-client/package.json ./packages/api-client/
COPY packages/cell-protocol/package.json ./packages/cell-protocol/
COPY packages/content-core/package.json ./packages/content-core/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/github-app/package.json ./packages/github-app/
COPY packages/live-client/package.json ./packages/live-client/
COPY packages/http-kit/package.json ./packages/http-kit/
COPY packages/mcp-kit/package.json ./packages/mcp-kit/
COPY packages/model-engines/package.json ./packages/model-engines/
COPY packages/validator/package.json ./packages/validator/
COPY packages/mcp/package.json ./packages/mcp/
# --frozen-lockfile: install the EXACT versions CI validated (reproducible + closes
# in-range dependency substitution into the OAuth/token-minting image)
RUN pnpm install --frozen-lockfile
# source + build the web app the live host serves
COPY . .
RUN pnpm --filter @designiq/web build

# What the server imports at runtime, installed on its own: the manifests of the Live
# Host and of every workspace package it runs (scripts/check-docker-workspace-coverage.mjs
# names a missing one), and only their production dependencies. `pnpm deploy` is no
# option: it copies the workspace packages into node_modules, and Node strips no types
# there (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING), while these run from their .ts.
FROM base AS runtime-deps
COPY apps/live-host/package.json ./apps/live-host/
COPY packages/cell-protocol/package.json ./packages/cell-protocol/
COPY packages/content-core/package.json ./packages/content-core/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/decisions/package.json ./packages/decisions/
COPY packages/github-app/package.json ./packages/github-app/
COPY packages/http-kit/package.json ./packages/http-kit/
COPY packages/live-client/package.json ./packages/live-client/
COPY packages/mcp-kit/package.json ./packages/mcp-kit/
COPY packages/model-engines/package.json ./packages/model-engines/
COPY packages/notations/package.json ./packages/notations/
COPY packages/validator/package.json ./packages/validator/
# The validator runs from its source here and imports @designiq/notations and, for its
# CLI's --decisions, @designiq/decisions, which its npm package has bundled and so names
# under devDependencies: --prod links no devDependency, so those links are made by hand. No lifecycle script runs (the
# root's prepare would start husky, a dev tool), and everything that only the install
# read goes afterwards, the lockfile first: it names every package of the monorepo.
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@designiq/live-host..." \
  && mkdir -p packages/validator/node_modules/@designiq \
  && ln -s ../../../notations packages/validator/node_modules/@designiq/notations \
  && ln -s ../../../decisions packages/validator/node_modules/@designiq/decisions \
  && rm -r pnpm-workspace.yaml pnpm-lock.yaml .npmrc patches

FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
LABEL org.opencontainers.image.title="designIQ Live Host" \
  org.opencontainers.image.description="Collaborative modeling and architecture with AI — live, Git-native, with every model a file in your repo." \
  org.opencontainers.image.source="https://github.com/Miragon/design-iq" \
  org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production PORT=8080 LIVE_DATA_DIR=/data
WORKDIR /app
# git: clone/fetch/worktree of connected repos at runtime; ca-certs for HTTPS. The
# upgrade brings the Debian fixes published since the base image was built. npm, which
# the base image ships and nothing here runs, goes: a scanner reports the modules it
# bundles (undici, brace-expansion) as if the server used them (corepack too, should a
# later base image bring it back). scripts/smoke-live-host-image.sh looks for all three.
RUN apt-get update \
  && apt-get upgrade -y --no-install-recommends \
  && apt-get install -y --no-install-recommends git ca-certificates tini \
  && rm -rf /var/lib/apt/lists/* \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
# node_modules of the root and of every package below, then their sources from the
# build context (.dockerignore keeps out node_modules and test/, so the links stay
# the ones of runtime-deps), then the built web app. Intentionally NOT
# process-documentation: the deployed platform clones real content repos, it doesn't
# serve bundled demo content.
COPY --from=runtime-deps /app ./
COPY apps/live-host ./apps/live-host
COPY packages/cell-protocol ./packages/cell-protocol
COPY packages/content-core ./packages/content-core
COPY packages/contracts ./packages/contracts
COPY packages/decisions ./packages/decisions
COPY packages/github-app ./packages/github-app
COPY packages/http-kit ./packages/http-kit
COPY packages/live-client ./packages/live-client
COPY packages/mcp-kit ./packages/mcp-kit
COPY packages/model-engines ./packages/model-engines
COPY packages/notations ./packages/notations
COPY packages/validator ./packages/validator
COPY --from=build /app/apps/web/dist ./apps/web/dist
# /data belongs to the user below, and to nobody else (700): a fresh named volume takes
# this owner and mode from the image, while a bind mount and a volume an older image
# wrote as root need it handed over once (docs/on-prem/README.md; the server names the
# command at boot). What the Live Host writes there is its user's only (umask 077)
RUN mkdir -p /data && chown 1000:1000 /data && chmod 700 /data
# git refuses a repository whose owner is not the user running it ("dubious
# ownership"). The checkouts here are the Live Host's own clones and an operator's
# bind mount, which Docker Desktop shows as root's and a Kubernetes fsGroup leaves
# root's: only the server runs git in this container, so trust every path.
RUN git config --system --add safe.directory '*'
EXPOSE 8080
# node:26-slim's `node` user, by number: Kubernetes' runAsNonRoot can only verify a
# numeric USER. The code under /app stays root's, read-only to the server.
USER 1000:1000
# tini reaps what git leaves behind (a remote helper of a command stopped at its time
# limit) and passes SIGTERM on to node, whose shutdown flushes the live documents. As PID 1
# (docker, compose, Kubernetes) and also where a platform's own init is PID 1 (Fly,
# `docker run --init`): -s registers it as the subreaper of what it starts, without which
# it warns at every start and the orphans go past it to that init
ENTRYPOINT ["/usr/bin/tini", "-s", "--"]
CMD ["node", "apps/live-host/src/server.ts"]
