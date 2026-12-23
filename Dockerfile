# Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.

FROM node:24-alpine AS builder
WORKDIR /app

COPY package.json ./
COPY app/package.json app/package-lock.json ./app/
COPY server/package.json server/package-lock.json ./server/

RUN npm --prefix app ci && npm --prefix server ci

COPY app ./app
COPY server ./server

RUN npm --prefix app run build && npm --prefix server run build && npm --prefix server prune --omit=dev

FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production     HOST=0.0.0.0     PORT=3000     DATABASE_PATH=/app/data/biubiu.db     CONTENT_PATH=/app/data/content     MEDIA_PATH=/app/data/content/courses     DICT_AUDIO_CACHE_DIR=/app/data/dict-audio     WEB_DIST_DIR=/app/app/dist     MEDIA_SOURCE=cdn

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/app/dist ./app/dist
COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/node_modules ./server/node_modules
COPY --from=builder /app/server/dist ./server/dist
COPY LICENSE ./LICENSE

RUN mkdir -p /app/data/content/courses /app/data/dict-audio

VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3   CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server/dist/index.js"]
