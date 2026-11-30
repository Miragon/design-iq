# MCP server (Streamable HTTP) image. Runtime = packages/mcp/http.ts serving
# POST /mcp over the bundled example content (process-documentation). Build
# context = the monorepo root (pnpm workspace).
#
# Build (from the repo root):  docker build -t designiq-mcp .
# No image is published. Serves any content repo: set DESIGNIQ_CONTENT_ROOT and mount your
# checkout read-only (docs/on-prem/README.md, "Read-only MCP server"):
#   docker run -p 127.0.0.1:8302:8080 -e MCP_TOKEN=<token> -e DESIGNIQ_CONTENT_ROOT=/content \
#     -v /srv/designiq-content:/content:ro designiq-mcp
# It listens on every interface of the container, so it starts only with MCP_TOKEN
# (clients send it as a bearer token), or MCP_PUBLIC=1 for the bundled example or other
# content meant to be public (packages/mcp/http-access.ts).
#
# Two stages besides the runtime, as in apps/live-host/Dockerfile: `base` (pnpm) and
# `runtime-deps` (the production dependencies of the server and its workspace packages
# alone). The server runs from its .ts sources, so nothing is built, and no dev tool,
# test or package manager reaches the image (apps/live-host/test/dockerfile.test.ts).

# Both base stages by digest: a tag can be moved under us. Dependabot (docker) raises
# the digest with the tag, in both FROM lines at once.
FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS base
# pnpm at exactly the version of the root package.json's "packageManager": Node 26
# no longer bundles Corepack, and an unpinned install would run whatever version
# was published last (apps/live-host/test/dockerfile.test.ts holds the two together)
RUN npm install --global pnpm@11.1.3
WORKDIR /app
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json .npmrc ./
# the patches pnpm-workspace.yaml applies at install (patchedDependencies)
COPY patches ./patches/

# What the server imports at runtime, installed on its own: the manifests of the MCP
# server and of every workspace package it runs (scripts/check-docker-workspace-coverage.mjs
# names a missing one), and only their production dependencies. The server's npm package
# bundles its workspace packages and so names them under devDependencies, which --prod
# does not link: those links are made by hand. No lifecycle script runs (the root's
# prepare would start husky, a dev tool), and everything that only the install read goes
# afterwards, the lockfile first: it names every package of the monorepo. --frozen-lockfile
# installs the EXACT versions CI validated.
FROM base AS runtime-deps
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/github-app/package.json ./packages/github-app/
COPY packages/http-kit/package.json ./packages/http-kit/
COPY packages/mcp/package.json ./packages/mcp/
COPY packages/mcp-kit/package.json ./packages/mcp-kit/
COPY packages/notations/package.json ./packages/notations/
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@miragon/design-iq-mcp..." \
  && mkdir -p packages/mcp/node_modules/@designiq \
  && ln -s ../../../contracts packages/mcp/node_modules/@designiq/contracts \
  && ln -s ../../../github-app packages/mcp/node_modules/@designiq/github-app \
  && ln -s ../../../http-kit packages/mcp/node_modules/@designiq/http-kit \
  && ln -s ../../../mcp-kit packages/mcp/node_modules/@designiq/mcp-kit \
  && ln -s ../../../notations packages/mcp/node_modules/@designiq/notations \
  && rm -r pnpm-workspace.yaml pnpm-lock.yaml .npmrc patches

FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
# every interface: Docker publishes the port from outside the container's loopback
ENV NODE_ENV=production PORT=8080 MCP_HOST=0.0.0.0
WORKDIR /app
# the Debian fixes published since the base image was built, and no npm: the base image
# ships it, nothing here runs it, and a scanner reports the modules it bundles
RUN apt-get update \
  && apt-get upgrade -y --no-install-recommends \
  && rm -rf /var/lib/apt/lists/* \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
# node_modules of the root and of every package below, then their sources from the
# build context (.dockerignore keeps out node_modules and test/, so the links stay the
# ones of runtime-deps), and the content the tools read (process-documentation:
# designiq.yml + processes/*.bpmn, the default example)
COPY --from=runtime-deps /app ./
COPY packages/contracts ./packages/contracts
COPY packages/github-app ./packages/github-app
COPY packages/http-kit ./packages/http-kit
COPY packages/mcp ./packages/mcp
COPY packages/mcp-kit ./packages/mcp-kit
COPY packages/notations ./packages/notations
COPY process-documentation ./process-documentation
EXPOSE 8080
USER node
CMD ["node", "packages/mcp/http.ts"]
