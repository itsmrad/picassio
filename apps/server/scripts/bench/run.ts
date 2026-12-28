import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { projectDurationMs } from "@picassio/core";
import { runs as runRows, usage, user } from "../../src/db/schema.ts";
import { loadConfig } from "../../src/env.ts";
import { createServices } from "../../src/services.ts";
import type { Drawn } from "../../src/studio/artist.ts";
import { timingOf, type Voiced } from "../../src/studio/assemble.ts";
import { countWords, Plan, StudioRequest, wordsFor } from "../../src/studio/plan.ts";
import { contactSheet, PER_SHEET } from "../../src/studio/reviewer.ts";
import { BRIEFS } from "./briefs.ts";

/**
 * Makes one video the way a person would, and writes down what it took.
 *   tsx scripts/bench/run.ts <folder> <way> <brief> [round]
 * It spends real money: at most the run's budget.
 */

const OPUS = "anthropic/claude-opus-5-6";
const SONNET = "anthropic/claude-sonnet-5-6";
const HAIKU = "anthropic/claude-haiku-5-5";

const WAYS: Record<string, object> = {
  "one small": { mode: "single", models: { lead: HAIKU } },
  "one strong": { mode: "single", models: { lead: OPUS } },
  "small team": { mode: "team", models: { lead: HAIKU, scenes: HAIKU, reviewer: HAIKU } },
  "strong lead": { mode: "team", models: { lead: OPUS, scenes: HAIKU, reviewer: SONNET } },
  "strong lead in turn": {
    mode: "team",
    models: { lead: OPUS, scenes: HAIKU, reviewer: SONNET },
    maxParallel: 1,
  },
  "middle lead": { mode: "team", models: { lead: SONNET, scenes: HAIKU, reviewer: SONNET } },
};

const [folder, way, name, round = "1"] = process.argv.slice(2);
const { brief, seconds } = BRIEFS[name!]!;
const out = resolve(folder!, `${name} ${way} ${round}`.replaceAll(" ", "-"));
mkdirSync(out, { recursive: true });
const env = { ...process.env, LOG_LEVEL: "warn", DATA_DIR: join(out, "data") };
const services = await createServices(loadConfig(env));
const { database, jobs, projects, runs, studio } = services;
const { db } = database;
const ownerId = "bench";
await db.insert(user).values({ id: ownerId, name: "Bench", email: "bench@example.com" });
runs.start();
await jobs.start(4);
const { id: projectId } = await projects.create(ownerId, name!);
// Without a voice the length follows from the words, so that all ways are timed the same.
const asked = { projectId, brief, durationMs: seconds * 1000, justMakeIt: true, voice: "none" };
const request = StudioRequest.parse({ ...asked, ...WAYS[way!] });

const started = Date.now();
const { id } = await studio.create(ownerId, request);
let run = await runs.get(id, ownerId);
let done = 0;
while (run.status === "active") {
  await new Promise((r) => setTimeout(r, 500));
  run = await runs.get(id, ownerId);
  const now = run.tasks.filter((t) => t.status === "succeeded").length;
  if (now === done) continue;
  done = now;
  const seconds = Math.round((Date.now() - started) / 1000);
  const busy = run.tasks.filter((t) => t.status === "started").map((t) => t.key);
  console.error(`${name} ${way}: ${seconds} s, ${done}/${run.tasks.length}, now ${busy}`);
}
const wallMs = Date.now() - started;

const tasks = await Promise.all(run.tasks.map((t) => runs.task(id, ownerId, t.key)));
const took = (t: (typeof tasks)[number]) => +(t.finishedAt ?? 0) - +(t.startedAt ?? 0);
const [row] = await db.select().from(runRows);
const plan = row!.plan && Plan.parse(row!.plan);
const { doc } = await projects.get(projectId, ownerId);

const versions = tasks
  .filter((t) => t.kind === "draw" && t.output)
  .map((t) => (t.output as unknown as { drawn: Drawn[] }).drawn);
const reviewed = tasks.some((t) => t.key === "draw:review" && t.output);
const first = (reviewed ? versions.slice(0, -1) : versions).flat();
const before = new Map(first.map((d) => [d.scene, d]));
const final = new Map(before);
if (reviewed) for (const d of versions.at(-1)!) if (d.by !== "fallback") final.set(d.scene, d);

const count = (names: string[]) => {
  const found: Record<string, number> = {};
  for (const one of names) found[one] = (found[one] ?? 0) + 1;
  return found;
};
const calls = await db.select().from(usage);
const report = {
  way,
  brief: name,
  round,
  status: run.status,
  message: run.message,
  seconds,
  wallMs,
  /** How long it would take if only one thing happened at a time. */
  workMs: tasks.reduce((sum, t) => sum + took(t), 0),
  steps: tasks.map((t) => ({ key: t.key, ms: took(t), status: t.status })),
  costUsd: run.spentUsd,
  calls: calls.map(({ purpose, model, costUsd, status, units }) => ({
    ...{ purpose, model, costUsd, status },
    ...units,
  })),
  words: {
    wanted: wordsFor(seconds * 1000),
    written: plan ? plan.scenes.reduce((sum, s) => sum + countWords(s.narration), 0) : 0,
  },
  madeMs: projectDurationMs(doc),
  scenes: first.length,
  by: count(first.map((d) => d.by)),
  leftProblems: [...final.values()].flatMap((d) => d.problems.map((p) => `${d.scene}: ${p}`)),
  templates: count([...final.values()].map((d) => d.graphic.template)),
  findings: tasks.find((t) => t.kind === "review")?.output,
  tries: tasks.flatMap((t) => (t.output as { tries?: string[][] } | null)?.tries ?? []),
  plan,
};
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 1));

const voices = tasks.filter((t) => t.kind === "voice" && t.output);
const timings = new Map(
  voices.map((t) => [t.input.scene as string, timingOf(t.output as unknown as Voiced)]),
);
const save = (label: string, all: Map<string, Drawn>) => {
  const drawn = (plan ? plan.scenes : []).flatMap((scene) => all.get(scene.id) ?? []);
  for (let i = 0; i < drawn.length; i += PER_SHEET) {
    const sheet = contactSheet(drawn.slice(i, i + PER_SHEET), timings, doc.canvas);
    writeFileSync(join(out, `${label}-${String(i / PER_SHEET).padStart(2, "0")}.jpg`), sheet);
  }
};
save("final", final);
if (reviewed) save("before", before);
console.log(
  [name, way, run.status, `${(wallMs / 1000).toFixed(0)} s`, `$${run.spentUsd.toFixed(3)}`]
    .concat(`${first.length} scenes`, JSON.stringify(report.by), run.message ?? "")
    .join(" | "),
);
process.exit(run.status === "succeeded" ? 0 : 1);
