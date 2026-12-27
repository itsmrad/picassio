import { clipEnd, type ProjectDoc, projectDurationMs } from "@picassio/core";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { usage } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import type { Plan } from "../src/studio/plan.ts";
import { testServer, until } from "./helpers.ts";
import { streamed } from "./provider.ts";

/** Whole runs of the studio. Only the provider is replaced, by one that answers from here. */

type Asked = { model: string; system: string; messages: { role: string; content: unknown }[] };
type Reply = (asked: Asked, request: string) => unknown;

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let asked: { who: Who; model: string; request: string }[] = [];
type Who = "lead" | "artist" | "reviewer";
const usual: Record<Who, Reply> = {
  lead: () => script(4),
  artist: (_, request) => ({ scenes: idsIn(request).map((id) => good(id, planned(request, id))) }),
  reviewer: () => ({ scenes: [] }),
};
let replies = { ...usual };
/** The provider wants to be paid first. */
let empty = false;
const LOW = "Your credit balance is too low to access the API.";

const WORDS = [
  "Rivers never run straight for very long and there is a good reason",
  "One bank is a little softer so the water slowly eats into it",
  "The far side fills with sand and the curve grows every single year",
  "Come back in a century and the whole river will have moved away",
];
/** 52 words, which is what 30 seconds with pauses need within the limits. */
const script = (scenes: number, extra: object[] = []) => ({
  title: "Why rivers bend",
  bible: {
    message: "Rivers bend because banks differ",
    audience: "Curious adults",
    tone: ["calm"],
    arc: "Question, cause, result",
    theme: "newsprint",
    cast: [],
    facts: [],
    avoid: [],
    say: [],
    pace: "steady",
    music: "Soft piano",
  },
  chapters: [
    {
      title: "Bends",
      goal: "Explain bends",
      scenes: Array.from({ length: scenes }, (_, i) => ({
        narration: `${WORDS[i]}.`,
        headline: `Point number ${i + 1}`,
        show: "A river that bends",
        templates: [["title", "list"][i % 2]],
        ...extra[i],
      })),
    },
  ],
});
const BANKS = [{ text: "The soft bank" }, { text: "The hard bank" }];
const good = (id: string, template = "title") => ({
  ...{ id, template },
  content:
    template === "list" ? { heading: `Bend in ${id}`, items: BANKS } : { title: `Bend in ${id}` },
});
const planned = (request: string, id: string) =>
  request.split(`## ${id},`)[1]!.match(/Suggested templates: (\w+)/)![1];
const idsIn = (request: string) => [...request.matchAll(/^## (s\d+)/gm)].map((m) => m[1]!);

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : (content as { text?: string }[]).map((part) => part.text ?? "").join("");

beforeAll(async () => {
  server = await testServer();
  const { config, jobs, runs } = server.services;
  config.ANTHROPIC_API_KEY = "test-key";
  config.FAL_KEY = "test-key";
  config.ELEVENLABS_API_KEY = "test-key";
  registerMediaJobs(server.services);
  ana = await server.signUp("ana");
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    if (String(url).startsWith("https://api.elevenlabs.io"))
      return say(JSON.parse(String(init.body)));
    if (!String(url).startsWith("https://api.anthropic.com"))
      return Response.json({ detail: "Exhausted balance" }, { status: 403 });
    if (empty)
      return Response.json(
        { type: "error", error: { type: "invalid_request_error", message: LOW } },
        { status: 400 },
      );
    const body = JSON.parse(String(init.body));
    const system = textOf(body.system);
    const who: Who = system.startsWith("You are the lead")
      ? "lead"
      : system.startsWith("You make the pictures")
        ? "artist"
        : "reviewer";
    const request = textOf(body.messages.at(-1).content);
    asked.push({ who, model: body.model, request });
    const text = JSON.stringify(await replies[who]({ ...body, system }, request));
    return streamed(text);
  });
  runs.start();
  await jobs.start(4);
}, 30_000);
afterEach(() => {
  empty = false;
  replies = { ...usual };
  asked = [];
});
afterAll(async () => {
  vi.unstubAllGlobals();
  server.services.runs.stop();
  await server.close();
});

/** Two seconds of sound, whatever the text. The last word ends too late. */
async function say({ text }: { text: string }) {
  const { stdout: sound } = await server.services.ffmpeg.run([
    ...["-f", "lavfi", "-i", "sine=duration=2", "-f", "mp3", "-"],
  ]);
  const characters = [...text];
  const at = (i: number) => (i / characters.length) * 2.5;
  return Response.json({
    audio_base64: sound.toString("base64"),
    alignment: {
      characters,
      character_start_times_seconds: characters.map((_, i) => at(i)),
      character_end_times_seconds: characters.map((_, i) => at(i + 1)),
    },
  });
}

async function start(extra = {}) {
  const projectId: string = (await ana("POST", "/api/projects", { name: "Rivers" })).body.id;
  const request = { projectId, brief: "Why rivers bend", durationMs: 22_000, voice: "none" };
  const { status, body } = await ana("POST", "/api/runs", {
    ...request,
    justMakeIt: true,
    ...extra,
  });
  expect(status, JSON.stringify(body)).toBe(201);
  return { projectId, runId: body.id as string };
}
const reach = (runId: string, wanted: string) =>
  until(async () => {
    const { body } = await ana("GET", `/api/runs/${runId}`);
    if (body.status !== wanted && ["failed", "succeeded", "paused"].includes(body.status))
      throw new Error(`It is ${body.status}: ${body.message} ${JSON.stringify(body.tasks)}`);
    return body.status === wanted && body;
  }, 20_000);
const project = async (id: string) =>
  (await ana("GET", `/api/projects/${id}`)).body as { doc: ProjectDoc; revision: number };
const headingOf = (content: unknown) => {
  const { title, heading } = content as { title?: string; heading?: string };
  return title ?? heading;
};
const titles = ({ doc }: { doc: ProjectDoc }) =>
  doc.tracks
    .find((t) => t.role === "main")!
    .clips.map((c) => (c.type === "graphic" ? headingOf(c.graphic.content) : c.type));
const count = (who: Who) => asked.filter((a) => a.who === who).length;

test("a brief becomes a timed project in one commit", async () => {
  const { projectId, runId } = await start();
  const run = await reach(runId, "succeeded");
  const made = await project(projectId);
  expect(titles(made)).toEqual(["Bend in s01", "Bend in s02", "Bend in s03", "Bend in s04"]);
  expect(made.revision).toBe(1);
  expect(projectDurationMs(made.doc)).toBeGreaterThan(18_000);
  expect(made.doc.tracks.find((t) => t.role === "captions")!.clips).toHaveLength(4);
  expect(run.spentUsd).toBeGreaterThan(0);
  expect(asked.map((a) => a.who)).toEqual(["lead", "artist"]);
  const needsOf = (key: string) => run.tasks.find((t: { key: string }) => t.key === key).needs;
  expect([needsOf("voice:s02"), needsOf("voice:s03")]).toEqual([[], ["voice:s01"]]);
  const scenesOf = (key: string) => run.tasks.find((t: { key: string }) => t.key === key).scenes;
  expect([scenesOf("plan"), scenesOf("voice:s02"), scenesOf("draw:s01")]).toEqual([
    [],
    ["s02"],
    ["s01", "s02", "s03", "s04"],
  ]);
});

test("a person can read and change the script before anything is drawn", async () => {
  const { projectId, runId } = await start({ justMakeIt: false });
  const run = await reach(runId, "review");
  expect(count("artist")).toBe(0);
  const plan = run.plan as Plan;
  plan.scenes[0]!.narration = "Rivers bend.";
  expect((await ana("PUT", `/api/runs/${runId}/plan`, plan)).status).toBe(200);
  const stale = await ana("PUT", `/api/runs/${runId}/plan`, plan);
  expect(stale.body.error.code).toBe("changed_meanwhile");
  const approve = (body: object) => ana("POST", `/api/runs/${runId}/resume`, body);
  // Another tab, which still shows the script from before the change.
  expect((await approve({ version: plan.version })).body.error.code).toBe("changed_meanwhile");
  expect((await approve({})).body.error.code).toBe("version_needed");
  expect(count("artist")).toBe(0);
  expect((await approve({ version: plan.version + 1 })).status).toBe(200);
  await reach(runId, "succeeded");
  const captions = (await project(projectId)).doc.tracks.find((t) => t.role === "captions")!;
  const [first] = captions.clips;
  expect(first!.type === "caption" && first!.words.map((w) => w.text)).toEqual(["Rivers", "bend."]);
});

test("a script that is written again is not the one that was read", async () => {
  const { runId } = await start({ justMakeIt: false });
  const { plan } = await reach(runId, "review");
  await ana("POST", `/api/runs/${runId}/redo`, { tasks: ["plan"] });
  const again = await reach(runId, "review");
  expect(again.plan.version).toBe(plan.version + 1);
});

test("a double click makes one run", async () => {
  const projectId = (await ana("POST", "/api/projects", { name: "Twice" })).body.id;
  const request = { projectId, brief: "Why rivers bend", durationMs: 22_000, voice: "none" };
  const click = () => ana("POST", "/api/runs", request, { "idempotency-key": "click-1" });
  const [one, two] = await Promise.all([click(), click()]);
  expect([one.status, two.status]).toEqual([201, 201]);
  expect(two.body.id).toBe(one.body.id);
  await reach(one.body.id, "review");
  expect(count("lead")).toBe(1);
});

test("a bad scene gets one repair, then the strong model, then a plain title", async () => {
  replies.artist = ({ model }, request) => ({
    scenes: (idsIn(request).length ? idsIn(request) : ["s02", "s03"]).map((id) => {
      if (id === "s04") return good(id, "list");
      // Nobody gets s03 right, and only the strong model gets s02 right.
      const wrong = id === "s03" || (id === "s02" && model.includes("haiku"));
      return wrong ? { ...good(id), content: { title: "In 1874" } } : good(id);
    }),
  });
  const { projectId, runId } = await start({ mode: "team", models: { reviewer: null } });
  const run = await reach(runId, "succeeded");
  expect(titles(await project(projectId))).toEqual([
    "Bend in s01",
    "Bend in s02",
    "Point number 3",
    "Bend in s04",
  ]);
  expect(run.message).toContain("1 scene is only a title: scene 3");
  const repair = asked.find((a) => a.request.startsWith("Fix these problems"))!;
  expect(repair.request).toContain("s02: it shows 1874, which is not in the script");
  expect(repair.request).not.toContain("s01:");
  const strong = asked.filter((a) => a.who === "artist" && a.model.includes("opus"));
  expect(strong.map((a) => idsIn(a.request))).toEqual([["s02", "s03"]]);
});

test("the reviewer's findings change the scenes it names, and nothing else", async () => {
  replies.reviewer = () => ({
    scenes: [{ id: "s02", problem: "It shows nothing.", change: "Show the bank." }],
  });
  replies.artist = (_, request) => ({
    scenes: idsIn(request).map((id) =>
      request.includes("Change this: It shows nothing. Show the bank.")
        ? { ...good(id), content: { title: "The soft bank" } }
        : good(id),
    ),
  });
  const { projectId, runId } = await start({ mode: "team" });
  await reach(runId, "succeeded");
  const made = await project(projectId);
  expect(titles(made)).toEqual(["Bend in s01", "The soft bank", "Bend in s03", "Bend in s04"]);
  expect(made.revision).toBe(2);
});

test("a scene lasts as long as its voice", async () => {
  const { projectId, runId } = await start({ voice: undefined });
  await reach(runId, "succeeded");
  const { doc } = await project(projectId);
  const clips = (role: string) => doc.tracks.find((t) => t.role === role)!.clips;
  expect(clips("voice")).toHaveLength(4);
  for (const [i, voice] of clips("voice").entries()) {
    const scene = clips("main")[i]!;
    expect(doc.assets[(voice as { assetId: string }).assetId]!.durationMs).toBeGreaterThan(1900);
    expect(voice.durationMs).toBeGreaterThan(1900);
    expect(clipEnd(voice)).toBeLessThanOrEqual(clipEnd(scene));
  }
  expect(clipEnd(clips("captions").at(-1)!)).toBeLessThanOrEqual(clipEnd(clips("main").at(-1)!));
});

test("tells the likely price before anything is spent", async () => {
  const projectId = (await ana("POST", "/api/projects", { name: "Price" })).body.id;
  const price = async (extra: object, who = ana) =>
    who("POST", "/api/runs/estimate", { projectId, brief: "Rivers", voice: "none", ...extra });
  const minute = (await price({ durationMs: 60_000 })).body;
  expect(minute).toMatchObject({ mode: "single", minutes: 1, budgetUsd: 2 });
  // The benchmarks paid this much: docs/benchmarks/results.md.
  const paid = [
    [60_000, "single", 0.136, 0.184],
    [180_000, "single", 0.419, 0.419],
    [300_000, "single", 0.571, 0.571],
    [60_000, "team", 0.071, 0.133],
    [180_000, "team", 0.211, 0.211],
    [300_000, "team", 0.3, 0.3],
  ] as const;
  for (const [durationMs, mode, least, most] of paid) {
    const { lowUsd, highUsd } = (await price({ durationMs, mode })).body;
    expect(lowUsd, `${mode} ${durationMs}`).toBeLessThanOrEqual(least);
    expect(highUsd, `${mode} ${durationMs}`).toBeGreaterThanOrEqual(most);
  }
  const long = (await price({ durationMs: 1_200_000 })).body;
  expect(long.highUsd).toBeGreaterThan(minute.highUsd * 5);
  expect(long.highUsd).toBeLessThan(long.budgetUsd);
  const spoken = (await price({ durationMs: 60_000, voice: undefined })).body;
  expect(spoken.lowUsd).toBeGreaterThan(minute.lowUsd);
  expect((await price({}, await server.signUp("eve"))).status).toBe(404);
  expect(asked).toEqual([]);
});

test("a person can have one scene made again", async () => {
  const { projectId, runId } = await start();
  await reach(runId, "succeeded");
  const before = await project(projectId);
  replies.artist = () => ({ scenes: [{ ...good("s03"), content: { title: "New sand" } }] });
  const redo = await ana("POST", `/api/runs/${runId}/scenes`, {
    scenes: [{ id: "s03", narration: "Sand fills the far side.", note: "Show the sand" }],
  });
  expect(redo.status).toBe(200);
  await reach(runId, "succeeded");
  const after = await project(projectId);
  expect(titles(after)).toEqual(["Bend in s01", "Bend in s02", "New sand", "Bend in s04"]);
  // The music ends with the video.
  expect(projectDurationMs(after.doc)).toBeLessThan(projectDurationMs(before.doc));
  expect(count("lead")).toBe(1);
});

test("a picture that cannot be made becomes motion graphics, and the run says so", async () => {
  replies.lead = () => script(4, [{ picture: "image" }]);
  replies.artist = (_, request) => ({
    scenes: idsIn(request).map((id) => ({ ...good(id), prompt: "A wide river at dawn" })),
  });
  const { projectId, runId } = await start({ media: "images" });
  const run = await reach(runId, "succeeded");
  expect(titles(await project(projectId))[0]).toBe("Bend in s01");
  expect(run.message).toContain(
    "1 scene uses motion graphics because the picture could not be made",
  );
});

test("assembling twice after a crash commits once", async () => {
  const { projectId, runId } = await start();
  await reach(runId, "succeeded");
  await ana("POST", `/api/runs/${runId}/redo`, { tasks: ["assemble"] });
  await reach(runId, "succeeded");
  expect((await project(projectId)).revision).toBe(1);
});

test("a long video is written chapter by chapter, each knowing the ones before", async () => {
  const { bible } = script(0);
  const chapters = ["Water", "Sand", "Time"].map((title, i) => ({
    title,
    goal: "Explain",
    words: [360, 350, 350][i],
    points: ["One"],
  }));
  const line = (n: number) => `${"river ".repeat(23)}number ${n}.`;
  replies.lead = (_, request) =>
    request.includes("This video is long")
      ? { title: "Rivers", bible, chapters }
      : {
          scenes: Array.from({ length: 14 }, (_, i) => ({
            ...script(1).chapters[0]!.scenes[0],
            narration: line(asked.length * 100 + i),
            templates: [["title", "list", "number", "quote", "compare"][i % 5]],
          })),
        };
  const { runId } = await start({ durationMs: 450_000, justMakeIt: false });
  const { plan } = await reach(runId, "review");
  expect(plan.chapters).toHaveLength(3);
  expect(plan.scenes).toHaveLength(42);
  expect(new Set(plan.scenes.map((s: { id: string }) => s.id)).size).toBe(42);
  expect(plan.scenes.at(-1).chapter).toBe(2);
  expect(asked.at(-1)!.request).toContain("## Sand");
});

test("a run stays inside its budget and belongs to one person", async () => {
  const { projectId, runId } = await start({ budgetUsd: 0.01 });
  const run = await reach(runId, "paused");
  expect(run.message).toContain("Stopped at the budget of $0.01");
  expect(run.pausedBy).toBe("run_limit");
  expect(asked).toEqual([]);
  const bob = await server.signUp("bob");
  const requests: [string, string, unknown][] = [
    ["POST", "/api/runs", { projectId, brief: "Mine now" }],
    ["PUT", `/api/runs/${runId}/plan`, { version: 1, title: "x", ...fullPlan() }],
    ["POST", `/api/runs/${runId}/scenes`, { scenes: [{ id: "s01" }] }],
  ];
  for (const [method, path, body] of requests)
    expect((await bob(method, path, body)).status, path).toBe(404);
  const rows = await server.services.database.db.select().from(usage);
  expect(rows.every((r) => r.runId !== runId)).toBe(true);
});

test("a paused run says whose limit it was", async () => {
  empty = true;
  const { runId } = await start();
  const run = await reach(runId, "paused");
  expect(run.pausedBy).toBe("no_credit");
  expect(run.message).toContain("balance is empty");
  empty = false;
  expect((await ana("POST", `/api/runs/${runId}/resume`, {})).body.pausedBy).toBeNull();
  await reach(runId, "succeeded");
});

const fullPlan = () => {
  const { bible, chapters } = script(1);
  const scenes = chapters[0]!.scenes.map((s) => ({ ...s, id: "s01", chapter: 0 }));
  return { bible, chapters: [{ title: "Bends", goal: "Explain" }], scenes };
};
