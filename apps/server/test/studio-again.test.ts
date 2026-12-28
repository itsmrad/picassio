import { clipEnd, type OpInput } from "@picassio/core";
import { expect, test, vi } from "vitest";
import { until } from "./helpers.ts";
import { clipsOf, good, idsIn, studioWorld, titles } from "./studio-world.ts";

/** Changing a video that is finished, also after its person has edited it. */

const world = studioWorld();
const { ana, asked, get, project, provider, reach, replies, start } = world;

const finished = async (extra = {}) => {
  const made = await start(extra);
  await reach(made.runId, "succeeded");
  asked.length = 0;
  provider.voices.length = 0;
  return made;
};
const scenes = (runId: string, ...changes: object[]) =>
  ana("POST", `/api/runs/${runId}/scenes`, { scenes: changes });
const redo = (runId: string, ...tasks: string[]) =>
  ana("POST", `/api/runs/${runId}/redo`, { tasks });
const edit = async (projectId: string, ...ops: OpInput[]) => {
  const { status, body } = await ana("POST", `/api/projects/${projectId}/commits`, {
    ops,
    label: "By hand",
  });
  expect(status, JSON.stringify(body)).toBe(200);
};
/** From now on, pictures say this. */
const drawNow = (title: string) => {
  replies.artist = (_, request) => ({
    scenes: idsIn(request).map((id) => ({ ...good(id), content: { title: `${title} ${id}` } })),
  });
};
const paidNothing = () => expect([asked.length, provider.voices.length]).toEqual([0, 0]);
const spoken = { voice: undefined };

test("doing a drawing again after the end changes the video", async () => {
  const { projectId, runId } = await finished();
  drawNow("Fresh");
  expect((await redo(runId, "draw:s01")).status).toBe(200);
  await reach(runId, "succeeded");
  expect(titles(await project(projectId))).toEqual(
    ["s01", "s02", "s03", "s04"].map((id) => `Fresh ${id}`),
  );
});

test("doing a voice again after the end puts the new voice in", async () => {
  const { projectId, runId } = await finished(spoken);
  const voices = async () =>
    clipsOf(await project(projectId), "voice").map((c) => "assetId" in c && c.assetId);
  const before = await voices();
  await redo(runId, "voice:s02");
  await reach(runId, "succeeded");
  const after = await voices();
  expect(provider.voices).toHaveLength(1);
  expect(after.map((id, i) => id === before[i])).toEqual([true, false, true, true]);
});

test("a finished video refuses steps that it could not use", async () => {
  const { runId } = await finished();
  for (const key of ["plan", "cast", "assemble"]) {
    const { status, body } = await redo(runId, "draw:s01", key);
    expect([key, status]).toEqual([key, 409]);
    expect(body.error.message).toMatch(/video/);
  }
  expect((await redo(runId, "voice:s99")).status).toBe(404);
  paidNothing();
  expect((await get(runId)).status).toBe("succeeded");
});

const FINDING = { id: "s02", problem: "It shows nothing.", change: "Show the bank." };

test("a second review can change a video after a scene was made again", async () => {
  const { projectId, runId } = await finished({ mode: "team" });
  await scenes(runId, { id: "s02" });
  await reach(runId, "succeeded");
  replies.reviewer = () => ({ scenes: [FINDING] });
  drawNow("Reviewed");
  await redo(runId, "review");
  await reach(runId, "succeeded");
  expect(titles(await project(projectId))[1]).toBe("Reviewed s02");
  expect(asked.filter((a) => a.who === "reviewer")).toHaveLength(1);
});

test("one undo after a second review takes back only what that review changed", async () => {
  const { projectId, runId } = await finished({ mode: "team" });
  drawNow("Remade");
  await scenes(runId, { id: "s03" });
  await reach(runId, "succeeded");
  const before = titles(await project(projectId));
  replies.reviewer = () => ({ scenes: [FINDING] });
  for (const round of ["Second", "Third"]) {
    drawNow(round);
    await redo(runId, "review");
    await reach(runId, "succeeded");
  }
  const undo = async () => {
    expect((await ana("POST", `/api/projects/${projectId}/undo`, {})).status).toBe(200);
    return titles(await project(projectId));
  };
  expect((await undo())[1]).toBe("Second s02");
  expect(await undo()).toEqual(before);
});

test.each(["stopped and continued", "went on"])(
  "one undo takes back only the first review once the person has edited the video: it %s",
  async (how) => {
    let answer = () => {};
    const looked = new Promise<void>((resolve) => {
      answer = resolve;
    });
    replies.reviewer = async () => {
      await looked;
      return { scenes: [FINDING] };
    };
    const { projectId, runId } = await start({ mode: "team" });
    await until(async () => asked.some((a) => a.who === "reviewer"));
    const note = { id: "note", atMs: 0, name: "Mine", notes: "" };
    if (how === "went on") await edit(projectId, { type: "markers.set", markers: [note] });
    else {
      await ana("POST", `/api/runs/${runId}/cancel`);
      expect((await ana("POST", `/api/runs/${runId}/resume`, {})).status).toBe(200);
    }
    const before = await project(projectId);
    drawNow("Reviewed");
    answer();
    await reach(runId, "succeeded");
    expect(titles(await project(projectId))[1]).toBe("Reviewed s02");
    expect((await ana("POST", `/api/projects/${projectId}/undo`, {})).status).toBe(200);
    const after = await project(projectId);
    expect(titles(after)).toEqual(titles(before));
    expect(after.doc.markers).toEqual(before.doc.markers);
  },
);

test("a review orders nothing for a scene that is locked", async () => {
  const { projectId, runId } = await finished({ mode: "team" });
  const { doc } = await project(projectId);
  const main = doc.tracks.find((t) => t.role === "main")!;
  await edit(projectId, { type: "track.update", trackId: main.id, patch: { locked: true } });
  replies.reviewer = () => ({ scenes: [FINDING] });
  await redo(runId, "review");
  const run = await reach(runId, "succeeded");
  expect(asked.map((a) => a.who)).toEqual(["reviewer"]);
  expect(run.message).toContain("locked");
});

test("one undo takes back the video and what the reviewer changed", async () => {
  replies.reviewer = () => ({ scenes: [FINDING] });
  replies.artist = (_, request) => ({
    scenes: idsIn(request).map((id) => ({
      ...good(id),
      content: { title: request.includes(FINDING.change) ? "The bank" : `Bend in ${id}` },
    })),
  });
  const { projectId, runId } = await finished({ mode: "team" });
  expect((await project(projectId)).revision).toBe(2);
  expect((await ana("POST", `/api/projects/${projectId}/undo`, {})).status).toBe(200);
  expect(clipsOf(await project(projectId), "main")).toEqual([]);
  // The scenes have no place any more, so nothing is made for them.
  asked.length = 0;
  const refused = await scenes(runId, { id: "s02" });
  expect(refused.status).toBe(409);
  expect(refused.body.error.message).toContain("not on the timeline");
  paidNothing();
  // The whole video can be put back.
  expect((await redo(runId, "assemble")).status).toBe(200);
  await reach(runId, "succeeded");
  expect(clipsOf(await project(projectId), "main")).toHaveLength(4);
});

test("a scene can be made again after its picture was moved", async () => {
  const { projectId, runId } = await finished(spoken);
  const [, second, third] = clipsOf(await project(projectId), "main");
  const trackId = (await project(projectId)).doc.tracks.find((t) => t.role === "main")!.id;
  await edit(projectId, {
    type: "clip.move",
    moves: [
      { clipId: second!.id, trackId, startMs: second!.startMs + third!.durationMs },
      { clipId: third!.id, trackId, startMs: second!.startMs },
    ],
  });
  drawNow("Fresh");
  await scenes(runId, { id: "s02", note: "Closer" });
  await reach(runId, "succeeded");
  const swapped = ["Bend in s01", "Bend in s03", "Fresh s02", "Bend in s04"];
  const once = await project(projectId);
  expect(titles(once)).toEqual(swapped);
  expect(clipsOf(once, "voice")).toHaveLength(4);
  // The voice was not moved, so new words stay where the old ones were.
  await scenes(runId, { id: "s02", narration: "One bank is softer." });
  await reach(runId, "succeeded");
  const twice = await project(projectId);
  expect(titles(twice)).toEqual(swapped);
  const voiceOf = (made: typeof once) =>
    clipsOf(made, "voice").find((c) => c.id.includes("_s02_"))!;
  expect(voiceOf(twice).startMs).toBe(voiceOf(once).startMs);
});

test("a person's caption across the end of a scene stays, also when the scene gets shorter", async () => {
  const { projectId, runId } = await finished();
  const { doc } = await project(projectId);
  const [, second, third] = clipsOf({ doc }, "main");
  const captions = doc.tracks.find((t) => t.role === "captions")!;
  const mine = {
    ...{ type: "caption" as const, id: "mine" },
    startMs: clipEnd(second!) - 500,
    durationMs: 1000,
    words: [{ text: "Mine", startMs: 0, endMs: 1000 }],
  };
  const inTheWay = captions.clips.filter(
    (c) => c.startMs < mine.startMs + 1000 && clipEnd(c) > mine.startMs,
  );
  await edit(
    projectId,
    { type: "clip.remove", clipIds: inTheWay.map((c) => c.id) },
    { type: "clip.add", trackId: captions.id, clip: mine },
  );
  await scenes(runId, { id: "s02", narration: "One bank is softer." });
  await reach(runId, "succeeded");
  const after = await project(projectId);
  expect(clipsOf(after, "captions").find((c) => c.id === "mine")).toMatchObject(mine);
  const main = clipsOf(after, "main");
  expect(clipEnd(main[1]!)).toBe(main[2]!.startMs);
  expect(main[2]!.startMs).toBeLessThanOrEqual(third!.startMs);
});

test("an edit made while the video is saved is kept", async () => {
  const { projects } = world.services;
  const commit = projects.commit.bind(projects);
  let projectId = "";
  const editFirst = (ops: () => OpInput[]) =>
    vi.spyOn(projects, "commit").mockImplementationOnce(async (input) => {
      ({ projectId } = input);
      await commit({ ...input, ops: ops() as never, label: "By hand", ...NO_GROUP });
      return commit(input);
    });
  const NO_GROUP = { commitId: undefined, groupId: undefined, onlyAtRevision: undefined };
  const note = { id: "note", atMs: 0, name: "Mine", notes: "" };
  const spy = editFirst(() => [{ type: "markers.set", markers: [note] }]);
  try {
    const { runId } = await finished();
    expect((await project(projectId)).doc.markers.map((m) => m.name)).toContain("Mine");
    editFirst(() => [
      { type: "clip.remove", clipIds: [`${runId}_s01_picture`], ripple: "all" },
      { type: "markers.set", markers: [note] },
    ]);
    drawNow("Fresh");
    await scenes(runId, { id: "s03" });
    await reach(runId, "succeeded");
    const made = await project(projectId);
    expect(titles(made)).toEqual(["Bend in s02", "Fresh s03", "Bend in s04"]);
    expect(made.doc.markers).toHaveLength(1);
  } finally {
    spy.mockRestore();
  }
});

test("a finished video stays finished when a new scene does not work", async () => {
  const { projectId, runId } = await finished(spoken);
  const before = await project(projectId);
  provider.voice = () => Promise.reject(new TypeError("fetch failed"));
  await scenes(runId, { id: "s02", narration: "One bank is softer." });
  const run = await reach(runId, "succeeded");
  expect(run.message).toContain("did not answer");
  expect((await project(projectId)).doc).toEqual(before.doc);
  provider.voice = provider.say;
  // The new words were saved, so the scene still needs its voice.
  await scenes(runId, { id: "s02" });
  await reach(runId, "succeeded");
  expect(provider.voices).toEqual(["One bank is softer.", "One bank is softer."]);
  const words = clipsOf(await project(projectId), "captions").filter((c) => c.id.includes("_s02_"));
  expect(words.flatMap((c) => (c.type === "caption" ? c.words.map((w) => w.text) : []))).toEqual(
    "One bank is softer.".split(" "),
  );
});

test("a new voice is used even when its picture did not work at first", async () => {
  const { projectId, runId } = await finished(spoken);
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  replies.artist = async (_, request) => {
    await gate;
    return { scenes: idsIn(request).map((id) => good(id)) };
  };
  await scenes(runId, { id: "s02", narration: "One bank is softer." });
  await vi.waitFor(() => expect(asked).toHaveLength(1), 10_000);
  const stopped = await ana("POST", `/api/runs/${runId}/cancel`);
  expect(stopped.body.status).toBe("succeeded");
  open();
  await scenes(runId, { id: "s02" });
  await reach(runId, "succeeded");
  expect(provider.voices).toHaveLength(1);
  const made = await project(projectId);
  const voice = clipsOf(made, "voice")[1]!;
  expect("assetId" in voice && made.doc.assets[voice.assetId]!.name).toContain("s02");
  expect(clipsOf(made, "captions").some((c) => c.type === "caption" && c.words.length === 4)).toBe(
    true,
  );
});

test("the same scene twice, or one that is locked, is refused before anything is paid", async () => {
  const { projectId, runId } = await finished();
  expect((await scenes(runId, { id: "s02" }, { id: "s02" })).status).toBe(422);
  const main = (await project(projectId)).doc.tracks.find((t) => t.role === "main")!;
  await edit(projectId, { type: "track.update", trackId: main.id, patch: { locked: true } });
  const refused = await scenes(runId, { id: "s02" });
  expect([refused.status, refused.body.error.message]).toEqual([
    409,
    expect.stringContaining("locked"),
  ]);
  paidNothing();
});
