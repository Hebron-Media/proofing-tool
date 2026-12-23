# ---------- build ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY server/package*.json server/
COPY web/package*.json web/
RUN cd server && npm ci && cd ../web && npm ci
COPY server server
COPY web web
RUN cd web && npm run build && cd ../server && npm run build && npm prune --omit=dev

# ---------- runtime ----------
FROM node:22-bookworm-slim
# LibreOffice converts Word files; poppler renders PDF pages; fonts keep documents looking right.
RUN apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-writer-nogui poppler-utils fonts-dejavu fonts-liberation fonts-noto-core fonts-crosextra-carlito fonts-crosextra-caladea \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production PORT=8080 STORAGE_DIR=/data
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/node_modules server/node_modules
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
VOLUME ["/data"]
CMD ["node", "server/dist/index.js"]
