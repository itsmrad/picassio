import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clipEnd, projectDurationMs } from "@picassio/core";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
const folder = mkdtempSync(join(tmpdir(), "picassio-test-"));
beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
});
afterAll(async () => {
  await server.close();
  rmSync(folder, { recursive: true, force: true });
});

const COLORS = ["red", "green", "blue"];

/** A project with three wide photos, each of one colour. */
async function trip() {
  const { projects, assets, ffmpeg, storage } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Trip");
  for (const color of COLORS) {
    const path = join(folder, `${color}.jpg`);
    await ffmpeg.run(["-f", "lavfi", "-i", `color=${color}:s=900x600`, "-frames:v", "1", path]);
    const key = `trip/${color}`;
    await storage.putFile(key, path, "image/jpeg");
    await assets.create({
      ...{ ownerId, projectId, name: `${color}.jpg`, source: "upload", mime: "image/jpeg" },
      ...{ kind: "image", status: "ready", width: 900, height: 600, files: { original: key } },
    });
  }
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID() },
  });
  const use = async (name: string, input: object) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return tool.run(session, tool.input.parse(input));
  };
  return { session, use };
}

test("photos become a tall reel on the beat, and a second call replaces the first", async () => {
  // Finding faces needs a model, which other tests try.
  vi.spyOn(server.services.smartThread, "run").mockResolvedValue({ faces: [], things: [] });
  const { session, use } = await trip();
  expect((await use("look_at_photos", {})).images).toHaveLength(3);

  const photos = [
    { file: "red.jpg", text: "She ran first" },
    { file: "blue.jpg" },
    { file: "green.jpg", text: "We ran after" },
  ];
  const made = await use("photo_reel", { photos, music: "sunny-side" });
  expect(made.text).not.toContain("Change this: the first photo has no text");
  const track = (role: string) => session.doc.tracks.find((t) => t.role === role)!.clips;
  const names = () => track("main").map((clip) => ("name" in clip ? clip.name : ""));
  expect(session.doc.canvas).toMatchObject({ width: 1080, height: 1920 });
  expect(names()).toEqual(["red.jpg", "blue.jpg", "green.jpg"]);
  track("main").forEach((clip, i, all) => {
    expect(clip.startMs).toBe(i ? clipEnd(all[i - 1]!) : 0);
  });
  expect(clipEnd(track("music").at(-1)!)).toBe(projectDurationMs(session.doc));
  // The first picture is the one people see before it plays, so its words are there at once.
  const texts = track("overlay").map((clip) => clip.type === "text" && [clip.text, clip.animateIn]);
  expect(texts).toEqual([
    ["She ran first", "none"],
    ["We ran after", "pop"],
  ]);

  await use("photo_reel", { photos: photos.slice(0, 2), music: "sunny-side" });
  expect(names()).toEqual(["red.jpg", "blue.jpg"]);
  expect(clipEnd(track("music").at(-1)!)).toBe(projectDurationMs(session.doc));
}, 60_000);
