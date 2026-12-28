import { clipEnd, projectDurationMs, UNTITLED } from "@picassio/core";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { generationRecords, usage } from "../src/db/schema.ts";
import type { Plan } from "../src/studio/plan.ts";
import { findsNobody, streamed } from "./provider.ts";
import { good, idsIn, OWN, script, studioWorld, titles } from "./studio-world.ts";

const world = studioWorld();
const { ana, asked, count, project, provider, reach, replies, start } = world;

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
  expect(run.message).toContain("Read the script");
  const saved = await ana("PUT", `/api/runs/${runId}/plan`, plan);
  // What it said was about the script before the change.
  expect([saved.status, saved.body.message]).toEqual([200, null]);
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

test("stopping a run does not approve its script", async () => {
  const { runId } = await start({ justMakeIt: false });
  const { plan } = await reach(runId, "review");
  const resume = (body: object) => ana("POST", `/api/runs/${runId}/resume`, body);
  expect((await ana("POST", `/api/runs/${runId}/cancel`)).body.status).toBe("cancelled");
  // It goes back to the script, and only its version lets it go on.
  expect((await resume({})).body).toMatchObject({ status: "review", reviewSteps: ["plan"] });
  expect((await resume({})).body.error.code).toBe("version_needed");
  await ana("POST", `/api/runs/${runId}/cancel`);
  expect(count("artist")).toBe(0);
  expect((await resume({ version: plan.version })).body.status).toBe("active");
  await reach(runId, "succeeded");
});

test("a script that a person changed is checked before anything is made from it", async () => {
  const { runId } = await start({ justMakeIt: false, media: "images" });
  const { plan } = await reach(runId, "review");
  const wrong: [string, (plan: Plan) => void][] = [
    ["clips", (p) => Object.assign(p.scenes[0]!, { picture: "video" })],
    ["theme", (p) => Object.assign(p.bible, { theme: "nowhere" })],
    ["template", (p) => Object.assign(p.scenes[1]!, { templates: ["nothing"] })],
    ["chapter", (p) => Object.assign(p.scenes[1]!, { chapter: 7 })],
  ];
  for (const [word, spoil] of wrong) {
    const changed = structuredClone(plan);
    spoil(changed);
    const { status, body } = await ana("PUT", `/api/runs/${runId}/plan`, changed);
    expect([word, status]).toEqual([word, 422]);
    expect(body.error.message).toContain(word);
  }
  plan.scenes[0].picture = "image";
  expect((await ana("PUT", `/api/runs/${runId}/plan`, plan)).status).toBe(200);
});

test("making a video needs a key that may edit the project and spend money", async () => {
  const { projectId, runId } = await start({ justMakeIt: false });
  const { plan } = await reach(runId, "review");
  const requests: [string, unknown][] = [
    ["/api/runs", { projectId, brief: "Rivers" }],
    [`/api/runs/${runId}/resume`, { version: plan.version }],
    [`/api/runs/${runId}/redo`, { tasks: ["plan"] }],
    [`/api/runs/${runId}/scenes`, { scenes: [{ id: "s01" }] }],
  ];
  for (const scope of ["generate", "edit"]) {
    const { key } = (await ana("POST", "/api/api-keys", { name: scope, scopes: [scope] })).body;
    const asked = requests.map(async ([path, body]) => {
      const response = await world.request(path, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return response.status;
    });
    expect(await Promise.all(asked), scope).toEqual([403, 403, 403, 403]);
  }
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
  const other = await ana(
    ...(["POST", "/api/runs", { ...request, brief: "Why hills roll" }] as const),
    { "idempotency-key": "click-1" },
  );
  expect([other.status, other.body.error.code]).toEqual([409, "key_used"]);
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

test("a project without a name gets the title of its video, and a chosen name stays", async () => {
  const nameOf = async (id: string) => (await ana("GET", `/api/projects/${id}`)).body.name;
  const projectId = (await ana("POST", "/api/projects", { name: UNTITLED })).body.id;
  const { runId } = await start({ projectId });
  await reach(runId, "succeeded");
  expect(await nameOf(projectId)).toBe("Why rivers bend");
  const named = await start();
  await reach(named.runId, "succeeded");
  expect(await nameOf(named.projectId)).toBe("Rivers");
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
  expect(minute).toMatchObject({ mode: "single", minutes: 3, budgetUsd: 2 });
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
  // Eight clips are ordered at their full length, without sound.
  const clips = (await price({ durationMs: 60_000, media: "video" })).body;
  const clip = await world.services.generate.estimate({
    ...{ kind: "video", prompt: "a", referenceAssetIds: [] },
    ...{ durationMs: 7500, params: { sound: false } },
  });
  expect(clips.lowUsd - minute.lowUsd).toBeCloseTo(2 * clip.usd, 1);
  const spoken = (await price({ durationMs: 60_000, voice: undefined })).body;
  expect(spoken.lowUsd).toBeGreaterThan(minute.lowUsd);
  expect((await price({}, await world.signUp("eve"))).status).toBe(404);
  expect(asked).toEqual([]);
});

test("a budget that is too low for the script is refused, and the estimate says the least", async () => {
  const projectId = (await ana("POST", "/api/projects", { name: "Least" })).body.id;
  const request = { projectId, brief: "Why rivers bend", durationMs: 22_000, voice: "none" };
  const { leastUsd, highUsd } = (await ana("POST", "/api/runs/estimate", request)).body;
  expect(highUsd).toBeGreaterThanOrEqual(leastUsd);
  const refused = await ana("POST", "/api/runs", { ...request, budgetUsd: leastUsd - 0.01 });
  expect(refused.status).toBe(422);
  expect(refused.body.error.message).toContain(`$${leastUsd.toFixed(2)}`);
  const { runId } = await start({ justMakeIt: false, budgetUsd: leastUsd });
  await reach(runId, "review");
  // A long one is written in chapters, each with a script of its own.
  const long = (await ana("POST", "/api/runs/estimate", { ...request, durationMs: 900_000 })).body;
  expect(long.leastUsd).toBeLessThan(long.budgetUsd);
});

test("a narrator without a key is refused before the script is paid for", async () => {
  const { config } = world.services;
  const { ELEVENLABS_API_KEY } = config;
  config.ELEVENLABS_API_KEY = undefined;
  try {
    const projectId = (await ana("POST", "/api/projects", { name: "Mute" })).body.id;
    const request = { projectId, brief: "Why rivers bend", durationMs: 22_000, budgetUsd: 2 };
    for (const path of ["/api/runs/estimate", "/api/runs"]) {
      const { status, body } = await ana("POST", path, request);
      expect([status, body.error.code]).toEqual([422, "no_key"]);
      expect(body.error.message).toContain("Settings, or turn the narrator off.");
    }
    expect((await ana("GET", `/api/runs?projectId=${projectId}`)).body).toEqual([]);
    expect(asked).toEqual([]);
    const silent = await ana("POST", "/api/runs/estimate", { ...request, voice: "none" });
    expect(silent.status).toBe(200);
  } finally {
    config.ELEVENLABS_API_KEY = ELEVENLABS_API_KEY;
  }
});

test("one model from elsewhere can make the whole video, without a key for ours", async () => {
  const { config } = world.services;
  const { ANTHROPIC_API_KEY, OPENROUTER_API_KEY, ALLOW_LOCAL_MODELS } = config;
  Object.assign(config, { OPENROUTER_API_KEY: "test-key", ALLOW_LOCAL_MODELS: true });
  config.ANTHROPIC_API_KEY = undefined;
  try {
    const own = { key: "local", baseUrl: OWN, models: [{ name: "local" }] };
    expect((await ana("PUT", "/api/providers/custom/key", own)).status).toBe(200);
    for (const [lead, name, priceUnknown] of [
      ["openrouter/maker/model", "maker/model", false],
      ["custom/local", "local", true],
    ]) {
      asked.length = 0;
      const request = { mode: "team", models: { lead } };
      const { projectId, runId } = await start(request);
      await reach(runId, "succeeded");
      expect(titles(await project(projectId))).toHaveLength(4);
      expect(new Set(asked.map((a) => a.model))).toEqual(new Set([name]));
      expect([count("lead"), count("artist"), count("reviewer")]).toEqual([1, 2, 0]);
      const price = { projectId, brief: "Rivers", voice: "none", ...request };
      const estimate = await ana("POST", "/api/runs/estimate", price);
      expect([estimate.status, estimate.body.priceUnknown]).toEqual([200, priceUnknown]);
    }
  } finally {
    Object.assign(config, { ANTHROPIC_API_KEY, OPENROUTER_API_KEY, ALLOW_LOCAL_MODELS });
  }
});

test("without a key for the check of real people, no script is paid for", async () => {
  const { config } = world.services;
  const { ANTHROPIC_API_KEY, OPENROUTER_API_KEY } = config;
  Object.assign(config, { ANTHROPIC_API_KEY: undefined, OPENROUTER_API_KEY: "test-key" });
  try {
    const projectId = (await ana("POST", "/api/projects", { name: "Unchecked" })).body.id;
    const models = { lead: "openrouter/maker/model" };
    const request = { projectId, brief: "Rivers", durationMs: 22_000, models };
    for (const needs of [{}, { voice: "none", media: "images" }])
      for (const path of ["/api/runs", "/api/runs/estimate"]) {
        const { status, body } = await ana("POST", path, { ...request, ...needs });
        expect([status, body.error?.code]).toEqual([422, "no_key"]);
        expect(body.error.message).toContain("no real person is imitated");
      }
    expect(asked).toEqual([]);
  } finally {
    Object.assign(config, { ANTHROPIC_API_KEY, OPENROUTER_API_KEY });
  }
});

test("a script that speaks as a real person goes back to its reader before a voice is paid for", async () => {
  const checks: string[] = [];
  provider.check = (url, init) => {
    const answer = findsNobody(url, init);
    if (!answer) return null;
    const { messages } = JSON.parse(String(init?.body));
    const { words } = JSON.parse(messages[0].content.at(-1).text);
    checks.push(words);
    return words.includes("I am Narendra Modi")
      ? streamed('{"realPerson": true, "who": "Narendra Modi"}')
      : answer;
  };
  const line = "I am Narendra Modi and I promise you that every river bends today";
  replies.lead = () => script(4, [{}, { narration: `${line}.` }]);
  const { runId } = await start({ voice: undefined });
  const { plan, message } = await reach(runId, "review");
  expect(message).toContain("speaks as a real person (Narendra Modi)");
  expect(message).toContain("Change the script, then continue.");
  expect(provider.voices).toEqual([]);

  const resume = (version: number) => ana("POST", `/api/runs/${runId}/resume`, { version });
  const { db } = world.services.database;
  const refused = eq(generationRecords.outcome, "refused");
  expect(await db.select().from(generationRecords).where(refused)).toMatchObject([
    { kind: "voice", prompt: expect.stringContaining(line), reason: expect.any(String) },
  ]);
  // Without a change it comes back.
  await resume(plan.version);
  await reach(runId, "review");
  plan.scenes[1].narration = "One bank is a little softer so the water slowly eats into it.";
  expect((await ana("PUT", `/api/runs/${runId}/plan`, plan)).status).toBe(200);
  await resume(plan.version + 1);
  await reach(runId, "succeeded");
  expect(provider.voices).toHaveLength(4);
  // The whole script each time, and no scene by itself.
  expect(checks).toHaveLength(3);
  expect(checks[2]).toBe(plan.scenes.map((s: { narration: string }) => s.narration).join("\n\n"));
  expect(count("lead")).toBe(1);

  // New words for a finished video were not part of that script.
  await ana("POST", `/api/runs/${runId}/scenes`, {
    scenes: [{ id: "s03", narration: `${line}.` }],
  });
  const after = await reach(runId, "succeeded");
  expect(after.message).toContain("speaks as a real person");
  expect(provider.voices).toHaveLength(4);
});

test("a dear model for the check moves the high end of the price, and hardly the low one", async () => {
  const projectId = (await ana("POST", "/api/projects", { name: "Checks" })).body.id;
  const price = async () =>
    (await ana("POST", "/api/runs/estimate", { projectId, brief: "Rivers", durationMs: 600_000 }))
      .body;
  const { config } = world.services;
  const before = await price();
  config.GEMINI_API_KEY = "test-key";
  const after = await price();
  config.GEMINI_API_KEY = undefined;
  expect(after.lowUsd).toBe(before.lowUsd);
  expect(after.highUsd).toBeGreaterThan(before.highUsd);
  expect(after.highUsd - before.highUsd).toBeLessThan(0.05);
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
  provider.picture = () => Response.json({ detail: "content_policy_violation" }, { status: 422 });
  const { projectId, runId } = await start({ media: "images" });
  const run = await reach(runId, "succeeded");
  expect(titles(await project(projectId))[0]).toBe("Bend in s01");
  expect(run.message).toContain(
    "1 scene uses motion graphics because the picture could not be made",
  );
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
            templates: [["title", "travel", "number", "quote", "compare"][i % 5]],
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
  const { projectId, runId } = await start({ justMakeIt: false });
  const { plan, spentUsd } = await reach(runId, "review");
  await ana("POST", `/api/runs/${runId}/resume`, {
    version: plan.version,
    budgetUsd: spentUsd + 0.0001,
  });
  const run = await reach(runId, "paused");
  expect(run.message).toContain("Stopped at the budget of $");
  expect(run.pausedBy).toBe("run_limit");
  expect(count("artist")).toBe(0);
  const bob = await world.signUp("bob");
  const requests: [string, string, unknown][] = [
    ["POST", "/api/runs", { projectId, brief: "Mine now" }],
    ["PUT", `/api/runs/${runId}/plan`, { version: 1, title: "x", ...fullPlan() }],
    ["POST", `/api/runs/${runId}/scenes`, { scenes: [{ id: "s01" }] }],
  ];
  for (const [method, path, body] of requests)
    expect((await bob(method, path, body)).status, path).toBe(404);
  const rows = await world.services.database.db.select().from(usage);
  expect(rows.filter((r) => r.runId === runId)).toHaveLength(1);
});

test("a paused run says whose limit it was", async () => {
  provider.empty = true;
  const { runId } = await start();
  const run = await reach(runId, "paused");
  expect(run.pausedBy).toBe("no_credit");
  expect(run.message).toContain("balance is empty");
  provider.empty = false;
  expect((await ana("POST", `/api/runs/${runId}/resume`, {})).body.pausedBy).toBeNull();
  await reach(runId, "succeeded");
});

const fullPlan = () => {
  const { bible, chapters } = script(1);
  const scenes = chapters[0]!.scenes.map((s) => ({ ...s, id: "s01", chapter: 0 }));
  return { bible, chapters: [{ title: "Bends", goal: "Explain" }], scenes };
};

test("the lead says how a scene is spoken, and no word of that is on the screen", async () => {
  replies.lead = () => script(4, [{}, { feeling: "sad", pause: 0.5 }, { feeling: "sadd" }]);
  const { runId, projectId } = await start({ voice: undefined });
  const { plan } = await reach(runId, "succeeded");
  const said = plan.scenes.map((s: { narration: string }) => s.narration) as string[];
  // A feeling that there is not counts as none.
  expect(provider.voices.toSorted()).toEqual(
    [said[0], `[sad] ${said[1]}`, said[2], said[3]].toSorted(),
  );
  const { doc } = await project(projectId);
  expect(JSON.stringify(doc.tracks)).not.toContain("[sad");
});
