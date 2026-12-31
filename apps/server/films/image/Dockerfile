# Films shots that a model wrote. `scripts/install-films` builds it, and it always runs without a network.
FROM node:24-trixie-slim
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1 PUPPETEER_SKIP_DOWNLOAD=true
RUN apt-get update && \
  apt-get install --yes --no-install-recommends ca-certificates curl xz-utils tini fonts-noto-core fonts-noto-color-emoji \
  libegl1 libegl-mesa0 libgl1-mesa-dri
COPY scripts/install-ffmpeg /install-ffmpeg
RUN /install-ffmpeg /usr/local/bin
WORKDIR /opt/films
# The editor of HyperFrames and the GSAP inside it are not for us: we may not hand GSAP to people who make films.
COPY apps/server/films/image/package.json apps/server/films/image/bun.lock ./
RUN npm install --global bun@1.4.4 && bun install --frozen-lockfile --ignore-scripts && \
  rm -rf node_modules/hyperframes/dist/vendor/npm/gsap@* node_modules/hyperframes/dist/studio && \
  node node_modules/playwright/cli.js install --with-deps --only-shell chromium && \
  ln -s "$(find /opt/browsers -type f \( -name chrome-headless-shell -o -name headless_shell \))" /usr/local/bin/headless-shell && \
  rm -rf /var/lib/apt/lists/* /root/.bun
COPY apps/server/films/image/browser-with-mesa /usr/local/bin/
COPY apps/server/films/image/film.js apps/server/films/image/run.mjs ./
COPY apps/server/films/image/world ./world
RUN bun build world/index.js --minify --format=iife --outfile=world.js
RUN find / -xdev -type f -perm /6000 -exec chmod a-s {} +
ENV HYPERFRAMES_NO_UPDATE_CHECK=1 HYPERFRAMES_NO_AUTO_INSTALL=1 HYPERFRAMES_SKIP_SKILLS=1 HYPERFRAMES_RENDER_LOCK=off \
  HYPERFRAMES_NO_ORPHAN_CLEANUP=1 HYPERFRAMES_FFMPEG_PATH=/usr/local/bin/ffmpeg HYPERFRAMES_FFPROBE_PATH=/usr/local/bin/ffprobe \
  HYPERFRAMES_BROWSER_PATH=/usr/local/bin/headless-shell PRODUCER_HEADLESS_SHELL_PATH=/usr/local/bin/headless-shell \
  HOME=/tmp/home TMPDIR=/tmp HYPERFRAMES_CACHE_DIR=/tmp/cache HYPERFRAMES_CONFIG_DIR=/tmp/config HYPERFRAMES_FONT_CACHE_DIR=/tmp/fonts
USER 10001:10001
ENTRYPOINT ["/usr/bin/tini", "-g", "--", "node", "/opt/films/run.mjs"]
