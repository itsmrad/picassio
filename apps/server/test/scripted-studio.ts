import { setTimeout } from "node:timers/promises";
import { Op } from "@picassio/core";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { runs as runRows } from "../src/db/schema.ts";
import { AppError } from "../src/errors.ts";
import { PermanentError } from "../src/jobs/queue.ts";
import type { Services } from "../src/services.ts";
import { Plan, StudioRequest } from "../src/studio/plan.ts";
import type { TaskContext } from "../src/studio/runs.ts";

/**
 * Whole videos without a model: the real runs, queue, budget, and timeline, with steps that follow
 * a script, and the routes the server does not have yet.
 * shortcut: stands in for the studio's own steps and routes, delete it when those are on main.
 */
export function scriptedStudio(services: Services) {
  const { runs, projects, spending, database } = services;
  const notes = new Map<string, string>();
  const failed = new Set<string>();

  const pay = async ({ spend }: TaskContext, usd: number) => {
    const call = { provider: "test", model: "script", paidBy: "user" as const, maxUsd: usd };
    const money = await spending.reserve(spend("scene"), call);
    await money.sent();
    await money.settle(usd, {});
  };

  runs.handle("script", async (task) => {
    await task.progress(0.5, "Writing");
    await pay(task, 0.02);
    await setTimeout(400);
    const { justMakeIt, brief } = task.run.input as StudioRequest;
    return {
      plan: planFor(brief),
      spawn: [{ key: "cast", kind: "cast", title: "Share out the scenes", needs: ["script"] }],
      ...(!justMakeIt && { review: "Read the script, then make the video." }),
    };
  });
  runs.handle("cast", async ({ run }) => {
    const { scenes } = run.plan as Plan;
    const keys = scenes.map((s) => `scene:${s.id}`);
    return {
      spawn: [
        { key: "voice", kind: "voice", title: "Record the narrator" },
        ...scenes.map((s, i) => ({
          key: `scene:${s.id}`,
          kind: "scene",
          title: `Scene ${i + 1}`,
          input: { id: s.id, startMs: i * 5000, text: s.headline },
        })),
        { key: "check", kind: "voice", title: "Watch the whole video", needs: ["voice", ...keys] },
      ],
    };
  });
  runs.handle("voice", async ({ progress }) => {
    await progress(0.4, "Listening");
    await setTimeout(300);
    return {};
  });
  runs.handle("scene", async (task) => {
    const { run } = task;
    const { id, startMs, text } = task.task.input as { id: string; startMs: number; text: string };
    await pay(task, 0.03);
    for (let i = 1; i < 5; i++) {
      await task.progress(i / 5, "Drawing the picture");
      await setTimeout(150, undefined, { signal: task.signal });
    }
    if (text.startsWith("Broken") && !failed.has(run.id)) {
      failed.add(run.id);
      throw new PermanentError("The model did not answer. Try this scene again.");
    }
    const clipId = `${run.id}_${id}_picture`;
    const { doc } = await projects.get(run.projectId, run.ownerId);
    const there = doc.tracks.some((t) => t.clips.some((c) => c.id === clipId));
    const clip = {
      type: "text",
      id: clipId,
      startMs,
      durationMs: 5000,
      text: notes.get(clipId) ?? text,
    };
    const ops = [
      ...(there ? [{ type: "clip.remove", clipIds: [clipId] }] : []),
      { type: "clip.add", trackId: "trk_overlay", clip },
    ];
    await projects.commit({
      projectId: run.projectId,
      ownerId: run.ownerId,
      author: "agent",
      label: `Scene: ${text}`,
      ops: ops.map((op) => Op.parse(op)),
    });
    return {};
  });

  const app = new Hono();
  app.onError((error, c) => {
    const { status, code } = error instanceof AppError ? error : { status: 500, code: "internal" };
    return c.json({ error: { code, message: error.message } }, status as 500);
  });
  const userId = async (headers: Headers) =>
    (await services.auth.api.getSession({ headers }))!.user.id;
  const show = async (id: string, owner: string) => {
    const run = await runs.get(id, owner);
    const tasks = run.tasks.map((t) => ({
      ...t,
      scenes: t.key.startsWith("scene:") ? [t.key.slice(6)] : [],
    }));
    return { ...run, tasks };
  };

  app.post("/estimate", async (c) => {
    const { durationMs } = StudioRequest.parse(await c.req.json());
    const minutes = durationMs / 60_000;
    return c.json({ lowUsd: 0.1 * minutes, highUsd: 0.25 * minutes, minutes: 1 + minutes });
  });
  app.post("/", async (c) => {
    const input = StudioRequest.parse(await c.req.json());
    const run = await runs.create({
      ownerId: await userId(c.req.raw.headers),
      projectId: input.projectId,
      input,
      budgetUsd: input.budgetUsd,
      maxParallel: 3,
      tasks: [{ key: "script", kind: "script", title: "Write the script" }],
      idempotencyKey: c.req.header("idempotency-key"),
    });
    return c.json(run, 201);
  });
  app.get("/:id", async (c) =>
    c.json(await show(c.req.param("id"), await userId(c.req.raw.headers))),
  );
  app.put("/:id/plan", async (c) => {
    const [id, owner] = [c.req.param("id"), await userId(c.req.raw.headers)];
    const plan = Plan.parse(await c.req.json());
    const run = await runs.get(id, owner);
    if (run.status !== "review")
      throw new AppError(409, "not_in_review", "This script is already being made.");
    if ((run.plan as Plan).version !== plan.version)
      throw new AppError(409, "changed_meanwhile", "The script was changed somewhere else.");
    const next = { ...plan, version: plan.version + 1 };
    await database.db.update(runRows).set({ plan: next }).where(eq(runRows.id, id));
    return c.json(await show(id, owner));
  });
  app.post("/:id/scenes", async (c) => {
    const [id, owner] = [c.req.param("id"), await userId(c.req.raw.headers)];
    const { scenes, budgetUsd } = (await c.req.json()) as {
      scenes: { id: string; note?: string }[];
      budgetUsd?: number;
    };
    for (const s of scenes) if (s.note) notes.set(`${id}_${s.id}_picture`, s.note);
    await runs.redo(id, owner, { tasks: scenes.map((s) => `scene:${s.id}`), budgetUsd });
    return c.json(await show(id, owner));
  });
  return app;
}

function planFor(brief: string): Plan {
  const scenes = [
    [
      "Tea was once money",
      "Long before coins reached the mountains, people paid with tea.",
      "A brick of tea next to a coin, the brick grows",
    ],
    [
      "Bricks you could spend",
      "Leaves were pressed into bricks. One brick bought a sword, and thirty bought a horse.",
      "One brick and a sword, then thirty bricks and a horse",
    ],
    [
      "Why it worked",
      "It kept for years, it was easy to split, and everyone wanted it.",
      "Three icons appear one by one",
    ],
    [
      "You can still drink it",
      "So the next time you make a cup, remember: you are drinking money.",
      "A cup with a coin that dissolves",
    ],
  ];
  return Plan.parse({
    version: 1,
    title: "When tea was money",
    bible: {
      message: "Tea was used as money for centuries.",
      audience: "Curious people",
      tone: ["warm"],
      arc: "From a surprise to a cup of tea",
      theme: "plain",
      cast: [],
      facts: [
        { text: "People paid with tea.", given: true },
        { text: "Thirty bricks bought a horse.", given: false },
      ],
      avoid: [],
      say: [],
      pace: "steady",
      music: "calm",
    },
    chapters: [{ title: "Tea", goal: "Surprise" }],
    scenes: scenes.map(([headline, narration, show], i) => ({
      id: `s0${i + 1}`,
      chapter: 0,
      headline: brief.includes("break") && i === 1 ? `Broken: ${headline}` : headline,
      narration,
      show,
      templates: ["title"],
    })),
  });
}
