import { createCanvas } from "@napi-rs/canvas";
import { drawGraphic } from "@picassio/graphics";
import { registerFonts } from "@picassio/render/node";
import { z } from "zod";
import { type Drawn, shortestMs, type Timing } from "./artist.ts";
import { ask, type Question } from "./ask.ts";
import type { Plan } from "./plan.ts";

const COLUMNS = 3;
const ROWS = 3;
/** Scenes on one picture. More would make small text unreadable for the model. */
export const PER_SHEET = COLUMNS * ROWS;
const TILE = 480;
const LABEL = 28;

/** One picture with a late moment of each scene, when everything has appeared. */
export function contactSheet(
  drawn: Drawn[],
  timings: Map<string, Timing>,
  canvas: { width: number; height: number },
): Uint8Array {
  registerFonts();
  const scale = TILE / Math.max(canvas.width, canvas.height);
  const width = Math.round(canvas.width * scale);
  const height = Math.round(canvas.height * scale);
  const rows = Math.ceil(drawn.length / COLUMNS);
  const sheet = createCanvas(COLUMNS * width, rows * (height + LABEL));
  const ctx = sheet.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  for (const [i, { scene, graphic }] of drawn.entries()) {
    const durationMs = Math.max(timings.get(scene)!.durationMs, shortestMs(graphic));
    ctx.save();
    ctx.translate((i % COLUMNS) * width, Math.floor(i / COLUMNS) * (height + LABEL));
    ctx.fillStyle = "#000000";
    ctx.font = "bold 20px sans-serif";
    ctx.fillText(scene, 6, 21);
    ctx.translate(0, LABEL);
    ctx.scale(scale, scale);
    drawGraphic(ctx as unknown as CanvasRenderingContext2D, graphic, {
      ...canvas,
      // Just before the words leave.
      localMs: Math.max(0, durationMs - 300),
      durationMs,
    });
    ctx.restore();
  }
  return sheet.toBuffer("image/jpeg", 82);
}

const RULES = `You see a finished video for the first time, as a contact sheet: one late frame of each scene, labelled with its id, next to the script that the narrator reads. You did not make it. Find the scenes that a careful viewer would stumble over.

Report a scene only when the picture
- contradicts the narration, or shows a wrong name or figure,
- does not help to understand what is said, because it shows something else or almost nothing,
- cannot be read, or has parts that collide or run out of the frame,
- looks the same as another scene for no reason, or draws the same person or thing differently.
Do not report matters of taste. An empty list is a good answer. "change" tells the person who draws the scene what to do instead, in one sentence, using only what the script says.

Answer with one JSON object and nothing else:
{"scenes": [{"id": "", "problem": "", "change": ""}]}`;

const Found = z.object({
  scenes: z.array(
    z.object({ id: z.string(), problem: z.string().max(600), change: z.string().max(600) }),
  ),
});
export type Finding = z.infer<typeof Found>["scenes"][number];

/** Looks at the video as a viewer would. Returns the scenes to change, worst first. */
export async function review(
  question: Pick<Question<unknown>, "ai" | "spend" | "model" | "signal">,
  video: {
    plan: Plan;
    drawn: Drawn[];
    timings: Map<string, Timing>;
    canvas: { width: number; height: number };
  },
): Promise<Finding[]> {
  const { plan, drawn, timings, canvas } = video;
  const sheets: Uint8Array[] = [];
  for (let i = 0; i < drawn.length; i += PER_SHEET)
    sheets.push(contactSheet(drawn.slice(i, i + PER_SHEET), timings, canvas));
  const known = new Set(drawn.map((d) => d.scene));
  const script = plan.scenes
    .filter((s) => known.has(s.id))
    .map((s) => `${s.id}: ${s.narration}\n  Meant to show: ${s.show}`)
    .join("\n");
  const noted = drawn.flatMap((d) => d.problems.map((p) => `${d.scene}: ${p}`)).join("\n");
  const most = Math.max(2, Math.ceil(drawn.length / 5));
  const { value } = await ask({
    ...question,
    effort: "low",
    rules: RULES,
    images: sheets,
    request: [
      `# ${plan.title}\nPeople and things that return: ${JSON.stringify(plan.bible.cast)}`,
      `# Script\n${script}`,
      noted && `# Found by a program\n${noted}`,
      `Name at most ${most} scenes, the worst first.`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    schema: Found,
    maxOutputTokens: 8000,
  });
  return (value?.scenes ?? []).filter((s) => known.has(s.id)).slice(0, most);
}
