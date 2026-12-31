import { type Plan, WORDS_PER_MINUTE } from "@picassio/server/plan";
import { expect, test } from "vitest";
import { FIRST, limitOf, toRequest, withOffered } from "../src/runs/brief.ts";
import { applyJob, applyRun, type RunEvent, runTitle, sceneState } from "../src/runs/live.ts";
import {
  isRewritten,
  moveScene,
  planMs,
  removeScene,
  restoreScene,
  type Scene,
  sayInstead,
  sceneMs,
} from "../src/runs/plan.ts";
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

test("the run is read again when steps were added, an event was missed, a plan is ready, or it ended", () => {
  const before = run(task("a", "succeeded"), task("b", "pending"));
  expect(applyRun(before, event({ total: 3 })).complete).toBe(false);
  expect(applyRun(before, event({ done: 2 })).complete).toBe(false);
  expect(applyRun(before, event({ status: "review" })).complete).toBe(false);
  expect(applyRun(before, event({ status: "succeeded" })).complete).toBe(false);
  expect(applyRun(before, event({ status: "failed" })).complete).toBe(false);
});

test("a scene is made step by step, and done when it is on the timeline", () => {
  const made = [task("a", "succeeded", ["s01", "s02"]), task("b", "pending", ["s02"])];
  const assemble = (status: Task["status"]) => ({ ...task("assemble", status), kind: "assemble" });
  const update = (status: Task["status"]) => ({ ...task("u", status, ["s01"]), kind: "update" });
  const drawing = run(...made, assemble("pending") as Task);
  expect(sceneState(drawing, "s01").state).toBe("ready");
  expect(sceneState(drawing, "s02").state).toBe("waiting");
  expect(sceneState(drawing, "s03").state).toBe("waiting");
  expect(sceneState(run(...made, assemble("succeeded") as Task), "s01").state).toBe("done");
  const again = run(...made, assemble("succeeded") as Task, update("pending") as Task);
  expect(sceneState(again, "s01").state).toBe("ready");
  expect(sceneState(run(task("a", "failed", ["s01"])), "s01").state).toBe("failed");
});

test("a pause is read again for its reason, and then named by whose limit it was", () => {
  const before = run(task("a", "succeeded"), task("b", "pending"));
  const { run: paused, complete } = applyRun(before, event({ status: "paused" }));
  expect(complete).toBe(false);
  expect(runTitle(paused)).toBe("Paused");
  expect(runTitle({ ...paused, pausedBy: "no_credit" })).toBe(
    "Your balance at a provider is empty",
  );
  const stopped = { ...paused, pausedBy: "run_limit" as const };
  expect(runTitle(stopped)).toBe("Stopped at your spending limit");
  expect(applyRun(stopped, event({})).run.pausedBy).toBeNull();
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

test("a removed scene comes back to its place, once", () => {
  const without = removeScene(plan, "s02");
  const back = restoreScene(without, plan.scenes[1]!, 1);
  expect(back).toEqual(plan);
  expect(restoreScene(back, plan.scenes[1]!, 1)).toBe(back);
  const short = { ...plan, scenes: plan.scenes.slice(0, 1) };
  expect(restoreScene(short, plan.scenes[2]!, 2).scenes.map((s) => s.id)).toEqual(["s01", "s03"]);
});

test("a script with one scene left as it was is changed, one without is rewritten", () => {
  const said = (...words: string[]) =>
    ({ scenes: words.map((w, i) => scene(`s0${i + 1}`, 0, w)) }) as Plan;
  expect(isRewritten(said("one", "two"), said("one", "three"))).toBe(false);
  expect(isRewritten(said("one", "two"), said("three", "four"))).toBe(true);
});

test("a scene lasts as long as its words take to say", () => {
  expect(sceneMs({ narration: "word ".repeat(WORDS_PER_MINUTE) })).toBe(60_350);
  // A figure takes as long as its words, as on the server.
  expect(sceneMs({ narration: "$17,300" })).toBe(sceneMs({ narration: "one two three four five" }));
  expect(planMs(plan)).toBe(3 * sceneMs(plan.scenes[0]!));
  const shot = { leastMs: 4200 } as Scene["shot"];
  expect(sceneMs({ narration: "", shot })).toBe(4200);
});

test("other words in a shot stay with who says them", () => {
  const says = [
    { who: "boaster", words: "Look at me." },
    { who: "friend", words: "Why?" },
  ];
  const shot = { says } as Scene["shot"];
  const before = { ...plan, scenes: [{ ...plan.scenes[0]!, shot }] };
  const { id } = before.scenes[0]!;
  const after = sayInstead(before, id, 1, "friend", "No.");
  expect(after.scenes[0]!.shot!.says).toEqual([says[0], { who: "friend", words: "No." }]);
  expect(after.scenes[0]!.narration).toBe("Look at me. No.");
  const one = sayInstead(after, id, 0, "boaster", "");
  expect(one.scenes[0]!.narration).toBe("No.");
  // Another window took the first line out, so somebody else speaks there now.
  expect(sayInstead(one, id, 0, "boaster", "Hey!")).toBe(one);
  const silent = sayInstead(one, id, 0, "friend", "");
  expect(silent.scenes[0]!.shot!.says).toEqual([]);
  const again = sayInstead(silent, id, 0, "friend", "Yes.");
  expect(again.scenes[0]!.shot!.says).toEqual([{ who: "friend", words: "Yes." }]);
});

test("the limit follows the length until the person sets one, and is always sent", () => {
  expect(limitOf(FIRST)).toBe(2);
  expect(limitOf({ ...FIRST, durationMs: 20 * 60_000 })).toBe(4);
  expect(limitOf({ ...FIRST, durationMs: 20 * 60_000, limitUsd: 1 })).toBe(1);
  const request = toRequest({ ...FIRST, text: " Tea ", narrator: false, captions: false }, "prj_1");
  expect(request).toMatchObject({ brief: "Tea", budgetUsd: 2, voice: "none", captions: true });
  expect(request.justMakeIt).toBe(false);
});

test("a model that was kept is dropped only when the list is there and does not have it", () => {
  const kept = { ...FIRST, mode: "single" as const, model: "local/claude-code" };
  const opus = { id: "local/claude-code/opus" };
  expect(withOffered(kept, [])).toBe(kept);
  expect(toRequest(withOffered(kept, [opus]), "prj_1").models).toBeUndefined();
  const good = { ...kept, model: opus.id };
  expect(toRequest(withOffered(good, [opus]), "prj_1").models).toEqual({ lead: opus.id });
});
