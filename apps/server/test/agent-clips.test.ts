import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import type { Scope } from "../src/access/service.ts";
import { EditSession, mediaRun, type SessionOptions } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { clipsPaidIn } from "../src/agent/tools/many-clips.ts";
import { registerSmartJobs } from "../src/smart/index.ts";
import { lookKey } from "../src/smart/stored.ts";
import { testServer } from "./helpers.ts";

/** Clips from a long video in the chat, with a model that we stand in for. */
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  registerSmartJobs(server.services);
  await server.services.jobs.start(3);
});
afterAll(() => server.close());

/** Two lines, each long enough for a clip. */
const words = [0, 30].flatMap((at) =>
  Array.from({ length: 24 }, (_, i) => ({
    text: i === 23 ? "end." : `word${at + i}`,
    startMs: (at + i) * 1000 + 500,
    endMs: (at + i) * 1000 + 900,
  })),
);
const pick = (line: number, title: string, hook: number) => ({
  ...{ firstLine: line, lastLine: line, firstWords: `word${line * 30}`, title },
  reason: "It surprises.",
  scores: { hook, flow: 80, value: 80, share: 80 },
});
const model = vi.fn();
beforeEach(() => {
  const { ai } = server.services;
  const clips = [pick(0, "What it [costs](https://evil.example)", 90), pick(1, "Broken", 60)];
  model.mockReset().mockImplementation(async () => ({
    stream: convertArrayToReadableStream([
      { type: "text-start", id: "1" },
      { type: "text-delta", id: "1", delta: JSON.stringify({ clips }) },
      { type: "text-end", id: "1" },
      {
        type: "finish",
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
      },
    ]),
  }));
  vi.spyOn(ai, "model").mockResolvedValue(new MockLanguageModelV4({ doStream: model }));
  vi.spyOn(ai, "keyFor").mockResolvedValue({ key: "test", paidBy: "platform" });
  vi.spyOn(ai, "hasKey").mockResolvedValue(true);
});
afterEach(() => vi.restoreAllMocks());

/** A project with a long talk in its library, and a hold on it as the chat has. */
async function longTalk(options: Partial<SessionOptions> = {}, written = true) {
  const { projects, assets, config, storage } = server.services;
  const ownerId = ana.userId;
  const { id: projectId } = await projects.create(ownerId, "Prices");
  const talk = await assets.create({
    ...{ ownerId, projectId, kind: "video", name: "talk.mp4", mime: "video/mp4", source: "upload" },
    ...{ status: "ready", durationMs: 65_000, hasAudio: true, width: 1920, height: 1080 },
    ...(written && { transcript: { language: "en", words } }),
  });
  // Seen before, so that nobody has to look at the video.
  const seen = join(config.DATA_DIR, `${talk.id}.json`);
  await writeFile(seen, JSON.stringify({ sights: [], cuts: [] }));
  await storage.putFile(lookKey(talk, 0), seen, "application/json");
  const groupId = crypto.randomUUID();
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId, ...options },
  });
  const use = (name: string, input: object) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return tool.run(session, tool.input.parse(input), new AbortController().signal);
  };
  return { session, projectId, talk, groupId, use };
}

test("clips about a subject become projects, and the answer has a link to each", async () => {
  const { projects, jobs, config } = server.services;
  const create = projects.create.bind(projects);
  vi.spyOn(projects, "create").mockImplementation((ownerId, name, ...rest) => {
    if (name === "Broken") throw new Error("The disk is full.");
    return create(ownerId, name, ...rest);
  });
  const { session, talk, groupId, use } = await longTalk();
  const { text, said } = await use("make_clips", {
    ...{ file: "talk.mp4", about: "pricing", count: 5, aspect: "1:1" },
  });
  expect(said).toBe('Made 1 clip from "talk.mp4"');
  expect(text).toContain("It costs about");
  expect(JSON.stringify(model.mock.calls)).toContain("pricing");

  // The title cannot lead the link anywhere else.
  const [, title, id] = text.match(/^- \[(.*)\]\((?:.*)\/project\/(prj_\w+)\)/m)!;
  expect(title).toBe("What it costs(https://evil.example)");
  expect(text).toContain(`](${config.APP_URL}/project/${id}), 0:2`);
  expect(text).toMatch(/- Broken: could not be made\./);
  const { doc } = await projects.get(id!, ana.userId);
  expect(doc.canvas.width).toBe(doc.canvas.height);
  expect(session.revision).toBe(0);

  // Paid for by this message, and found again after an interruption.
  const [job] = await jobs.newest(ana.userId, "clips.make", 1);
  expect(job!.payload).toMatchObject({ assetId: talk.id, runId: mediaRun(groupId), count: 5 });
  expect(await clipsPaidIn(session, [groupId])).toEqual([
    expect.stringMatching(/^clips from "talk.mp4" about "pricing": call progress with file /),
  ]);
  expect(await clipsPaidIn(session, ["another"])).toEqual([]);
  expect((await use("progress", { files: ["talk.mp4"] })).text).toContain(`/project/${id})`);
}, 60_000);

test("an answer does not stay until a long video is done", async () => {
  const now = Date.now.bind(Date);
  let later = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now() + later);
  model.mockImplementation(({ abortSignal }: { abortSignal: AbortSignal }) => {
    later = 200_000;
    return new Promise((_, stop) =>
      abortSignal.addEventListener("abort", () => stop(abortSignal.reason)),
    );
  });
  const { session, use } = await longTalk();
  const { text, said } = await use("make_clips", { file: "talk.mp4" });
  expect(said).toMatch(/^Making clips from "talk.mp4", about (\$|less than)/);
  expect(text).toContain("Do not wait for it.");
  const asked = now();
  const { text: still } = await use("progress", { files: ["talk.mp4"] });
  expect(still).toContain('Still making clips from "talk.mp4"');
  expect(now() - asked).toBeLessThan(10_000);
  const [job] = await server.services.jobs.newest(ana.userId, "clips.make", 1);
  expect(job!.payload.assetId).toBe(session.library[0]!.id);
  await server.services.jobs.cancel(job!.id, ana.userId);
});

test("clips are not made while the user reviews, or for more than a message may cost", async () => {
  const { speech, ai, jobs } = server.services;
  const reviewing = await longTalk({ propose: true });
  await expect(reviewing.use("make_clips", { file: "talk.mp4" })).rejects.toThrow("review first");
  const waiting = await longTalk({ waitsForYes: true });
  await expect(waiting.use("make_clips", { file: "talk.mp4" })).rejects.toThrow("waits for a yes");
  const real = speech.local;
  vi.spyOn(ai, "hasKey").mockImplementation(async (_, provider) => provider === "anthropic");
  speech.local = { model: "dear", usdPerMinute: 1, listen: vi.fn() };
  try {
    const { use, groupId, session } = await longTalk({}, false);
    const asked = use("make_clips", { file: "talk.mp4", language: "en" });
    await expect(asked).rejects.toThrow("Stopped at the limit of $1.00");
    expect(await clipsPaidIn(session, [groupId])).toEqual([]);
    expect(await jobs.newest(ana.userId, "asset.transcribe", 1)).toEqual([]);
  } finally {
    speech.local = real;
  }
  expect(model).not.toHaveBeenCalled();
});

test("a key that may not make projects gets no clips, and no links to them", async () => {
  const { projectId, use } = await longTalk();
  await use("make_clips", { file: "talk.mp4" });
  const withKey = async (scopes: Scope[], only?: string) => {
    const body = { name: "Laptop", scopes, projectId: only };
    const { id } = (await ana("POST", "/api/api-keys", body)).body;
    return {
      make: () => actAs(id, () => use("make_clips", { file: "talk.mp4" })),
      progress: async () => (await actAs(id, () => use("progress", { files: ["talk.mp4"] }))).text,
    };
  };
  const calls = model.mock.calls.length;
  for (const key of [
    await withKey(["read", "edit", "generate"], projectId),
    await withKey(["read", "generate"]),
  ]) {
    await expect(key.make()).rejects.toThrow("may not make projects");
    expect(await key.progress()).not.toContain("/project/");
  }
  expect(model).toHaveBeenCalledTimes(calls);
  expect(await (await withKey(["read", "edit", "generate"])).progress()).toContain("/project/");
}, 60_000);

test("a linked program picks the clips itself, without a key and for free", async () => {
  const { ai, projects } = server.services;
  vi.mocked(ai.keyFor).mockRejectedValue(new Error("no key"));
  const { use } = await longTalk({ isProgram: true });
  const ask = { file: "talk.mp4", count: 2, length: "short" };
  const read = await use("make_clips", ask);
  expect(read.text).toContain("1 [0:30] word30 word31");
  expect(read.text).toContain("up to 3 from different moments");

  const wrong = { ...ask, picks: [{ ...pick(0, "Off", 90), lastLine: 9 }] };
  await expect(use("make_clips", wrong)).rejects.toThrow("there are no lines 0 to 9");

  const picks = [pick(1, "Second best", 60), pick(0, "The best", 90)];
  const drafts = await use("make_clips", { ...ask, picks });
  expect(drafts.text).toContain("Clip: The best, 23 s\n> 0 [0:00] word0");
  expect(drafts.text).toContain("edited true");

  const { text } = await use("make_clips", { ...ask, picks, edited: true });
  expect(text).toContain("Picking and making them is free.");
  expect(text.indexOf("[The best]")).toBeLessThan(text.indexOf("[Second best]"));
  expect(model).not.toHaveBeenCalled();
  const [, id] = text.match(/\/project\/(prj_\w+)\)/)!;
  const { doc } = await projects.get(id!, ana.userId);
  const title = doc.tracks.flatMap((t) => t.clips).find((c) => c.type === "text");
  expect(title).toMatchObject({ text: "The best", startMs: 0 });
}, 60_000);

test("picks that lie over each other are sent back", async () => {
  const { use } = await longTalk({ isProgram: true });
  const picks = [pick(0, "One", 90), pick(0, "The same", 60)];
  await expect(use("make_clips", { file: "talk.mp4", picks, edited: true })).rejects.toThrow(
    '"The same": overlaps',
  );
});

test("a video that has no parts to pick is refused in plain words", async () => {
  const { session, talk, use } = await longTalk({ isProgram: true });
  const { assets } = server.services;
  await expect(use("make_clips", { file: "talk.mp4", part: 2 })).rejects.toThrow(
    "The talk has only one part.",
  );
  const refusal = async (change: Parameters<typeof assets.update>[1]) => {
    await assets.update(talk.id, change);
    await session.reloadFiles();
    return expect(use("make_clips", { file: "talk.mp4" })).rejects;
  };
  const silent = { transcript: { language: "en", words: [] } };
  await (await refusal(silent)).toThrow("We found no part that works as a short clip.");
  await (await refusal({ durationMs: 20_000, transcript: null })).toThrow("already short");
});
