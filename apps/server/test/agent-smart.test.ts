import { AssetRef, Op, type OpInput } from "@picassio/core";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { EditSession, type SessionOptions } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { smartEdit } from "../src/agent/tools/smart.ts";
import { Assets } from "../src/assets/service.ts";
import { PermanentError } from "../src/jobs/queue.ts";
import { SMART_EDITS, type SmartContext, type SmartResult } from "../src/smart/index.ts";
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
const TALL = parsed([{ type: "project.update", canvas: { width: 1080, height: 1920 } }]);

/** A project in which someone says "Hello" in one clip, and a cleaned copy of that file. */
async function talk() {
  const { projects, assets } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Talk");
  const file = (name: string, source: "upload" | "edited") =>
    assets.create({
      ...{ ownerId, projectId, name, source, mime: "video/mp4" },
      ...{ durationMs: 4000, hasAudio: true, width: 1920, height: 1080 },
      kind: "video",
      status: "ready",
      transcript: { language: "en", words: [{ text: "Hello", startMs: 500, endMs: 900 }] },
    });
  const original = await file("talk.mp4", "upload");
  const copy = AssetRef.parse(Assets.ref(await file("talk.mp4 (clean voice)", "edited")));
  const clip = { type: "video" as const, id: "clip_aaa111", assetId: original.id };
  const ops = parsed([
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(original)) },
    { type: "clip.add", trackId: "trk_main", clip: { ...clip, startMs: 0, durationMs: 4000 } },
  ]);
  await projects.commit({ projectId, ownerId, author: "user", label: "Set up", ops });
  const open = (options: Partial<SessionOptions> = {}) =>
    EditSession.open(server.services, {
      ...{ ownerId, projectId, groupId: crypto.randomUUID(), ...options },
    });
  const saved = async () => (await projects.get(projectId, ownerId)).doc;
  return { open, saved, copy };
}

const use = async (session: EditSession, name: string, input: object, signal?: AbortSignal) => {
  const tool = agentTools(server.services).find((t) => t.name === name)!;
  return (await tool.run(session, tool.input.parse(input), signal)).text;
};

/** Work that ends when the test says so, or when it is stopped. */
function slowReframe() {
  let end = (_: SmartResult) => {};
  const signals: AbortSignal[] = [];
  const plan = vi.spyOn(SMART_EDITS.reframe, "plan").mockImplementation(
    (_services, { signal, progress }: SmartContext) =>
      new Promise((resolve, reject) => {
        end = resolve;
        signals.push(signal);
        progress(0.4);
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
  );
  return { plan, signals, end: () => end({ ops: TALL, summary: "Reframed 1 clip to 9:16." }) };
}

test("a person is kept in view as a part of the answer, and its undo takes that back", async () => {
  const { open, saved } = await talk();
  const note = "We found nobody in this clip, so the frame stayed in the middle.";
  const plan = vi
    .spyOn(SMART_EDITS.reframe, "plan")
    .mockResolvedValue({ ops: TALL, summary: "Reframed 1 clip to 9:16.", note });
  const session = await open();
  const text = await use(session, "reframe", { people: "split" });
  expect(text).toContain("Reframed 1 clip to 9:16.");
  expect(text).toContain(note);
  expect(plan.mock.calls[0]![2]).toEqual({ aspect: "9:16", people: "split" });
  expect((await saved()).canvas).toMatchObject({ width: 1080, height: 1920 });
  await session.undo();
  expect((await saved()).canvas).toMatchObject({ width: 1920, height: 1080 });
});

test("a proposed one changes nothing yet, and builds on what was proposed before it", async () => {
  const { open, saved } = await talk();
  const plan = vi
    .spyOn(SMART_EDITS.reframe, "plan")
    .mockResolvedValue({ ops: TALL, summary: "Reframed." });
  const session = await open({ propose: true });
  await use(session, "project_settings", { background: "#ff0000" });
  await use(session, "reframe", {});
  expect(plan.mock.calls[0]![1].project.doc.canvas.background).toBe("#ff0000");
  expect(session.proposed).toEqual(expect.arrayContaining(TALL));
  expect((await saved()).canvas).toMatchObject({ width: 1920, background: "#000000" });
});

test("after a voice is cleaned, what is said is still known", async () => {
  const { open, copy } = await talk();
  const patch = { assetId: copy.id };
  const plan = vi.spyOn(SMART_EDITS.cleanVoice, "plan").mockResolvedValue({
    summary: "Cleaned the voice in 1 clip.",
    ops: parsed([
      { type: "asset.add", asset: copy },
      { type: "clip.update", clipId: "clip_aaa111", patch },
    ]),
  });
  const session = await open();
  expect(await use(session, "clean_voice", { clips: ["track:main"] })).toContain("Cleaned");
  expect(plan.mock.calls[0]![2]).toEqual({ on: true, clipIds: ["clip_aaa111"] });
  expect(session.words().map((w) => w.text)).toEqual(["Hello"]);
});

test("a choice without clips does not clean every voice", async () => {
  const { open } = await talk();
  const plan = vi.spyOn(SMART_EDITS.cleanVoice, "plan");
  const text = await use(await open(), "clean_voice", { clips: ["track:music"] });
  expect(text).toBe("There are no clips there.");
  expect(plan).not.toHaveBeenCalled();
});

test("slow work goes on between two calls, and is done once", async () => {
  const { open, saved } = await talk();
  const { plan, end } = slowReframe();
  const session = await open();
  const input = { aspect: "9:16", people: "speaker" };
  const first = await smartEdit(session, "reframe", input, undefined, 20);
  expect(first.text).toContain("40% is worked out");
  expect((await saved()).canvas.width).toBe(1920);
  // A program opens the project again for each call.
  const second = smartEdit(await open(), "reframe", input);
  end();
  expect((await second).text).toContain("Reframed 1 clip");
  expect(plan).toHaveBeenCalledTimes(1);
  expect((await saved()).canvas.width).toBe(1080);
});

test("another slow edit waits for its turn, and stopping it leaves the first alone", async () => {
  const { open } = await talk();
  const { signals, end } = slowReframe();
  const clean = vi
    .spyOn(SMART_EDITS.cleanVoice, "plan")
    .mockResolvedValue({ ops: [], summary: "There is no voice left to clean." });
  const session = await open();
  await smartEdit(session, "reframe", { aspect: "9:16" }, undefined, 20);
  const waits = await smartEdit(session, "cleanVoice", { on: true }, undefined, 20);
  expect(waits.text).toContain("Another slow edit");
  const stop = new AbortController();
  const stopped = smartEdit(session, "cleanVoice", { on: true }, stop.signal);
  stop.abort("cancelled");
  await expect(stopped).rejects.toThrow();
  expect(signals[0]!.aborted).toBe(false);
  expect(clean).not.toHaveBeenCalled();
  const third = smartEdit(session, "cleanVoice", { on: true });
  end();
  expect((await third).text).toBe("There is no voice left to clean.");
});

test("stopping the answer stops the work, and the next one starts afresh", async () => {
  const { open } = await talk();
  const { plan, signals, end } = slowReframe();
  const session = await open();
  const stop = new AbortController();
  const answer = use(session, "reframe", {}, stop.signal);
  await vi.waitFor(() => expect(plan).toHaveBeenCalledTimes(1));
  stop.abort("cancelled");
  await expect(answer).rejects.toThrow();
  expect(signals[0]!.reason).toBe("cancelled");
  const next = use(session, "reframe", {});
  await vi.waitFor(() => expect(plan).toHaveBeenCalledTimes(2));
  end();
  expect(await next).toContain("Reframed 1 clip");
});

test("why it cannot be done reaches the person", async () => {
  const { open } = await talk();
  const why = "No voice was found in this recording.";
  vi.spyOn(SMART_EDITS.cleanVoice, "plan").mockRejectedValue(new PermanentError(why));
  await expect(use(await open(), "clean_voice", {})).rejects.toMatchObject({
    code: "not_possible",
    message: why,
  });
});
