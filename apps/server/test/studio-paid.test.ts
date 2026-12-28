import { and, eq, sql } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import {
  assets as assetTable,
  jobs as jobTable,
  runs as runTable,
  usage,
} from "../src/db/schema.ts";
import { until } from "./helpers.ts";
import { clipsOf, good, idsIn, script, studioWorld, titles } from "./studio-world.ts";

/** Nothing is paid for twice, and nothing is paid for that changes nothing. */

const world = studioWorld();
const { ana, count, get, project, provider, reach, replies, start } = world;

const resume = (runId: string, body = {}) => ana("POST", `/api/runs/${runId}/resume`, body);
const spoken = { voice: undefined };
const stateOf = async (runId: string, key: string) =>
  (await get(runId)).tasks.find((t: { key: string }) => t.key === key);
const db = () => world.services.database.db;
const booked = async (runId: string, purpose: string) =>
  db()
    .select()
    .from(usage)
    .where(and(eq(usage.runId, runId), eq(usage.purpose, purpose)));
/** What another server finds when the one that had this job is gone. */
const loseWorker = async (jobId: string) =>
  db()
    .update(jobTable)
    .set({ workerId: "gone", leaseUntil: new Date(0) })
    .where(eq(jobTable.id, jobId));
/** Holds the answer to every voice until `open` is called. */
function slowVoices() {
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  provider.voice = async (text) => {
    await gate;
    return provider.say(text);
  };
  return open;
}

test("voices that were on their way when the run was stopped are used when it goes on", async () => {
  const open = slowVoices();
  const { projectId, runId } = await start(spoken);
  await until(async () => provider.voices.length === 2);
  expect((await ana("POST", `/api/runs/${runId}/cancel`)).body.status).toBe("cancelled");
  expect((await resume(runId)).status).toBe(200);
  open();
  await reach(runId, "succeeded");
  expect(provider.voices).toHaveLength(4);
  const calls = await booked(runId, "voice");
  expect(calls.map((c) => c.status)).toEqual(["spent", "spent", "spent", "spent"]);
  expect(clipsOf(await project(projectId), "voice")).toHaveLength(4);
});

test("a step that is stopped just before it orders does not order beside the one that takes over", async () => {
  const { spending } = world.services;
  const reserve = spending.reserve.bind(spending);
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let held = false;
  // The first voice has set its money aside, and its file is not written down yet.
  const slow = vi.spyOn(spending, "reserve").mockImplementation(async (context, call) => {
    const money = await reserve(context, call);
    if (context.purpose === "voice" && !held) {
      held = true;
      await gate;
    }
    return money;
  });
  try {
    const { runId } = await start({ ...spoken, maxParallel: 1 });
    await until(async () => held);
    const { jobId } = await stateOf(runId, "voice:s01");
    await ana("POST", `/api/runs/${runId}/cancel`);
    expect((await resume(runId)).status).toBe(200);
    await until(async () => provider.voices.length === 1);
    open();
    await until(async () => {
      const [job] = await db().select().from(jobTable).where(eq(jobTable.id, jobId));
      return job!.status === "cancelled";
    });
    await reach(runId, "succeeded");
    expect(new Set(provider.voices).size).toBe(4);
    expect(provider.voices).toHaveLength(4);
    expect((await booked(runId, "voice")).map((c) => c.status)).toEqual(Array(4).fill("spent"));
  } finally {
    open();
    slow.mockRestore();
  }
}, 30_000);

test("a voice whose worker was lost is waited for, not ordered again", async () => {
  const open = slowVoices();
  const { runId } = await start(spoken);
  await until(async () => provider.voices.length === 2);
  const { jobId } = await stateOf(runId, "voice:s01");
  await loseWorker(jobId);
  await until(async () => (await stateOf(runId, "voice:s01")).attempts === 2, 15_000);
  open();
  await reach(runId, "succeeded");
  expect(provider.voices).toHaveLength(4);
}, 30_000);

test("a sound that cannot be read is paid for once, until the person asks again", async () => {
  provider.voice = async (text) =>
    Response.json({
      ...((await (await provider.say(text)).json()) as object),
      audio_base64: Buffer.from("not a sound").toString("base64"),
    });
  const { runId } = await start(spoken);
  const run = await reach(runId, "failed");
  expect(run.message).toContain("Voice, scene 1");
  expect(new Set(provider.voices).size).toBe(provider.voices.length);
  const before = provider.voices.length;
  provider.voice = provider.say;
  await resume(runId);
  await reach(runId, "succeeded");
  expect(provider.voices).toHaveLength(before + 4);
}, 30_000);

test("a voice that was cut off is not sent again by itself", async () => {
  provider.voice = () => Promise.reject(new TypeError("fetch failed"));
  const { runId } = await start(spoken);
  const run = await reach(runId, "failed");
  expect(run.message).toContain("did not answer");
  expect(new Set(provider.voices).size).toBe(provider.voices.length);
  const calls = await booked(runId, "voice");
  expect(calls.map((c) => c.status)).toEqual(calls.map(() => "unknown"));
  provider.voice = provider.say;
  await resume(runId);
  await reach(runId, "succeeded");
}, 30_000);

const picturesFor = (...ids: string[]) => {
  replies.lead = () =>
    script(
      4,
      ["s01", "s02", "s03", "s04"].map((id) => (ids.includes(id) ? { picture: "image" } : {})),
    );
  replies.artist = (_, request) => ({
    scenes: idsIn(request).map((id) => ({ ...good(id), prompt: `A river in ${id}` })),
  });
};

test("an empty balance for pictures pauses the run instead of leaving the picture out", async () => {
  picturesFor("s01");
  const { projectId, runId } = await start({ media: "images" });
  const run = await reach(runId, "paused");
  expect(run.pausedBy).toBe("no_credit");
  provider.picture = provider.paint;
  await resume(runId);
  await reach(runId, "succeeded");
  expect(titles(await project(projectId))[0]).toBe("image");
  expect(provider.pictures).toBe(1);
});

/** The server is stopped as for an update, and another one goes on with its work. */
async function restart(meanwhile: () => void) {
  const { jobs } = world.services;
  const stopped = jobs.stop();
  meanwhile();
  await stopped;
  Object.assign(jobs, { closing: false });
  await jobs.start(4);
}

test("a voice that was cut off while the server restarted is not sent again by itself", async () => {
  let cut = () => {};
  provider.voice = () =>
    new Promise((_, no) => {
      cut = () => no(new TypeError("fetch failed"));
    });
  const { runId } = await start({ ...spoken, maxParallel: 1 });
  await until(async () => provider.voices.length === 1);
  await restart(cut);
  const run = await reach(runId, "failed");
  expect(run.message).toContain("Voice, scene 1");
  expect(provider.voices).toHaveLength(1);
  expect((await booked(runId, "voice")).map((c) => c.status)).toEqual(["unknown"]);
  provider.voice = provider.say;
  await resume(runId);
  await reach(runId, "succeeded");
  expect(provider.voices).toHaveLength(5);
}, 40_000);

test("continuing a run asks for one more order, and a restart after it for none", async () => {
  let cut = () => {};
  provider.voice = () =>
    new Promise((_, no) => {
      cut = () => no(new TypeError("fetch failed"));
    });
  const { runId } = await start({ ...spoken, maxParallel: 1 });
  await until(async () => provider.voices.length === 1);
  await ana("POST", `/api/runs/${runId}/cancel`);
  const look = vi.spyOn(world.services.generate, "pickUp");
  await resume(runId);
  await until(async () => look.mock.calls.length === 1);
  look.mockRestore();
  await restart(cut);
  await reach(runId, "failed");
  expect(provider.voices).toHaveLength(1);
}, 40_000);

test("a picture that was cut off while the server restarted is not ordered again", async () => {
  picturesFor("s01");
  let orders = 0;
  let cut = () => {};
  provider.picture = () =>
    new Promise((_, no) => {
      orders++;
      cut = () => no(new TypeError("fetch failed"));
    });
  const { projectId, runId } = await start({ media: "images" });
  await until(async () => orders === 1);
  await restart(cut);
  await reach(runId, "succeeded");
  expect(orders).toBe(1);
  expect(titles(await project(projectId))[0]).toBe("Bend in s01");
  expect((await booked(runId, "image")).map((c) => c.status)).toEqual(["unknown"]);
}, 40_000);

test("doing one voice again before the video is put together pays for that one", async () => {
  let refuse = true;
  replies.artist = (_, request) => {
    if (refuse) throw new TypeError("fetch failed");
    return { scenes: idsIn(request).map((id) => good(id)) };
  };
  const { runId } = await start(spoken);
  // All four: the third can still be waiting for its first order when the fourth is done.
  await until(async () => {
    const { tasks } = await get(runId);
    const said = tasks.filter(
      (t: { kind: string; status: string }) => t.kind === "voice" && t.status === "succeeded",
    );
    return said.length === 4;
  });
  await ana("POST", `/api/runs/${runId}/cancel`);
  refuse = false;
  provider.voices.length = 0;
  expect((await ana("POST", `/api/runs/${runId}/redo`, { tasks: ["voice:s01"] })).status).toBe(200);
  await reach(runId, "succeeded");
  expect(provider.voices).toHaveLength(1);
}, 40_000);

/** The request is on its way for good: the server that waited for the answer is gone. */
const never = () => new Promise<Response>(() => {});

// Ten minutes ago, or refused at a moment that was not written down.
const LONG_AGO = [{ at: new Date(Date.now() - 600_000).toISOString() }, {}];
test.each(LONG_AGO)(
  "a voice whose server died is given up in the end: %o",
  async (sent) => {
    provider.voice = never;
    const { runId } = await start({ ...spoken, maxParallel: 1 });
    await until(async () => provider.voices.length === 1);
    const { jobId } = await stateOf(runId, "voice:s01");
    const { output } = (await ana("GET", `/api/runs/${runId}/tasks/voice:s01`)).body;
    const made = eq(assetTable.id, output.made);
    await loseWorker(jobId);
    await until(async () => (await stateOf(runId, "voice:s01")).attempts === 2, 15_000);
    await db()
      .update(assetTable)
      .set({
        generation: sql`jsonb_set(${assetTable.generation}, '{sent}', ${JSON.stringify(sent)}::jsonb)`,
      })
      .where(made);
    const run = await reach(runId, "failed");
    expect(run.message).toContain("The server stopped while making this");
    expect(provider.voices).toHaveLength(1);
    provider.voice = provider.say;
    await resume(runId);
    await reach(runId, "succeeded");
    expect(provider.voices).toHaveLength(5);
  },
  40_000,
);

test("a file is saved together with the job that reads it, or not at all", async () => {
  const spy = vi
    .spyOn(world.services.assets, "ingest")
    .mockRejectedValueOnce(new Error("The server stopped."));
  const { runId } = await start({ ...spoken, maxParallel: 1 });
  await reach(runId, "failed");
  spy.mockRestore();
  const { output } = (await ana("GET", `/api/runs/${runId}/tasks/voice:s01`)).body;
  const [made] = await db().select().from(assetTable).where(eq(assetTable.id, output.made));
  expect(made).toMatchObject({ status: "failed", sizeBytes: 0 });
  await resume(runId);
  await reach(runId, "succeeded");
}, 30_000);

test("a picture whose server died is fetched, not ordered again", async () => {
  picturesFor("s01");
  let died = false;
  provider.picture = (url) => {
    if (!url.endsWith("/status") || died) return provider.paint(url);
    died = true;
    return never();
  };
  const { projectId, runId } = await start({ media: "images" });
  await until(async () => died);
  await loseWorker((await stateOf(runId, "picture:s01")).jobId);
  await reach(runId, "succeeded");
  expect(titles(await project(projectId))[0]).toBe("image");
  expect(provider.pictures).toBe(1);
  expect((await booked(runId, "image")).map((c) => c.status)).toEqual(["spent"]);
}, 40_000);

test("making a scene again also makes its picture again", async () => {
  picturesFor("s01");
  provider.picture = provider.paint;
  const { projectId, runId } = await start({ media: "images" });
  await reach(runId, "succeeded");
  const pictureIn = async () =>
    (clipsOf(await project(projectId), "main")[0] as { assetId: string }).assetId;
  const before = await pictureIn();
  const again = (scene: object) => ana("POST", `/api/runs/${runId}/scenes`, { scenes: [scene] });
  expect((await again({ id: "s01", note: "At dusk" })).status).toBe(200);
  await reach(runId, "succeeded");
  const dusk = await pictureIn();
  expect(dusk).not.toBe(before);
  expect(provider.pictures).toBe(2);
  // One that cannot be made leaves the one that is there.
  provider.picture = () =>
    Response.json({ detail: [{ msg: "content_policy_violation", type: "x" }] }, { status: 422 });
  await again({ id: "s01", note: "At night" });
  const run = await reach(runId, "succeeded");
  expect(await pictureIn()).toBe(dusk);
  expect(run.message).toContain("refused");
  // Other words do not need another picture.
  provider.picture = provider.paint;
  await again({ id: "s01", narration: "Rivers never run straight." });
  await reach(runId, "succeeded");
  expect(provider.pictures).toBe(2);
});

/** Runs `first` in place of the next commit. It gets the real one, and the job that asked for it. */
async function atNextCommit(
  first: (commit: () => Promise<unknown>, jobId: string, projectId: string) => Promise<unknown>,
  during: () => Promise<void>,
) {
  const { projects } = world.services;
  const commit = projects.commit.bind(projects);
  const spy = vi.spyOn(projects, "commit").mockImplementationOnce(async (input) => {
    const mine = and(eq(jobTable.projectId, input.projectId), eq(jobTable.status, "running"));
    const [job] = await db().select().from(jobTable).where(mine);
    return (await first(() => commit(input), job!.id, input.projectId)) as never;
  });
  try {
    await during();
  } finally {
    spy.mockRestore();
  }
}

test.each(["before", "after"])(
  "a worker that is lost right %s it saves the project leaves one edit",
  async (when) => {
    let projectId = "";
    let runId = "";
    const lose = (reached: number) => async (commit: () => Promise<unknown>, jobId: string) => {
      if (when === "after") await commit();
      await loseWorker(jobId);
      if (when === "after") throw new Error("The server stopped.");
      // The first worker wakes up when the second has done it.
      await until(async () => (await project(projectId)).revision === reached);
      return commit();
    };
    await atNextCommit(lose(1), async () => {
      ({ projectId, runId } = await start());
      await reach(runId, "succeeded");
    });
    const made = await project(projectId);
    expect([made.revision, clipsOf(made, "main").length]).toEqual([1, 4]);
    replies.artist = () => ({ scenes: [{ ...good("s03"), content: { title: "New sand" } }] });
    await atNextCommit(lose(2), async () => {
      await ana("POST", `/api/runs/${runId}/scenes`, { scenes: [{ id: "s03" }] });
      await reach(runId, "succeeded");
    });
    const changed = await project(projectId);
    expect(changed.revision).toBe(2);
    expect(titles(changed)[2]).toBe("New sand");
  },
  40_000,
);

test("a budget that ends after some scenes keeps them, and a higher one makes the rest", async () => {
  let runId = "";
  provider.voice = async (text) => {
    // The budget is used up while the first two are made.
    if (provider.voices.length === 2)
      await db().update(runTable).set({ budgetUsd: 0.0001 }).where(eq(runTable.id, runId));
    return provider.say(text);
  };
  const made = await start({ ...spoken, justMakeIt: false });
  runId = made.runId;
  const { plan } = await reach(runId, "review");
  await resume(runId, { version: plan.version });
  const run = await reach(runId, "paused");
  expect(run.pausedBy).toBe("run_limit");
  expect(provider.voices).toHaveLength(2);
  expect((await project(made.projectId)).revision).toBe(0);
  expect((await resume(runId, {})).body.error.code).toBe("budget_too_low");
  await resume(runId, { budgetUsd: 2 });
  await reach(runId, "succeeded");
  expect(provider.voices).toHaveLength(4);
  expect(count("lead")).toBe(1);
  expect(clipsOf(await project(made.projectId), "voice")).toHaveLength(4);
});

test("one person makes three videos at a time", async () => {
  const open = slowVoices();
  const runs = [await start(spoken), await start(spoken), await start(spoken)];
  const { projectId } = runs[0]!;
  const request = { projectId, brief: "Why rivers bend", durationMs: 22_000 };
  const fourth = await ana("POST", "/api/runs", request);
  expect(fourth.status).toBe(429);
  expect(fourth.body.error.message).toContain("three videos");
  // Nobody else has to wait for them.
  const bob = await world.signUp("bob");
  const his = (await bob("POST", "/api/projects", { name: "His" })).body.id;
  expect((await bob("POST", "/api/runs", { ...request, projectId: his })).status).toBe(201);
  const stopped = runs[0]!.runId;
  await ana("POST", `/api/runs/${stopped}/cancel`);
  const next = await start(spoken);
  expect((await resume(stopped)).status).toBe(429);
  open();
  for (const { runId } of [runs[1]!, runs[2]!, next]) await reach(runId, "succeeded");
  expect((await resume(stopped)).status).toBe(200);
  await reach(stopped, "succeeded");
}, 40_000);
