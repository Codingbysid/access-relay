# Cloud Run image for AccessRelay Fastify API.
# Build context: repository root.
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable

# Workspace manifests first (pnpm --frozen-lockfile needs every workspace package.json).
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/coordinator/package.json apps/coordinator/
COPY apps/venue-site/package.json apps/venue-site/
COPY packages/contracts/package.json packages/contracts/
COPY packages/access-engine/package.json packages/access-engine/
COPY packages/agent-adapter/package.json packages/agent-adapter/
COPY packages/access-facts-kit/package.json packages/access-facts-kit/
RUN pnpm install --frozen-lockfile

# Sources required to compile the API + contracts.
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY apps/api apps/api
COPY db db
RUN pnpm --filter @accessrelay/contracts build \
  && pnpm --filter @accessrelay/api build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/coordinator/package.json apps/coordinator/
COPY apps/venue-site/package.json apps/venue-site/
COPY packages/contracts/package.json packages/contracts/
COPY packages/access-engine/package.json packages/access-engine/
COPY packages/agent-adapter/package.json packages/agent-adapter/
COPY packages/access-facts-kit/package.json packages/access-facts-kit/
RUN pnpm install --frozen-lockfile --prod --filter @accessrelay/api...

COPY --from=build /app/packages/contracts/dist packages/contracts/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/db db
# contracts package needs "exports"/"main" to resolve dist in production conditions
COPY --from=build /app/packages/contracts/package.json packages/contracts/package.json

RUN chown -R node:node /app
USER node
EXPOSE 8080
ENV HOST=0.0.0.0
ENV PORT=8080
WORKDIR /app/apps/api
CMD ["node", "--conditions=production", "dist/index.js"]
