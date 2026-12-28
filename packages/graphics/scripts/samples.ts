import { createCanvas } from "@napi-rs/canvas";
import { type GraphicSpec, type Picture, TEMPLATES } from "../src/index.ts";

type Sample = Partial<GraphicSpec> & Pick<GraphicSpec, "content">;

/** Content that needs more than a template's own example, such as photos. */
const MORE: Record<string, Sample[]> = {
  sentence: [
    {
      variant: "centre",
      content: {
        lines: [
          { text: "The city _ never sleeps", image: "street" },
          { text: "It only *waits*" },
          { text: "It waits for *rain*" },
        ],
      },
    },
    {
      variant: "window",
      content: {
        lines: [{ text: "DESERT", image: "desert" }, { text: "It was a *lake* once" }],
      },
    },
  ],
  quote: [
    {
      variant: "portrait",
      content: {
        quote: "We did not cross the desert. We learned to *live in it*, one well at a time.",
        who: "Salma Idrissi",
        role: "Guide and mapmaker",
        image: "desert",
      },
    },
  ],
  post: [
    {
      variant: "card",
      content: {
        name: "Tomas Vik",
        handle: "@tomasbakes",
        text: "Day 41 of the sourdough. It has a name now. It has *opinions*.",
        image: "street",
        likes: 18400,
        comments: 962,
        date: "3 March",
      },
    },
  ],
  timeline: [
    {
      variant: "journey",
      content: {
        heading: "One forest, three lives",
        events: [
          { when: "1890", text: "The first saw mill opens", image: "forest" },
          { when: "1954", text: "The last tall tree falls", image: "desert" },
          { when: "2021", text: "The town plants it again", image: "street" },
        ],
      },
    },
  ],
};

/** What the contact sheets and the tests draw for each template: its own example first. */
export const SAMPLES: Record<string, Sample[]> = Object.fromEntries(
  Object.values(TEMPLATES).map((t) => [
    t.id,
    [{ content: t.example as Record<string, unknown> }, ...(MORE[t.id] ?? [])],
  ]),
);

const pictures = new Map<string, Picture>();

/** Stand-in photos drawn from code, so the scripts need no files. */
export function picture(id: string): Picture | null {
  const known = pictures.get(id);
  if (known) return known;
  const canvas = createCanvas(1600, 1200);
  const ctx = canvas.getContext("2d");
  const hues = { street: 215, forest: 130, desert: 28 }[id] ?? 200;
  const sky = ctx.createLinearGradient(0, 0, 0, 1200);
  sky.addColorStop(0, `hsl(${hues} 45% 62%)`);
  sky.addColorStop(1, `hsl(${hues + 25} 40% 38%)`);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1600, 1200);
  for (let i = 0; i < 26; i++) {
    const height = 200 + ((i * 97) % 480);
    ctx.fillStyle = `hsl(${hues + ((i * 13) % 30)} 28% ${18 + ((i * 7) % 26)}%)`;
    ctx.fillRect((i * 113) % 1560, 1200 - height, 150, height);
  }
  const made = { source: canvas as unknown as CanvasImageSource, width: 1600, height: 1200 };
  pictures.set(id, made);
  return made;
}
