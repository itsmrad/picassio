import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { EditSession, type SessionOptions } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { projectMembers } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer } from "./helpers.ts";

/** Videos from links in the chat: with real FFmpeg, and a script for the program that fetches them. */
let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
let film: string;
let calls: string;
beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
  const { config, ffmpeg, jobs } = server.services;
  registerMediaJobs(server.services);
  await jobs.start(3);
  film = join(config.DATA_DIR, "film.mp4");
  calls = join(config.DATA_DIR, "calls");
  await ffmpeg.run(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=3", film]);
}, 30_000);
afterAll(() => server.close());

async function program(script: string) {
  const { config } = server.services;
  const path = join(config.DATA_DIR, `fetch-${crypto.randomUUID()}`);
  await writeFile(path, `#!/bin/sh\necho called >> ${calls}\n${script}\n`);
  await chmod(path, 0o755);
  config.YTDLP_PATH = path;
}
async function chat(projectId: string, options: Partial<SessionOptions> = {}) {
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID() },
    ...options,
  });
  const use = async (name: string, input: object) => {
    const found = agentTools(server.services).find((t) => t.name === name)!;
    return (await found.run(session, found.input.parse(input))).text;
  };
  return { session, use };
}
const newProject = async () => (await server.services.projects.create(ownerId, "Trip")).id;
const link = "https://youtu.be/dQw4w9WgXcQ";
const fileIn = (text: string) => /file (\w+)/.exec(text)![1]!;

test("a video from a link is waited for and put on the timeline, and fetched only once", async () => {
  await program(`sleep 1; cp ${film} video.mp4; echo "The harbour"`);
  const projectId = await newProject();
  const { session, use } = await chat(projectId);
  const started = await use("video_from_link", { link });
  expect(started).toContain("on its way from YouTube");
  const file = fileIn(started);
  await expect(use("add_media", { file, how: "end" })).rejects.toThrow("not ready yet");
  expect(await use("progress", { files: [file] })).toContain('"The harbour": ready, 3s long');
  await use("add_media", { file, how: "end" });
  expect(session.doc.tracks.find((t) => t.role === "main")!.clips).toHaveLength(1);

  // The next message about the same video, written another way.
  const next = await chat(projectId);
  const again = await next.use("video_from_link", { link: `${link}?si=x` });
  expect(again).toContain("already: file");
  expect(again).toContain('"The harbour", ready');
  expect((await readFile(calls, "utf8")).trim().split("\n")).toHaveLength(1);
}, 40_000);

test("the reason and what to do next reach the chat", async () => {
  const projectId = await newProject();
  const { use } = await chat(projectId);
  await program("echo 'ERROR: [youtube] a: Private video. Please sign in' >&2; exit 1");
  const file = fileIn(await use("video_from_link", { link }));
  expect(await use("progress", { files: [file] })).toContain(
    "failed. This video is private. Ask its owner for the file, and upload that instead.",
  );
  // Asked again, the same file gets another try. No second failed one stays in the Library.
  await program(`cp ${film} video.mp4; echo Found`);
  expect(fileIn(await use("video_from_link", { link }))).toBe(file);
  expect(await use("progress", { files: [file] })).toContain('"Found": ready');
  expect(await server.services.assets.list(ownerId, { projectId })).toHaveLength(1);
  for (const other of [
    "https://example.com/a",
    "http://127.0.0.1:8787/",
    "https://10.0.0.1/reel/abcde",
  ]) {
    await expect(use("video_from_link", { link: other })).rejects.toMatchObject({ status: 422 });
  }
}, 40_000);

test("somebody who may only look gets no video, and an editor does", async () => {
  await program(`cp ${film} video.mp4; echo Found`);
  const projectId = await newProject();
  const { db } = server.services.database;
  for (const role of ["viewer", "editor"] as const) {
    const { userId } = await server.signUp(role);
    await db.insert(projectMembers).values({ projectId, userId, role });
    const { use } = await chat(projectId, { ownerId: userId });
    const asked = use("video_from_link", { link });
    if (role === "viewer") await expect(asked).rejects.toMatchObject({ code: "view_only" });
    else expect(await asked).toContain("on its way");
  }
});
