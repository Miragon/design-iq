# MCP server (Streamable HTTP) image. Runtime = packages/mcp/http.ts serving
# POST /mcp over the bundled example content (process-documentation). Build
# context = the monorepo root (pnpm workspace).
#
# Build (from the repo root):  docker build -t designiq-mcp .
# Serves any content repo: set DESIGNIQ_CONTENT_ROOT / mount your checkout (docs/on-prem).
# It listens on every interface of the container, so it starts only with MCP_TOKEN
# (clients send it as a bearer token), or MCP_PUBLIC=1 for the bundled example or other
# content meant to be public (packages/mcp/http-access.ts):
#   docker run -p 127.0.0.1:8302:8080 -e MCP_TOKEN=<token> designiq-mcp

# Both stages by digest: a tag can be moved under us. Dependabot (docker) raises
# the digest with the tag, in both FROM lines at once.
FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build
# pnpm at exactly the version of the root package.json's "packageManager": Node 26
# no longer bundles Corepack, and an unpinned install would run whatever version
# was published last (apps/live-host/test/dockerfile.test.ts holds the two together)
RUN npm install --global pnpm@11.1.3
WORKDIR /app
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json .npmrc ./
# the patches pnpm-workspace.yaml applies at install (patchedDependencies)
COPY patches ./patches/
COPY apps/live-host/package.json ./apps/live-host/
COPY apps/web/package.json ./apps/web/
COPY apps/vscode/package.json ./apps/vscode/
COPY packages/notations/package.json ./packages/notations/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/mcp-kit/package.json ./packages/mcp-kit/
COPY packages/cell-protocol/package.json ./packages/cell-protocol/
COPY packages/github-app/package.json ./packages/github-app/
COPY packages/http-kit/package.json ./packages/http-kit/
COPY packages/validator/package.json ./packages/validator/
COPY packages/mcp/package.json ./packages/mcp/
# --frozen-lockfile: the image must install the EXACT versions CI validated, not
# resolve caret ranges fresh (reproducible + closes in-range dependency substitution)
RUN pnpm install --frozen-lockfile
COPY . .

# the runtime runs node alone: no package manager in this stage
FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
# every interface: Docker publishes the port from outside the container's loopback
ENV NODE_ENV=production PORT=8080 MCP_HOST=0.0.0.0
WORKDIR /app
# Runtime needs: the MCP server + its deps and the content the tools read
# (process-documentation: designiq.yml + processes/*.bpmn — the default example).
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/pnpm-workspace.yaml /app/.npmrc /app/package.json ./
COPY --from=build /app/packages/notations ./packages/notations
# tools.ts imports @designiq/contracts/todo-anchor (list_todos) — the workspace
# symlink in node_modules dangles without the real package source
COPY --from=build /app/packages/contracts ./packages/contracts
# http.ts imports @designiq/http-kit and @designiq/mcp-kit — the workspace symlinks
# in node_modules dangle without the real package sources
COPY --from=build /app/packages/github-app ./packages/github-app
COPY --from=build /app/packages/http-kit ./packages/http-kit
COPY --from=build /app/packages/mcp-kit ./packages/mcp-kit
COPY --from=build /app/packages/mcp ./packages/mcp
COPY --from=build /app/process-documentation ./process-documentation
EXPOSE 8080
USER node
CMD ["node", "packages/mcp/http.ts"]
