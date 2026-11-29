# syntax=docker/dockerfile:1
# designIQ Live Host — the collaborative modeling server (Hocuspocus sync + REST API +
# web app + /mcp on ONE port). Multi-repo: connected repos are cloned on demand, so the
# runtime needs git. Build context = the monorepo root (pnpm workspace).
#
# Published as ghcr.io/miragon/designiq-live-host by .github/workflows/release.yml —
# the same image serves on-prem installs and Miragon's hosted cells (ADR 0004).

# Both stages by digest: a tag can be moved under us. Dependabot (docker) raises
# the digest with the tag, in both FROM lines at once.
FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build
# pnpm at exactly the version of the root package.json's "packageManager": Node 26
# no longer bundles Corepack, and an unpinned install would run whatever version
# was published last (test/dockerfile.test.ts holds the two together)
RUN npm install --global pnpm@11.1.3
WORKDIR /app
# workspace manifests first (better layer caching for installs)
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json .npmrc ./
# the patches pnpm-workspace.yaml applies at install (patchedDependencies)
COPY patches ./patches/
COPY apps/live-host/package.json ./apps/live-host/
COPY apps/web/package.json ./apps/web/
COPY apps/vscode/package.json ./apps/vscode/
COPY packages/notations/package.json ./packages/notations/
COPY packages/decisions/package.json ./packages/decisions/
COPY packages/ui-kit/package.json ./packages/ui-kit/
COPY packages/api-client/package.json ./packages/api-client/
COPY packages/cell-protocol/package.json ./packages/cell-protocol/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/github-app/package.json ./packages/github-app/
COPY packages/live-client/package.json ./packages/live-client/
COPY packages/http-kit/package.json ./packages/http-kit/
COPY packages/mcp-kit/package.json ./packages/mcp-kit/
COPY packages/validator/package.json ./packages/validator/
COPY packages/mcp/package.json ./packages/mcp/
# --frozen-lockfile: install the EXACT versions CI validated (reproducible + closes
# in-range dependency substitution into the OAuth/token-minting image)
RUN pnpm install --frozen-lockfile
# source + build the web app the live host serves
COPY . .
RUN pnpm --filter @designiq/web build

FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
LABEL org.opencontainers.image.title="designIQ Live Host" \
  org.opencontainers.image.description="Collaborative modeling and architecture with AI — live, Git-native, with every model a file in your repo." \
  org.opencontainers.image.source="https://github.com/Miragon/design-iq" \
  org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production PORT=8080 LIVE_DATA_DIR=/data
WORKDIR /app
# git: clone/fetch/worktree of connected repos at runtime; ca-certs for HTTPS
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
# the built workspace the server needs (pnpm symlinks stay valid — root store +
# the two packages that reference it). Intentionally NOT process-documentation:
# the deployed platform clones real content repos, it doesn't serve bundled demo
# content.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/pnpm-workspace.yaml /app/.npmrc /app/package.json ./
COPY --from=build /app/apps/live-host ./apps/live-host
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/packages/notations ./packages/notations
COPY --from=build /app/packages/decisions ./packages/decisions
COPY --from=build /app/packages/cell-protocol ./packages/cell-protocol
COPY --from=build /app/packages/contracts ./packages/contracts
COPY --from=build /app/packages/github-app ./packages/github-app
COPY --from=build /app/packages/live-client ./packages/live-client
COPY --from=build /app/packages/http-kit ./packages/http-kit
COPY --from=build /app/packages/mcp-kit ./packages/mcp-kit
COPY --from=build /app/packages/validator ./packages/validator
# /data belongs to the user below: a fresh named volume takes this owner from the
# image, while a bind mount and a volume an older image wrote as root need it handed
# over once (docs/on-prem/README.md; the server names the command at boot)
RUN mkdir -p /data && chown 1000:1000 /data
# git refuses a repository whose owner is not the user running it ("dubious
# ownership"). The checkouts here are the Live Host's own clones and an operator's
# bind mount, which Docker Desktop shows as root's and a Kubernetes fsGroup leaves
# root's: only the server runs git in this container, so trust every path.
RUN git config --system --add safe.directory '*'
EXPOSE 8080
# node:26-slim's `node` user, by number: Kubernetes' runAsNonRoot can only verify a
# numeric USER. The code under /app stays root's, read-only to the server.
USER 1000:1000
# tini as PID 1 reaps what git leaves behind (a remote helper of a command stopped at its
# time limit) and passes SIGTERM on to node, whose shutdown flushes the live documents
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/live-host/src/server.ts"]
