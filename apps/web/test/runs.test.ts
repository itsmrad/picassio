import type { Plan } from "@picassio/server/plan";
import { expect, test } from "vitest";
import { FIRST, limitOf, toRequest } from "../src/runs/brief.ts";
import { applyJob, applyRun, type RunEvent, sceneState } from "../src/runs/live.ts";
import { moveScene, planMs, sceneMs } from "../src/runs/plan.ts";
import type { Run, Task } from "../src/runs/server.ts";

const task = (key: string, status: Task["status"], scenes: string[] = []) =>
  ({ key, status, scenes, jobId: `job_${key}`, progress: 0.5, message: "Drawing" }) as Task;
const run = (...tasks: Task[]) => ({ id: "run_1", status: "active", tasks }) as unknown as Run;
const event = (given: Partial<RunEvent>): RunEvent => ({
  id: "run_1",
  status: "active",
  message: null,
  budgetUsd: 2,
  spentUsd: 0.5,
  total: 2,
  done: 1,
  changed: [],
  ...given,
});

test("an event updates steps and cost, and keeps which scene a step makes", () => {
  const before = run(
    task("scene:s01", "succeeded", ["s01"]),
    task("scene:s02", "pending", ["s02"]),
  );
  const started = { ...task("scene:s02", "started"), jobId: "job_new", scenes: undefined };
  const { scenes: _, progress: __, message: ___, ...change } = started;
  const { run: after, complete } = applyRun(before, event({ changed: [change as never] }));
  expect(complete).toBe(true);
  expect(after.spentUsd).toBe(0.5);
  expect(after.tasks[1]).toMatchObject({ status: "started", scenes: ["s02"], progress: 0 });
  expect(sceneState(after, "s02").state).toBe("working");
  const later = applyJob(after, { id: "job_new", progress: 0.7, message: "Checking" });
  expect(sceneState(later, "s02").task).toMatchObject({ progress: 0.7, message: "Checking" });
});

test("the run is read again when steps were added, an event was missed, or a plan is ready", () => {
  const before = run(task("a", "succeeded"), task("b", "pending"));
  expect(applyRun(before, event({ total: 3 })).complete).toBe(false);
  expect(applyRun(before, event({ done: 2 })).complete).toBe(false);
  expect(applyRun(before, event({ status: "review" })).complete).toBe(false);
});

test("a scene is done when every step that makes it is, and failed when one failed", () => {
  const drawing = run(task("a", "succeeded", ["s01", "s02"]), task("b", "pending", ["s02"]));
  expect(sceneState(drawing, "s01").state).toBe("done");
  expect(sceneState(drawing, "s02").state).toBe("waiting");
  expect(sceneState(drawing, "s03").state).toBe("waiting");
  expect(sceneState(run(task("a", "failed", ["s01"])), "s01").state).toBe("failed");
});

const scene = (id: string, chapter: number, narration = "one two three") =>
  ({ id, chapter, narration }) as Plan["scenes"][number];
const plan = { scenes: [scene("s01", 0), scene("s02", 0), scene("s03", 1)] } as Plan;

test("a scene that moves past a chapter joins it, so chapters stay whole", () => {
  const order = (p: Plan) => p.scenes.map((s) => `${s.id}:${s.chapter}`);
  expect(order(moveScene(plan, "s02", 1))).toEqual(["s01:0", "s03:1", "s02:1"]);
  expect(order(moveScene(plan, "s03", -1))).toEqual(["s01:0", "s03:0", "s02:0"]);
  expect(moveScene(plan, "s01", -1)).toBe(plan);
});

test("a scene lasts as long as its words take to say", () => {
  expect(sceneMs({ narration: "word ".repeat(150) })).toBe(60_350);
  expect(planMs(plan)).toBe(3 * sceneMs(plan.scenes[0]!));
});

test("the limit follows the length until the person sets one, and is always sent", () => {
  expect(limitOf(FIRST)).toBe(2);
  expect(limitOf({ ...FIRST, durationMs: 20 * 60_000 })).toBe(4);
  expect(limitOf({ ...FIRST, durationMs: 20 * 60_000, limitUsd: 1 })).toBe(1);
  const request = toRequest({ ...FIRST, text: " Tea ", narrator: false, captions: false }, "prj_1");
  expect(request).toMatchObject({ brief: "Tea", budgetUsd: 2, voice: "none", captions: true });
  expect(request.justMakeIt).toBe(false);
});
