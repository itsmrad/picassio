/**
 * Answers for the routes that make clips until the server has them. The jobs and the projects are
 * real; which parts are picked is written here.
 */
import { newId } from "@picassio/core";
import { Hono } from "hono";
import { type JobContext, PermanentError } from "../../server/src/jobs/queue.ts";
import type { Services } from "../../server/src/services.ts";
import { shownAsset, shownJob } from "../../server/src/shown.ts";
import { startHighlightProjects } from "../../server/src/smart/index.ts";

interface Request {
  assetId: string;
  aspect: "9:16";
  about?: string;
}
const TYPE = "clips.make";
const PICKS = [
  {
    ...{ startMs: 10_000, endMs: 30_000, title: "The one rule nobody tells you", score: 91 },
    reason: "It opens on a surprising claim and explains it in one breath.",
    scores: { hook: 96, flow: 90, value: 88, share: 84 },
  },
  {
    ...{ startMs: 40_000, endMs: 58_000, title: "Two pans are enough", score: 84 },
    reason: "A clear answer to a question many people have.",
    scores: { hook: 80, flow: 92, value: 90, share: 72 },
  },
  {
    ...{ startMs: 31_000, endMs: 39_500, title: "What it cost in the end", score: 73 },
    reason: "A number people do not expect.",
  },
];
const sentence = "Nobody tells you this but two good pans are enough for a kitchen.".split(" ");
const words = Array.from({ length: 60 }, (_, i) => ({
  text: sentence[i % sentence.length]!,
  startMs: i * 1000 + 100,
  endMs: i * 1000 + 800,
}));
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export function standInClips(services: Services) {
  const { assets, jobs } = services;
  jobs.handle(TYPE, async ({ job, progress, signal }: JobContext) => {
    const { assetId, aspect, about = "" } = job.payload as unknown as Request;
    const { ownerId } = job;
    progress(0.1, "Writing down what is said");
    await pause(1500);
    signal.throwIfAborted();
    await assets.update(assetId, { transcript: { language: "en", words } });
    progress(0.4, "Finding the best parts");
    await pause(1500);
    signal.throwIfAborted();
    if (about.includes("nothing")) throw new PermanentError("We found no part about this.");
    const clips = [];
    for (const [i, pick] of PICKS.entries()) {
      progress(0.5 + i / 6, `Making clip ${i + 1} of ${PICKS.length}`);
      if (i === 2 && about.includes("trouble")) {
        clips.push({ ...pick, problem: "This part of the video could not be read." });
        continue;
      }
      const { startMs, endMs, title } = pick;
      const request = { assetId, aspect, clips: [{ startMs, endMs, title }] };
      let [made] = await startHighlightProjects(services, ownerId, request);
      while (made!.status === "queued" || made!.status === "running") {
        await pause(200);
        signal.throwIfAborted();
        made = await jobs.get(made!.id, ownerId);
      }
      clips.push({ ...pick, ...made!.result, ...(made!.error && { problem: made!.error }) });
    }
    return { aspect, clips };
  });

  const routes = new Hono<{ Variables: { ownerId: string } }>();
  routes.use(async (c, next) => {
    const session = await services.auth.api.getSession({ headers: c.req.raw.headers });
    c.set("ownerId", session!.user.id);
    await next();
  });
  routes.post("/api/smart/clips/estimate", async (c) => {
    const { assetId } = await c.req.json<Request>();
    const { transcript } = await assets.get(assetId, c.get("ownerId"));
    return c.json({ usd: transcript ? 0.04 : 0.31, seconds: 240 });
  });
  routes.post("/api/smart/clips", async (c) => {
    const payload = await c.req.json<Record<string, unknown>>();
    const job = await jobs.enqueue({ type: TYPE, ownerId: c.get("ownerId"), payload });
    return c.json(shownJob(job), 202);
  });
  routes.get("/api/smart/clips", async (c) => {
    const mine = [];
    for (const { id } of await assets.list(c.get("ownerId"), {})) {
      mine.push(...(await jobs.ofAsset(c.get("ownerId"), id, { type: TYPE })));
    }
    return c.json(mine.map(shownJob));
  });
  routes.post("/api/assets/from-link", async (c) => {
    const { url } = await c.req.json<{ url: string }>();
    if (!url.includes("youtube.com/")) {
      const message = "We can't read this link. Paste one from YouTube or Instagram.";
      return c.json({ error: { code: "invalid", message } }, 400);
    }
    const asset = await assets.create({
      ...{ ownerId: c.get("ownerId"), kind: "video", name: "Talk from a link.mp4" },
      ...{ status: "ready", source: "upload", mime: "video/mp4", durationMs: 62_000 },
      hasAudio: true,
    });
    return c.json({ asset: shownAsset(asset), job: { id: newId("tsk") } }, 202);
  });
  const known = new Set(routes.routes.map((r) => `${r.method} ${r.path}`));
  /** Null for everything the real server answers. */
  return (request: globalThis.Request) =>
    known.has(`${request.method} ${new URL(request.url).pathname}`) ? routes.fetch(request) : null;
}
