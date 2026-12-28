import { AssetRef, clipEnd, Op, type OpInput, projectDurationMs } from "@picassio/core";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { Draft } from "../src/agent/draft.ts";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { Assets } from "../src/assets/service.ts";
import { PermanentError } from "../src/jobs/queue.ts";
import { SMART_EDITS } from "../src/smart/index.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => server.close());

const parsed = (ops: OpInput[]) => ops.map((op) => Op.parse(op));
const WORDS =
  "Hello everyone. | We tested forty lamps at home. | Only one of them lasted a year. | It was the cheapest lamp of all.";

/** A minute-long recording in which each sentence is followed by three seconds of nothing. */
async function recording() {
  const { projects, assets } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Lamps");
  let at = 1000;
  const words = WORDS.split(" ").flatMap((text) => {
    if (text === "|") at += 3000;
    if (text === "|") return [];
    const word = { text, startMs: at, endMs: at + 300 };
    at += 350;
    return [word];
  });
  const file = await assets.create({
    ...{ ownerId, projectId, name: "lamps.mp4", source: "upload", mime: "video/mp4" },
    ...{ durationMs: 30_000, hasAudio: true, width: 1920, height: 1080 },
    kind: "video",
    status: "ready",
    transcript: { language: "en", words },
  });
  const ops = parsed([
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(file)) },
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: {
        ...{ type: "video", id: "clip_aaa111", assetId: file.id },
        ...{ startMs: 0, durationMs: 30_000 },
      },
    },
  ]);
  await projects.commit({ projectId, ownerId, author: "user", label: "Set up", ops });
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID() },
  });
  const tool = agentTools(server.services).find((t) => t.name === "talking_video")!;
  const edit = async (input: object) =>
    (await tool.run(session, tool.input.parse({ music: "none", ...input }))).text;
  const from = (text: string) => words.find((w) => w.text === text)!.startMs / 1000;
  const to = (text: string) => words.find((w) => w.text === text)!.endMs / 1000;
  return { session, edit, from, to };
}

/** Both work on real sound and pictures, which other tests do. The face is left of the middle. */
function withoutPicture() {
  vi.spyOn(SMART_EDITS.cleanVoice, "plan").mockRejectedValue(new PermanentError("No voice."));
  vi.spyOn(SMART_EDITS.reframe, "plan").mockResolvedValue({
    summary: "Reframed.",
    ops: parsed([
      { type: "project.update", canvas: { width: 1080, height: 1920 } },
      {
        type: "clip.update",
        clipId: "clip_aaa111",
        patch: { transform: { fit: "cover", x: 0.8 } },
      },
    ]),
  });
}

test("a raw recording becomes a reel in one call", async () => {
  withoutPicture();
  const { session, edit, from, to } = await recording();
  const text = await edit({
    parts: [
      { from: from("Only"), to: to("year.") },
      { from: from("We"), to: to("home.") },
      { from: from("It"), to: to("all.") },
    ],
    key_words: ["forty lamps", "cheapest", "gold"],
    close_on: ["It was the cheapest"],
    corrections: [{ heard: "lamps", write: "bulbs" }],
    title: "One lamp in forty",
  });
  const said = session
    .words()
    .map((w) => w.text)
    .join(" ");
  expect(said).toBe(
    "Only one of them lasted a year. We tested forty lamps at home. It was the cheapest lamp of all.",
  );
  // About seven seconds of speech, without the nine seconds of silence and the greeting.
  expect(projectDurationMs(session.doc)).toBeLessThan(9000);
  expect(text).toContain('Not said in what stayed, so not marked: "gold"');

  const track = (role: string) => session.doc.tracks.find((t) => t.role === role)!;
  const shots = track("main").clips;
  shots.slice(1).forEach((clip, i) => {
    expect(clip.startMs).toBe(clipEnd(shots[i]!));
  });
  const scales = shots.map((c) => (c.type === "video" ? c.transform.scale : 0));
  expect(scales).toEqual([1, 1.12, 1.25]);
  // Closer to the face, and not to the middle of a picture that lies to the right.
  const last = shots.at(-1)!;
  expect(last.type === "video" && last.transform.x).toBeCloseTo(0.5 + 0.3 * 1.25);

  const shown = track("captions").clips.flatMap((c) => (c.type === "caption" ? c.words : []));
  expect(shown.map((w) => w.text).join(" ")).toContain("forty bulbs at home.");
  expect(shown.filter((w) => w.emphasis).map((w) => w.text)).toEqual(["forty", "cheapest"]);
  expect(track("overlay").clips[0]).toMatchObject({ type: "text", startMs: 0 });

  // A picture over the opening leaves the title to be read. Later nothing lies over that track.
  const draft = new Draft(session.doc);
  const place = (id: string) => draft.doc.tracks.findIndex((t) => t.id === id);
  const under = draft.trackForPicture(0, 2400);
  expect(place(under.id)).toBe(place(track("overlay").id) - 1);
  expect(draft.trackForPicture(500, 1000).id).toBe(under.id);
  expect(draft.trackForPicture(4000, 1000).id).toBe(under.id);

  await session.undo();
  expect(projectDurationMs(session.doc)).toBe(30_000);
});

test("parts where nobody speaks change nothing", async () => {
  withoutPicture();
  const { session, edit } = await recording();
  await expect(edit({ parts: [{ from: 28, to: 30 }] })).rejects.toThrow("Nobody speaks");
  expect(session.doc.tracks.find((t) => t.role === "main")!.clips).toHaveLength(1);
});
