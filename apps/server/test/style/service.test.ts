import { existsSync } from "node:fs";
import { chmod, copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { testServer, until } from "../helpers.ts";
import { FAST, INK, makeReference } from "./references.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<Server["signUp"]>>;
let server: Server;
let ann: Person;
let dir: string;
const files: Record<string, string> = {};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "picassio-styles-"));
  const short = (plan: typeof FAST, n: number) => ({ ...plan, shots: plan.shots.slice(0, n) });
  [files.fast, files.ink] = await Promise.all([
    makeReference(dir, "fast", short(FAST, 7)),
    makeReference(dir, "ink", short(INK, 3)),
  ]);
  // Stands in for the real download program, which these sites block from many servers.
  const program = join(dir, "fetch");
  await writeFile(program, `#!/bin/sh\necho 'A linked video'\ncp '${files.fast}' video.mp4\n`);
  await chmod(program, 0o755);
  server = await testServer();
  server.services.config.YTDLP_PATH = program;
  server.services.styles.registerJobs();
  await server.services.jobs.start(2);
  ann = await server.signUp("ann");
}, 120_000);
afterAll(async () => {
  await server?.close();
  await rm(dir, { recursive: true, force: true });
});

async function upload(person: Person, path: string, reference = true) {
  const data = await readFile(path);
  const { body } = await person("POST", "/api/assets", {
    ...{ name: "clip.mp4", mime: "video/mp4", sizeBytes: data.length, reference },
  });
  await person("PUT", `/api/assets/${body.asset.id}/upload?offset=0`, new Uint8Array(data));
  return (await person("POST", `/api/assets/${body.asset.id}/upload/finish`)).body;
}
const finished = (person: Person, id: string, n: number) =>
  until(async () => {
    const { body } = await person("GET", `/api/styles/${id}`);
    const done = body.examples.filter((e: { status: string }) =>
      ["ready", "failed"].includes(e.status),
    );
    return done.length === n && body;
  }, 60_000);

test("learns a style from uploads and a link, and deletes the videos", async () => {
  const { body: style } = await ann("POST", "/api/styles", { name: "Quick talk" });
  const asset = await upload(ann, files.fast!);
  expect((await ann("GET", "/api/assets")).body).toEqual([]);
  const added = await ann("POST", `/api/styles/${style.id}/examples`, { assetId: asset.id });
  expect(added.status).toBe(202);
  await ann("POST", `/api/styles/${style.id}/examples`, { url: "https://youtu.be/dQw4w9WgXcQ" });
  const done = await finished(ann, style.id, 2);

  expect(done.examples.map((e: { status: string }) => e.status)).toEqual(["ready", "ready"]);
  expect(done.examples[1].name).toBe("A linked video");
  expect(done.values["pace.shotMs"]).toBeCloseTo(1000, -2);
  expect(done.values["captions.on"]).toBe(true);
  expect(done.measured["pace.shotMs"].evidence[0].exampleId).toBe(done.examples[0].id);
  expect((await ann("GET", `/api/assets/${asset.id}`)).status).toBe(404);
  expect(existsSync(server.services.assets.uploadPath(asset.id))).toBe(false);

  const one = await ann("GET", `/api/styles/${style.id}/examples/${done.examples[0].id}`);
  expect(one.body.analysis.thumbnails[0].jpeg).toMatch(/^\/9j\//);

  // The user's own value wins, and stays when another video is added.
  const set = { chosen: { "pace.shotMs": 1500 } };
  expect((await ann("PATCH", `/api/styles/${style.id}`, set)).body.values["pace.shotMs"]).toBe(
    1500,
  );
  const more = await upload(ann, files.ink!);
  await ann("POST", `/api/styles/${style.id}/examples`, { assetId: more.id, keep: true });
  const three = await finished(ann, style.id, 3);
  expect(three.values["pace.shotMs"]).toBe(1500);
  expect(three.examples[2].assetId).toBe(more.id);
  expect((await ann("GET", `/api/assets/${more.id}/files/original`)).status).toBe(200);
  const back = await ann("PATCH", `/api/styles/${style.id}`, { release: ["pace.shotMs"] });
  expect(back.body.values["pace.shotMs"]).toBeCloseTo(1000, -2);

  // Deleting the style deletes the kept video.
  await ann("DELETE", `/api/styles/${style.id}`);
  expect((await ann("GET", `/api/assets/${more.id}`)).status).toBe(404);
}, 120_000);

test("a broken file fails with words that help", async () => {
  const { body: style } = await ann("POST", "/api/styles", { name: "Broken" });
  const bad = join(dir, "bad.mp4");
  await copyFile(files.ink!, bad);
  await writeFile(bad, (await readFile(bad)).subarray(0, 4000));
  const asset = await upload(ann, bad);
  await ann("POST", `/api/styles/${style.id}/examples`, { assetId: asset.id });
  const { examples } = await finished(ann, style.id, 1);
  expect(examples[0]).toMatchObject({ status: "failed" });
  expect(examples[0].error).toMatch(/video/i);
}, 60_000);

test("a video from the library is measured but never deleted", async () => {
  const { body: style } = await ann("POST", "/api/styles", { name: "Mine" });
  const own = await server.services.assets.create({
    ...{ ownerId: ann.userId, kind: "video", name: "mine.mp4", mime: "video/mp4" },
    ...{ status: "ready", source: "upload", files: { original: "assets/mine/original" } },
  });
  await server.services.storage.putFile("assets/mine/original", files.ink!, "video/mp4");
  await ann("POST", `/api/styles/${style.id}/examples`, { assetId: own.id });
  await finished(ann, style.id, 1);
  expect((await ann("GET", `/api/assets/${own.id}/files/original`)).status).toBe(200);
}, 60_000);

test("refuses wrong values and other people", async () => {
  const { body: style } = await ann("POST", "/api/styles", { name: "Private" });
  const wrong = await ann("PATCH", `/api/styles/${style.id}`, { chosen: { "captions.y": 7 } });
  expect(wrong.status).toBe(422);
  expect(wrong.body.error.message).toContain("Caption height on screen");
  const unknown = await ann("PATCH", `/api/styles/${style.id}`, { chosen: { nonsense: 1 } });
  expect(unknown.status).toBe(422);

  const bob = await server.signUp("bob");
  const asset = await upload(ann, files.ink!);
  const mine = (await bob("POST", "/api/styles", { name: "Bob" })).body.id;
  for (const [method, path, body] of [
    ["GET", `/api/styles/${style.id}`],
    ["PATCH", `/api/styles/${style.id}`, { name: "x" }],
    ["DELETE", `/api/styles/${style.id}`],
    ["POST", `/api/styles/${style.id}/examples`, { url: "https://youtu.be/dQw4w9WgXcQ" }],
    ["POST", `/api/styles/${mine}/examples`, { assetId: asset.id }],
  ] as const) {
    expect((await bob(method, path, body)).status, `${method} ${path}`).toBe(404);
  }
  expect((await bob("GET", "/api/styles")).body).toHaveLength(1);
});
