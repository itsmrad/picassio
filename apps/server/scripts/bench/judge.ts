import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { LANGUAGE_MODELS } from "../../src/ai/catalog.ts";
import { usage, user } from "../../src/db/schema.ts";
import { loadConfig } from "../../src/env.ts";
import { createServices } from "../../src/services.ts";
import { ask } from "../../src/studio/ask.ts";
import type { Plan } from "../../src/studio/plan.ts";
import { BRIEFS } from "./briefs.ts";

/**
 * Compares videos of the same brief, two at a time, without telling the judge how they were made.
 * Every pair is judged twice, with the order changed, because judges favour a position.
 *   tsx scripts/bench/judge.ts <folder> <round> <brief,brief> [way]...
 * It spends real money: about $0.05 for each comparison of short videos.
 */

/** Every way is compared with this one, which is what `auto` uses for longer videos. */
const REFERENCE = "strong lead";
const OTHERS = ["one small", "one strong", "small team", "middle lead"];
/** The judge made none of the videos. */
const JUDGE = "anthropic/claude-opus-5-5";
const AT_ONCE = 4;
/** Pictures of one video, 9 scenes on each. A long video shows its start, middle, and end. */
const MOST_SHEETS = 4;

const ASPECTS = {
  brief: "does what the brief asks, and nothing that it forbids",
  truth: "names, figures, and explanations are right, in the words and on screen",
  story: "one clear thread from the first scene to the last, without repeats or gaps",
  pictures: "each picture helps to understand what is being said at that moment",
  looks: "readable, tidy, varied, and people and things that return look the same",
} as const;

const RULES = `You compare two narrated videos, A and B, made from the same brief. You get the script of each, and contact sheets with one late frame of every scene, labelled with the scene's id. The frames are drawn by code, so judge what was chosen and written, not the drawing style.

Judge each aspect by itself:
${Object.entries(ASPECTS)
  .map(([name, meaning]) => `- ${name}: ${meaning}`)
  .join("\n")}
"overall" is the video you would rather publish. Length and the number of scenes are not a merit. Say "same" when the difference would not matter to a viewer. Under "errors", list only definite mistakes: a wrong fact or figure, a broken instruction from the brief, a picture that contradicts the narration, or text that cannot be read. Start each with the scene's id.

Answer with one JSON object and nothing else:
{"reason": "two sentences", "errors": {"A": [], "B": []}, "brief": "A, B, or same", "truth": "", "story": "", "pictures": "", "looks": "", "overall": ""}`;

const Choice = z.enum(["A", "B", "same"]);
const Verdict = z.object({
  reason: z.string(),
  errors: z.object({ A: z.array(z.string()), B: z.array(z.string()) }),
  brief: Choice,
  truth: Choice,
  story: Choice,
  pictures: Choice,
  looks: Choice,
  overall: Choice,
});

const [folder, round, list, ...only] = process.argv.slice(2);
const briefs = list!.split(",");
const others = only.length ? only : OTHERS;
const root = resolve(folder!);
const strong = LANGUAGE_MODELS.find((m) => m.tier === "strong")!;
// Not offered in the app. The price is the same.
LANGUAGE_MODELS.push({ ...strong, id: JUDGE });

const services = await createServices(
  loadConfig({ ...process.env, LOG_LEVEL: "warn", DATA_DIR: join(root, `judge-${Date.now()}`) }),
);
const { ai, database } = services;
await database.db.insert(user).values({ id: "judge", name: "Judge", email: "judge@example.com" });

const folderOf = (brief: string, way: string) =>
  join(root, `${brief} ${way} ${round}`.replaceAll(" ", "-"));

function video(brief: string, way: string) {
  const at = folderOf(brief, way);
  const { plan } = JSON.parse(readFileSync(join(at, "report.json"), "utf8")) as { plan: Plan };
  const names = readdirSync(at)
    .filter((name) => name.startsWith("final-"))
    .sort();
  const step = Math.max(1, (names.length - 1) / (MOST_SHEETS - 1));
  const shown =
    names.length <= MOST_SHEETS
      ? names
      : Array.from({ length: MOST_SHEETS }, (_, i) => names[Math.round(i * step)]!);
  return {
    sheets: shown.map((name) => new Uint8Array(readFileSync(join(at, name)))),
    script: plan.scenes.map((s) => `${s.id}: ${s.narration}`).join("\n"),
  };
}

async function compare(brief: string, a: string, b: string) {
  const [A, B] = [video(brief, a), video(brief, b)];
  const { value, problems } = await ask({
    ai,
    spend: { ownerId: "judge", projectId: null, purpose: "judge" },
    model: JUDGE,
    effort: "medium",
    rules: RULES,
    images: [...A.sheets, ...B.sheets],
    request: [
      `# Brief\n${BRIEFS[brief]!.brief}`,
      `The first ${A.sheets.length} pictures are from video A, and the other ${B.sheets.length} from video B.`,
      `# Script of video A\n${A.script}`,
      `# Script of video B\n${B.script}`,
    ].join("\n\n"),
    schema: Verdict,
    maxOutputTokens: 8000,
    signal: AbortSignal.timeout(300_000),
  });
  if (!value) throw new Error(problems.join("; "));
  console.error(`${brief}: ${a} / ${b}: ${value.overall}`);
  return { ...value, about: brief, A: a, B: b };
}

const has = (brief: string, way: string) => existsSync(join(folderOf(brief, way), "report.json"));
const pairs: [string, string, string][] = briefs.flatMap((brief) =>
  others
    .filter((way) => has(brief, way) && has(brief, REFERENCE))
    .flatMap((way) => [
      [brief, REFERENCE, way] as [string, string, string],
      [brief, way, REFERENCE] as [string, string, string],
    ]),
);
const verdicts: Awaited<ReturnType<typeof compare>>[] = [];
const waiting = [...pairs];
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let pair = waiting.shift(); pair; pair = waiting.shift())
      verdicts.push(await compare(...pair));
  }),
);
const calls = await database.db.select().from(usage);
const costUsd = calls.reduce((sum, call) => sum + (call.costUsd ?? 0), 0);
writeFileSync(
  join(root, `${["judge", ...briefs, round, ...only].join("-").replaceAll(" ", "-")}.json`),
  JSON.stringify({ judge: JUDGE, costUsd, verdicts }, null, 1),
);

for (const way of others) {
  const about = verdicts.filter((v) => v.A === way || v.B === way);
  if (!about.length) continue;
  const tally = (aspect: "overall" | keyof typeof ASPECTS) => {
    const won = about.filter((v) => v[aspect] !== "same" && v[v[aspect] as "A" | "B"] === way);
    const same = about.filter((v) => v[aspect] === "same");
    return `${aspect} ${won.length}-${same.length}-${about.length - won.length - same.length}`;
  };
  const aspects = ["overall", ...Object.keys(ASPECTS)] as ("overall" | keyof typeof ASPECTS)[];
  console.log(`${way} against ${REFERENCE} (won-same-lost): ${aspects.map(tally).join(", ")}`);
}
console.log(`$${costUsd.toFixed(3)}`);
process.exit(0);
