import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectDoc } from "@picassio/core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PER_MINUTE } from "../src/access/limits.ts";
import { usage } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { ANIME_SCENE, BLOCKY_JOKE } from "../src/style/recipe-examples.ts";
import { testServer, until } from "./helpers.ts";

/*
 * Two videos of ten seconds, made for real in the shape of a made-up reference. Never more than
 * LIMIT_USD in all. Needs keys for Anthropic, fal, and ElevenLabs:
 *
 *   LIVE_AI=1 npx vitest run apps/server/test/live-film.test.ts
 *
 * Look at `data/live/film`: the sheet of each character first, then whether the same character is in
 * every picture and clip. A test cannot tell that.
 */
const LIMIT_USD = 4;
const EACH_USD = 2;
const OUT = "data/live/film";
const { LIVE_AI, ANTHROPIC_API_KEY, FAL_KEY, ELEVENLABS_API_KEY } = process.env;
const ready = !!(LIVE_AI && ANTHROPIC_API_KEY && FAL_KEY && ELEVENLABS_API_KEY);

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;

beforeAll(async () => {
  if (!ready) return;
  mkdirSync(OUT, { recursive: true });
  PER_MINUTE.generate = 1000;
  // Money is set aside before each call, so no call can start that would go past this.
  server = await testServer({
    ...{ PLATFORM_LIMIT_USD: String(LIMIT_USD) },
    ...{ ANTHROPIC_API_KEY: ANTHROPIC_API_KEY!, ELEVENLABS_API_KEY: ELEVENLABS_API_KEY! },
    ...(FAL_KEY && { FAL_KEY }),
  });
  registerMediaJobs(server.services);
  ana = await server.signUp("ana");
  server.services.runs.start();
  await server.services.jobs.start(4);
}, 60_000);

afterAll(async () => {
  if (!server) return;
  const rows = await server.services.database.db.select().from(usage);
  const lines = rows.map((r) => `${r.purpose} ${r.provider} ${r.model} ${r.status} $${r.costUsd}`);
  const total = rows.reduce((sum, r) => sum + r.costUsd, 0);
  writeFileSync(`${OUT}/spent.txt`, `${lines.join("\n")}\nTotal $${total.toFixed(4)}\n`);
  server.services.runs.stop();
  await server.close();
});

/** Kept also when a run did not work, because its files were paid for. */
async function keepFiles(folder: string, runId: string, keys: string[]) {
  const { assets, storage } = server.services;
  for (const key of keys) {
    const { output } = (await ana("GET", `/api/runs/${runId}/tasks/${key}`)).body;
    const id = output.asset?.id ?? output.parts?.[0]?.asset?.id;
    const [asset] = id ? await assets.getMany([id], ana.userId) : [];
    if (!asset?.files.original) continue;
    const name = `${key.replaceAll(":", "-")}.${asset.mime?.split("/")[1]}`;
    await storage.getFile(asset.files.original, join(folder, name));
  }
}

describe.runIf(ready)("A video like a reference", { timeout: 1_500_000 }, () => {
  test.each([
    ["blocky", BLOCKY_JOKE, "Somebody claims to be the best cook in town, and burns water"],
    ["anime", ANIME_SCENE, "A lighthouse keeper switches off the lamp for the last time"],
  ])("%s", async (name, recipe, brief) => {
    const { body: made } = await ana("POST", "/api/projects", { name });
    const request = {
      ...{ projectId: made.id, brief, durationMs: 10_000, media: "video", justMakeIt: true },
      ...{ budgetUsd: EACH_USD, recreate: { recipe, first: "all" } },
    };
    const estimate = (await ana("POST", "/api/runs/estimate", request)).body;
    const { status, body } = await ana("POST", "/api/runs", request);
    expect(status, JSON.stringify(body)).toBe(201);
    const run = await until(async () => {
      const now = (await ana("GET", `/api/runs/${body.id}`)).body;
      return now.status !== "active" && now;
    }, 1_400_000);
    const { doc } = (await ana("GET", `/api/projects/${made.id}`)).body as { doc: ProjectDoc };

    const folder = join(OUT, name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "run.json"), JSON.stringify({ estimate, run, doc }, null, 2));
    const done = run.tasks.filter((t: { status: string }) => t.status === "succeeded");
    await keepFiles(
      folder,
      run.id,
      done.map((t: { key: string }) => t.key),
    );

    expect(run.status, run.message).toBe("succeeded");
    expect(run.message, "Parts that could not be made").toBeNull();
    expect(run.spentUsd).toBeLessThanOrEqual(estimate.highUsd);
    const shots = doc.tracks.filter((t) => t.role === "main").flatMap((t) => t.clips);
    expect(shots.some((c) => c.type === "video")).toBe(true);
    expect(shots.every((c) => c.type !== "graphic")).toBe(true);
  });
});
