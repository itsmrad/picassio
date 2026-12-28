/**
 * The real app and server for browser tests, on a throwaway database. Only the language model, the
 * service that listens, and the program that fetches links are scripts: they answer in their own
 * formats, so everything around them is the real thing.
 * Playwright starts it. By hand: `PORT=23456 npx tsx e2e/scripted-server.ts` in apps/web, after a build.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { AssetRef, Op, type TranscriptWord } from "@picassio/core";
import { createApp } from "@picassio/server/app";
import { Assets } from "../../server/src/assets/service.ts";
import { loadConfig } from "../../server/src/env.ts";
import { PermanentError } from "../../server/src/jobs/queue.ts";
import { registerMediaJobs } from "../../server/src/media/index.ts";
import { createServices } from "../../server/src/services.ts";
import { shownJob } from "../../server/src/shown.ts";
import { registerSmartJobs } from "../../server/src/smart/index.ts";
import { endListening, startListening } from "../../server/test/listening.ts";
import { scriptModel } from "./script-model.ts";
import { UNREADABLE } from "./script-studio.ts";

const port = Number(process.env.PORT);
/** `LIVE_AI=1` asks the real model, which costs money. */
const liveKey = process.env.LIVE_AI ? process.env.ANTHROPIC_API_KEY : undefined;
const dataDir = mkdtempSync(join(tmpdir(), "picassio-e2e-"));
process.on("exit", () => rmSync(dataDir, { recursive: true, force: true }));
const fetchLinks = join(dataDir, "fetch-links");
const film = "-f lavfi -i testsrc2=s=320x180:r=10:d=62 -f lavfi -i sine=220:d=62 -pix_fmt yuv420p";
writeFileSync(
  fetchLinks,
  `#!/bin/sh
case "$*" in
  *retry123456*) if mkdir "${dataDir}/first-try" 2>/dev/null; then echo private >&2; exit 1; fi ;;
esac
"${process.env.FFMPEG_PATH || "ffmpeg"}" -loglevel error ${film} -shortest video.mp4 && echo "Talk from a link"\n`,
  { mode: 0o755 },
);
const services = await createServices(
  loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "warn",
    DATA_DIR: dataDir,
    APP_URL: `http://localhost:${port}`,
    ANTHROPIC_API_KEY: liveKey ?? "scripted",
    PLATFORM_LIMIT_USD: "100",
    YTDLP_PATH: fetchLinks,
    ...(process.env.FFMPEG_PATH && { FFMPEG_PATH: process.env.FFMPEG_PATH }),
    ...(process.env.FFPROBE_PATH && { FFPROBE_PATH: process.env.FFPROBE_PATH }),
  }),
);
services.styleUse.registerJobs();
if (!liveKey) {
  await import("./stand-in-provider.ts");
  scriptModel();
}
registerMediaJobs(services);
services.styles.registerJobs();
registerSmartJobs(services);
const { projects } = services;
const create = projects.create.bind(projects);
let refused = false;
/** The first project of this name cannot be made. */
projects.create = (ownerId, name, ...rest) => {
  if (name !== UNREADABLE || refused) return create(ownerId, name, ...rest);
  refused = true;
  throw new PermanentError("This part of the video could not be read.");
};
await services.jobs.start(4);
services.runs.start();

const app = createApp(services);
/** Two talking clips, as if they were uploaded and transcribed. */
app.post("/test/project", async (c) => {
  const session = await services.auth.api.getSession({ headers: c.req.raw.headers });
  const ownerId = session!.user.id;
  const project = await services.projects.create(ownerId, "Kitchen tour");
  const ops: unknown[] = [];
  for (const [i, name] of ["Intro.mp4", "Counter tops.mp4"].entries()) {
    const words = "So this is the kitchen and um we changed all of the counter tops".split(" ");
    const asset = await services.assets.create({
      ownerId,
      projectId: project.id,
      kind: "video",
      name,
      status: "ready",
      source: "upload",
      mime: "video/mp4",
      durationMs: 12_000,
      hasAudio: true,
      width: 1920,
      height: 1080,
      transcript: {
        language: "en",
        words: words.map((text, w) => ({ text, startMs: 500 + w * 700, endMs: 900 + w * 700 })),
      },
    });
    ops.push(
      { type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) },
      {
        type: "clip.add",
        trackId: "trk_main",
        clip: {
          type: "video",
          id: `clip_talk0${i}`,
          assetId: asset.id,
          startMs: i * 12_000,
          durationMs: 12_000,
        },
      },
    );
  }
  await services.projects.commit({
    projectId: project.id,
    ownerId,
    author: "user",
    label: "Add footage",
    ops: ops.map((op) => Op.parse(op)),
  });
  return c.json({ id: project.id });
});
/** A long video without a project, or of another one. */
app.post("/test/video", async (c) => {
  const session = await services.auth.api.getSession({ headers: c.req.raw.headers });
  const ownerId = session!.user.id;
  const { elsewhere, transcript } = await c.req.json<{
    elsewhere?: boolean;
    transcript?: { language: string; words: TranscriptWord[] };
  }>();
  const project = elsewhere ? await services.projects.create(ownerId, "Elsewhere") : null;
  const { id } = await services.assets.create({
    ...{ ownerId, projectId: project?.id, kind: "video", name: "Talk.mp4", mime: "video/mp4" },
    ...{ status: "ready", source: "upload", durationMs: 62_000, hasAudio: true, transcript },
  });
  return c.json({ id });
});
app.post("/test/listen/:id", async (c) =>
  c.json(shownJob(await startListening(services, c.req.param("id"))), 202),
);
app.post("/test/transcript/:id", async (c) => {
  await endListening(services, c.req.param("id"), await c.req.json());
  return c.json({});
});
const dist = fileURLToPath(new URL("../dist", import.meta.url));
app.use("/*", serveStatic({ root: dist }));
app.get("/*", serveStatic({ root: dist, path: "index.html" }));
const server = serve({ fetch: app.fetch, port }, () => console.log(`listening on ${port}`));

process.on("SIGTERM", async () => {
  server.close();
  services.runs.stop();
  await services.jobs.stop();
  await services.database.close();
  process.exit(0);
});
