FROM node:20-bookworm-slim AS builder
WORKDIR /app
ENV npm_config_nodedir=/usr/local
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
# The build context is an allowlist in .dockerignore.
COPY . .
RUN test -f apps/server/src/mcp/server.ts && test -f apps/web/src/main.tsx \
    && npm ci --no-fund --no-audit \
    && npm run typecheck -w shared && npm run build \
    && rm apps/web/package.json && npm prune --omit=dev --no-audit --no-fund \
    && node -e "require('better-sqlite3')(':memory:').close()" \
    && mkdir -p /out/apps/server /out/apps/web /out/shared /out/skill/persona-profiler \
    && mv node_modules /out/ \
    && cp -r apps/server/package.json apps/server/dist /out/apps/server/ \
    && cp -r apps/web/dist /out/apps/web/ \
    && cp -r shared/package.json shared/prompts shared/schemas /out/shared/ \
    && cp -r skill/persona-profiler/references /out/skill/persona-profiler/ \
    && install -m 755 deploy/entrypoint.sh /out/entrypoint.sh

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 DB_PATH=/app/data/personadelta.db
COPY --from=builder /out/ ./
# Private host umasks can leave runtime manifests and bundled rules root-only.
RUN chmod -R a+rX apps shared skill
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["node","apps/server/dist/index.js"]
