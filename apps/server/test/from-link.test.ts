import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { projectMembers } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  registerMediaJobs(server.services);
  await server.services.jobs.start(3);
});
afterAll(() => server.close());

const url = "https://youtu.be/dQw4w9WgXcQ";
/** Stands in for the program that fetches videos. It runs in the folder where the video belongs. */
async function program(script: string) {
  const { config } = server.services;
  const path = join(config.DATA_DIR, `fetch-${crypto.randomUUID()}`);
  await writeFile(path, `#!/bin/sh\n${script}\n`);
  await chmod(path, 0o755);
  config.YTDLP_PATH = path;
}
const add = (body: object) => ana("POST", "/api/assets/from-link", body);
const settled = (id: string) =>
  until(async () => {
    const { body } = await ana("GET", `/api/assets/${id}`);
    return ["ready", "failed"].includes(body.status) && body;
  }, 20_000);

it("fetches a long video once and prepares it like an upload", async () => {
  const { config, ffmpeg } = server.services;
  const film = join(config.DATA_DIR, "film.mp4");
  await ffmpeg.run(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=2", film]);
  const said = join(config.DATA_DIR, "said");
  await program(`echo "$@" >> ${said}; sleep 0.3; cp ${film} video.mp4; echo "A long talk"`);
  const { id: projectId } = (await ana("POST", "/api/projects", { name: "Clips" })).body;
  const [first, second] = await Promise.all([add({ url, projectId }), add({ url, projectId })]);
  expect(first).toMatchObject({
    status: 202,
    body: {
      asset: { status: "processing", kind: "video", name: "YouTube video", projectId },
      job: { type: "asset.link", projectId },
    },
  });
  expect(second.body.asset.id).toBe(first.body.asset.id);
  const asset = await settled(first.body.asset.id);
  expect(asset).toMatchObject({ status: "ready", name: "A long talk", width: 320 });
  expect(asset.sizeBytes).toBeGreaterThan(1000);
  const calls = (await readFile(said, "utf8")).trim().split("\n");
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain("duration<=?10800");
}, 40_000);

it("says on the video why it could not be fetched, and can try again", async () => {
  await program("echo 'ERROR: Private video' >&2; exit 1");
  const { asset, job } = (await add({ url })).body;
  expect(await settled(asset.id)).toMatchObject({
    status: "failed",
    error: "This video is private. Ask its owner for the file, and upload that instead.",
  });
  const film = join(server.services.config.DATA_DIR, "film.mp4");
  await program(`cp ${film} video.mp4; echo Found`);
  expect((await ana("POST", `/api/jobs/${job.id}/retry`)).status).toBe(200);
  await until(async () => (await ana("GET", `/api/assets/${asset.id}`)).body.status === "ready");
}, 40_000);

it("refuses other links, other people's projects, and a video that does not fit", async () => {
  for (const other of ["https://example.com/a.mp4", "http://169.254.169.254/latest", "a.mp4"]) {
    expect((await add({ url: other })).status).toBe(422);
  }
  const ben = await server.signUp("ben");
  const theirs = (await ben("POST", "/api/projects", { name: "Mine" })).body.id;
  expect((await add({ url, projectId: theirs })).status).toBe(404);
  const { config } = server.services;
  const { MAX_UPLOAD_BYTES } = config;
  config.MAX_UPLOAD_BYTES = 10;
  const { asset } = (await add({ url })).body;
  expect((await settled(asset.id)).error).toContain("up to 3 hours");
  config.MAX_UPLOAD_BYTES = MAX_UPLOAD_BYTES;
});

it("lets an editor of a project add a video, and not somebody who may only look", async () => {
  await program(`cp ${join(server.services.config.DATA_DIR, "film.mp4")} video.mp4; echo Found`);
  const { id: projectId } = (await ana("POST", "/api/projects", { name: "Ours" })).body;
  for (const [role, status] of [
    ["viewer", 403],
    ["editor", 202],
  ] as const) {
    const guest = await server.signUp(role);
    const { db } = server.services.database;
    await db.insert(projectMembers).values({ projectId, userId: guest.userId, role });
    const answer = await guest("POST", "/api/assets/from-link", { url, projectId });
    expect([role, answer.status]).toEqual([role, status]);
  }
  const { body } = await ana("GET", `/api/assets?projectId=${projectId}`);
  expect(body).toHaveLength(1);
  await settled(body[0].id);
});

it("stops the download of a video that is deleted", async () => {
  const { config, jobs } = server.services;
  const pids = join(config.DATA_DIR, "pids");
  await program(`echo $$ >> ${pids}; exec sleep 60`);
  // Both of the places a person has, so that a third link waits.
  const links = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"].map((id) => `https://youtu.be/${id}`);
  const [one, two] = [(await add({ url: links[0] })).body, (await add({ url: links[1] })).body];
  const started = await until(async () => {
    const found = (await readFile(pids, "utf8").catch(() => "")).trim().split("\n");
    return found.length === 2 && found.map(Number);
  });
  const three = (await add({ url: links[2] })).body;
  // Only the file is deleted: whoever does that need not know of the job.
  for (const { asset } of [one, three, two]) {
    expect((await ana("DELETE", `/api/assets/${asset.id}`)).status).toBe(200);
  }
  for (const { job } of [one, two, three]) {
    await until(async () => (await jobs.get(job.id, ana.userId)).status === "cancelled");
  }
  for (const pid of started) expect(() => process.kill(pid, 0)).toThrow("ESRCH");
  expect((await readFile(pids, "utf8")).trim().split("\n")).toHaveLength(2);
}, 40_000);
