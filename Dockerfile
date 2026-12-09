# Cloud Run image for AccessRelay Fastify API (venue data + funded inference gateway).
# Build from repo root (default Cloud Build / Cloud Run continuous deploy path).
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
COPY packages/access-engine/package.json packages/access-engine/
COPY packages/agent-adapter/package.json packages/agent-adapter/
RUN pnpm install --frozen-lockfile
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
COPY packages/contracts/package.json packages/contracts/
RUN pnpm install --frozen-lockfile --prod --filter @accessrelay/api...
COPY --from=build /app/packages/contracts/dist packages/contracts/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/db db
RUN chown -R node:node /app
USER node
EXPOSE 8080
ENV HOST=0.0.0.0
ENV PORT=8080
WORKDIR /app/apps/api
CMD ["node", "--conditions=production", "dist/index.js"]
