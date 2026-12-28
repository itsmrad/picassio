/**
 * The real app and server for browser tests, on a throwaway database. Only the language model is
 * a script: it answers in the provider's own format, so everything around it is the real thing.
 * Playwright starts it. By hand: `PORT=23456 npx tsx e2e/scripted-server.ts` in apps/web, after a build.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { AssetRef, Op, type TranscriptWord } from "@picassio/core";
import { createApp } from "@picassio/server/app";
import { Assets } from "../../server/src/assets/service.ts";
import { loadConfig } from "../../server/src/env.ts";
import { registerMediaJobs } from "../../server/src/media/index.ts";
import { createServices } from "../../server/src/services.ts";
import { shownJob } from "../../server/src/shown.ts";
import { registerSmartJobs } from "../../server/src/smart/index.ts";
import { endListening, startListening } from "../../server/test/listening.ts";
import { scriptModel } from "./script-model.ts";
import { standInClips } from "./stand-in-clips.ts";

const port = Number(process.env.PORT);
/** `LIVE_AI=1` asks the real model, which costs money. */
const liveKey = process.env.LIVE_AI ? process.env.ANTHROPIC_API_KEY : undefined;
const dataDir = mkdtempSync(join(tmpdir(), "picassio-e2e-"));
process.on("exit", () => rmSync(dataDir, { recursive: true, force: true }));
const services = await createServices(
  loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "warn",
    DATA_DIR: dataDir,
    APP_URL: `http://localhost:${port}`,
    ANTHROPIC_API_KEY: liveKey ?? "scripted",
    PLATFORM_LIMIT_USD: "100",
    ...(process.env.FFMPEG_PATH && { FFMPEG_PATH: process.env.FFMPEG_PATH }),
    ...(process.env.FFPROBE_PATH && { FFPROBE_PATH: process.env.FFPROBE_PATH }),
  }),
);
services.styleUse.registerJobs();
if (!liveKey) scriptModel();
registerMediaJobs(services);
services.styles.registerJobs();
registerSmartJobs(services);
const clips = standInClips(services);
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
const fetch = (request: Request, env: object) => clips(request) ?? app.fetch(request, env);
const server = serve({ fetch, port }, () => console.log(`listening on ${port}`));

process.on("SIGTERM", async () => {
  server.close();
  services.runs.stop();
  await services.jobs.stop();
  await services.database.close();
  process.exit(0);
});
