import { join } from "node:path";
import { AssetRef, Op, type OpInput } from "@picassio/core";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { EditSession, type SessionOptions } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { smartEdit } from "../src/agent/tools/smart.ts";
import { Assets } from "../src/assets/service.ts";
import { chatMessages } from "../src/db/schema.ts";
import { PermanentError } from "../src/jobs/queue.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { copyFile } from "../src/smart/copies.ts";
import { SMART_EDITS, type SmartContext, type SmartResult } from "../src/smart/index.ts";
import { CLEAN_VOICE } from "../src/smart/voice.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
  registerMediaJobs(server.services);
  await server.services.jobs.start(2);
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

test("one of two calls that wait for the same work can stop without ending it", async () => {
  const { open } = await talk();
  const { plan, signals, end } = slowReframe();
  const stop = new AbortController();
  const input = { aspect: "9:16" };
  const [one, two] = [await open(), await open()];
  const stopped = smartEdit(one, "reframe", input, stop.signal);
  const other = smartEdit(two, "reframe", input);
  stop.abort("cancelled");
  await expect(stopped).rejects.toThrow();
  expect(signals[0]!.aborted).toBe(false);
  end();
  expect((await other).text).toContain("Reframed 1 clip");
  expect(plan).toHaveBeenCalledTimes(1);
});

/** A recording without words, and a finished copy of it with a cleaned voice. */
async function recorded() {
  const { assets, config, ffmpeg, storage } = server.services;
  const path = join(config.DATA_DIR, `${crypto.randomUUID()}.wav`);
  await ffmpeg.run(["-f", "lavfi", "-i", "sine=frequency=300:duration=1", path]);
  const values = { ownerId, mime: "audio/wav", durationMs: 1000, hasAudio: true };
  const original = await assets.create({
    ...{ ...values, name: "voice.wav" },
    ...{ kind: "audio" as const, status: "ready" as const, source: "upload" as const },
  });
  const key = `assets/${original.id}/original`;
  await storage.putFile(key, path, "audio/wav");
  await assets.update(original.id, { files: { original: key } });
  const { id } = await assets.create({
    ...{ ...values, name: "copy.wav", generation: { from: original.id, how: CLEAN_VOICE.how } },
    ...{ kind: "audio" as const, status: "ready" as const, source: "edited" as const },
  });
  return { original, copy: await assets.update(id, { files: { original: key } }) };
}
const HELLO = { language: "en", words: [{ text: "Hello", startMs: 100, endMs: 600 }] };

test("a cleaned copy gets words that were written down while it was made", async () => {
  const { original, copy } = await recorded();
  await server.services.assets.update(original.id, { transcript: HELLO });
  // `original` was read before that.
  const { signal } = new AbortController();
  const clean = await copyFile(server.services, CLEAN_VOICE, original, null, { signal });
  expect(clean).toMatchObject({ id: copy.id, transcript: HELLO });
});

test("a cleaned copy gets words that are written down after it was made", async () => {
  const { assets, jobs, speech } = server.services;
  const { original, copy } = await recorded();
  const real = speech.local;
  speech.local = {
    ...{ model: "stand-in", usdPerMinute: 0 },
    listen: async () => HELLO,
  } as NonNullable<typeof real>;
  try {
    const { id } = await speech.transcribe(original.id, ownerId, { language: "en" });
    const job = await until(async () => {
      const now = await jobs.get(id, ownerId);
      return now.finishedAt && now;
    }, 30_000);
    expect(job).toMatchObject({ status: "succeeded" });
  } finally {
    speech.local = real;
  }
  expect((await assets.get(copy.id, ownerId)).transcript).toEqual(HELLO);
}, 60_000);

test("a cleaned copy is not written down apart from its original", async () => {
  const { assets, projects, speech } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Voice");
  const { original, copy } = await recorded();
  const ops = parsed(
    [original, copy].map((file) => ({
      type: "asset.add",
      asset: AssetRef.parse(Assets.ref(file)),
    })),
  );
  await projects.commit({ projectId, ownerId, author: "user", label: "Set up", ops });
  const groupId = crypto.randomUUID();
  const session = await EditSession.open(server.services, { ownerId, projectId, groupId });
  const input = { file: "copy.wav", language: "en" };
  const real = speech.local;
  const listen = vi.fn(async () => HELLO);
  speech.local = { model: "stand-in", usdPerMinute: 0, listen } as NonNullable<typeof real>;
  const asked = vi.spyOn(speech, "transcribe");
  try {
    expect(await use(session, "transcribe", input)).toContain('Wrote down 1 words of "voice.wav"');
    expect(asked.mock.calls.map(([id]) => id)).toEqual([original.id]);
    expect((await assets.get(copy.id, ownerId)).transcript).toEqual(HELLO);
    // A copy made before copies got words later.
    await assets.update(copy.id, { transcript: null });
    await session.reloadFiles();
    expect(await use(session, "transcribe", input)).toContain("already");
    expect((await assets.get(copy.id, ownerId)).transcript).toEqual(HELLO);
    expect(listen).toHaveBeenCalledTimes(1);
    // Nobody can write down a deleted original, so the copy is.
    await assets.update(original.id, { transcript: null, deletedAt: new Date() });
    await assets.update(copy.id, { transcript: null });
    await session.reloadFiles();
    expect(await use(session, "transcribe", input)).toContain('Wrote down 1 words of "copy.wav"');
    expect((await assets.get(copy.id, ownerId)).transcript).toEqual(HELLO);
  } finally {
    speech.local = real;
  }
}, 60_000);

test("only the part in a cut-out is written down, not the long file it was made from", async () => {
  const { assets, projects, speech } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Cut out");
  const { original, copy: cutOut } = await recorded();
  await assets.update(original.id, { durationMs: 2 * 3600_000 });
  const generation = { from: original.id, how: "cut-out-1", startMs: 5000, endMs: 6000 };
  await assets.update(cutOut.id, { name: "cut.wav", generation });
  // The original stays in the project after the edit.
  const files = [original, await assets.get(cutOut.id, ownerId)];
  const ops = parsed(
    files.map((file) => ({ type: "asset.add", asset: AssetRef.parse(Assets.ref(file)) })),
  );
  await projects.commit({ projectId, ownerId, author: "user", label: "Set up", ops });
  const groupId = crypto.randomUUID();
  const session = await EditSession.open(server.services, { ownerId, projectId, groupId });
  const input = { file: "cut.wav", language: "en" };
  const real = speech.local;
  const listen = async () => HELLO;
  speech.local = { model: "stand-in", usdPerMinute: 0, listen } as NonNullable<typeof real>;
  const asked = vi.spyOn(speech, "transcribe");
  try {
    expect(await use(session, "transcribe", input)).toContain('Wrote down 1 words of "cut.wav"');
    expect(asked.mock.calls.map(([id]) => id)).toEqual([cutOut.id]);
    expect((await assets.get(original.id, ownerId)).transcript).toBeNull();
    // Words that the original has already cost nothing.
    await assets.update(cutOut.id, { transcript: null });
    const words = [{ text: "Later", startMs: 5100, endMs: 5600 }];
    await assets.update(original.id, { transcript: { language: "en", words } });
    await session.reloadFiles();
    expect(await use(session, "transcribe", input)).toContain("already");
    expect(asked).toHaveBeenCalledTimes(1);
    expect((await assets.get(cutOut.id, ownerId)).transcript!.words).toEqual([
      { text: "Later", startMs: 100, endMs: 600 },
    ]);
  } finally {
    speech.local = real;
  }
}, 60_000);

test("a proposal whose file was tidied away is refused, and stays open", async () => {
  const { assets, chats, database } = server.services;
  const { open, saved, copy } = await talk();
  const { revision, options } = await open();
  const chat = await chats.create(ownerId, options.projectId);
  const ops = parsed([
    { type: "asset.add", asset: copy },
    { type: "clip.update", clipId: "clip_aaa111", patch: { assetId: copy.id } },
  ]);
  const proposal = {
    labels: ["Clean voice"],
    ops,
    baseRevision: revision,
    status: "open" as const,
  };
  const id = crypto.randomUUID();
  await database.db
    .insert(chatMessages)
    .values({ id, chatId: chat.id, role: "assistant", groupId: crypto.randomUUID(), proposal });
  const before = await saved();
  await assets.update(copy.id, { deletedAt: new Date() });
  await expect(chats.decide(chat.id, id, ownerId, true)).rejects.toMatchObject({
    code: "outdated",
    message: "A file that this needs is no longer there. Ask for it again.",
  });
  expect(await saved()).toEqual(before);
  expect((await chats.message(chat.id, id, ownerId)).proposal!.status).toBe("open");

  await assets.update(copy.id, { deletedAt: null });
  await chats.decide(chat.id, id, ownerId, true);
  expect((await saved()).tracks[0]!.clips[0]).toMatchObject({ assetId: copy.id });
});

test("a cut-out gets the words of its own part, at its own times, also through a cleaned copy", async () => {
  const { assets } = server.services;
  const { original, copy } = await recorded();
  const cutOut = await assets.create({
    ...{ ownerId, name: "cut.webm", mime: "video/webm", durationMs: 1000, hasAudio: true },
    ...{ kind: "video" as const, status: "ready" as const, source: "edited" as const },
    generation: { from: copy.id, how: "cut-out-1", startMs: 1000, endMs: 2000 },
  });
  const words = [
    { text: "Before", startMs: 100, endMs: 600 },
    { text: "Inside", startMs: 1200, endMs: 1700 },
    { text: "After", startMs: 2100, endMs: 2500 },
  ];
  await assets.giveWordsToCopies(original, { language: "en", words });
  expect((await assets.get(copy.id, ownerId)).transcript?.words).toEqual(words);
  expect((await assets.get(cutOut.id, ownerId)).transcript?.words).toEqual([
    { text: "Inside", startMs: 200, endMs: 700 },
  ]);
});
