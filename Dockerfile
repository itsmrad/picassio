# One image for the web server and for workers. ROLE says which of the two a container is.
FROM node:24-bookworm-slim AS base
ENV ONNXRUNTIME_NODE_INSTALL=skip ORT_DISABLE_TELEMETRY=1
WORKDIR /app

FROM base AS programs
RUN apt-get update && \
  apt-get install --yes --no-install-recommends ca-certificates curl unzip xz-utils
COPY scripts/install-ffmpeg /install-ffmpeg
RUN /install-ffmpeg /ffmpeg
COPY scripts/install-ytdlp /install-ytdlp
RUN /install-ytdlp /opt/yt-dlp

FROM base AS source
RUN npm install --global bun@1.4.4
COPY . .

FROM source AS web
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile
RUN npm run build --workspace @picassio/web

FROM source AS server
RUN --mount=type=cache,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --production --filter @picassio/server
# What runs the models comes with a copy for every system. Only the one for this image stays.
RUN find node_modules/.bun/onnxruntime-node@*/node_modules/onnxruntime-node/bin/napi-v* \
  -mindepth 2 -maxdepth 2 ! -path "*/linux/$(node -p process.arch)" -exec rm -r {} +
# Browsers get these from the web build. The server draws with the whole fonts.
RUN rm -r packages/render/fonts/slices

FROM base
# Draws the scenes with 3D toys. Debian keeps it safe with updates.
RUN apt-get update && \
  apt-get install --yes --no-install-recommends chromium-headless-shell && \
  rm -r /var/lib/apt/lists/*
ENV SCENES_CHROMIUM=/usr/bin/chromium-headless-shell
ENV NODE_ENV=production DATA_DIR=/data MODELS_DIR=/data/models \
  FFMPEG_PATH=/usr/local/bin/ffmpeg FFPROBE_PATH=/usr/local/bin/ffprobe
COPY --from=programs /ffmpeg /usr/local/bin
COPY --from=programs /opt/yt-dlp /opt/yt-dlp
RUN ln -s /opt/yt-dlp/yt-dlp /usr/local/bin/yt-dlp
COPY --from=server /app /app
COPY --from=web /app/apps/web/dist /app/apps/web/dist
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
WORKDIR /app/apps/server
# Embedded Postgres is WebAssembly, and Node 24 can crash while it clears old code of that kind.
# shortcut: nothing is cleared, remove the option here, in `npm start`, and in test/process.ts when a
# Node 24 has the fix (nodejs/node#66366) or we use 26.
CMD ["node", "--no-wasm-code-gc", "--import", "tsx", "src/main.ts"]
