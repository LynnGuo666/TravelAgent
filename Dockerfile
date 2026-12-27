FROM node:24-alpine AS manifests
WORKDIR /app
RUN npm install --global --ignore-scripts --no-audit --no-fund pnpm@12.23.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/bot/package.json ./apps/bot/
COPY apps/mcp/package.json ./apps/mcp/
COPY apps/web/package.json ./apps/web/
COPY apps/worker/package.json ./apps/worker/
COPY packages/agent/package.json ./packages/agent/
COPY packages/ai/package.json ./packages/ai/
COPY packages/config/package.json ./packages/config/
COPY packages/domain/package.json ./packages/domain/
COPY packages/legacy/package.json ./packages/legacy/
COPY packages/providers/package.json ./packages/providers/
COPY packages/sdk/package.json ./packages/sdk/
COPY packages/store/package.json ./packages/store/
COPY packages/travel-ui/package.json ./packages/travel-ui/
COPY packages/webhook/package.json ./packages/webhook/

# Share downloads between stages. pnpm may need registry metadata to verify the
# lockfile, including on installs where every package tarball is already cached.
FROM manifests AS web
RUN --mount=type=cache,target=/app/.cache/pnpm-store --mount=type=cache,target=/root/.cache/pnpm \
    pnpm --filter @travel/web... install --prefer-offline --frozen-lockfile
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm --filter @travel/web build

FROM manifests AS dependencies
# The browser receives the compiled assets. Server processes only need their
# own dependencies and the root TypeScript loader.
RUN --mount=type=cache,target=/app/.cache/pnpm-store --mount=type=cache,target=/root/.cache/pnpm \
    pnpm --filter travel-agent --filter @travel/api... --filter @travel/worker... \
      --filter @travel/bot... --filter @travel/mcp... install --prod --prefer-offline --frozen-lockfile
# Declarations and source maps are for development only. Remove them before
# copying dependencies into the runtime layer.
RUN find node_modules -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.map' \) -delete

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=dependencies /app ./
COPY packages ./packages
COPY apps ./apps
COPY --from=web /app/apps/web/dist ./apps/web/dist
# Archives unpacked with a restrictive umask must still work as the node user.
RUN find /app -name node_modules -prune -o ! -type l -exec chmod a+rX {} + \
    && mkdir -p /app/.data && chown node:node /app/.data
USER node
RUN node --import tsx --input-type=module -e "await import('./packages/config/src/index.ts')" \
    && test -r apps/web/dist/index.html
EXPOSE 4180
CMD ["node","--import","tsx","apps/api/src/main.ts"]
