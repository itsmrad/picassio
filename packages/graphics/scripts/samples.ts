import { createCanvas } from "@napi-rs/canvas";
import type { GraphicSpec, Picture } from "../src/index.ts";

/** Made-up content that shows each template at work. The first entry is on the contact sheet. */
export const SAMPLES: Record<string, (Partial<GraphicSpec> & Pick<GraphicSpec, "content">)[]> = {
  title: [
    {
      content: {
        kicker: "The long way home",
        title: "Why every river *bends*",
        subtitle: "A pebble, a fallen tree, and ten thousand years of patience",
      },
    },
  ],
  number: [
    {
      content: {
        value: 68,
        from: 41,
        suffix: "%",
        label: "of the city now lives near a park",
        context: "Twenty years ago it was fewer than half",
        source: "City survey, 2025",
      },
    },
  ],
  list: [
    {
      content: {
        heading: "Three habits of good sleepers",
        items: [
          { text: "Same bedtime, even on Sunday" },
          { text: "No bright screens after ten" },
          { text: "A room cool enough for a blanket" },
        ],
      },
    },
  ],
  lowerThird: [{ content: { name: "Mira Halvorsen", role: "Bridge engineer, North Harbour" } }],
};

const pictures = new Map<string, Picture>();

/** Stand-in photos drawn from code, so the scripts need no files. */
export function picture(id: string): Picture | null {
  const known = pictures.get(id);
  if (known) return known;
  const canvas = createCanvas(1600, 1200);
  const ctx = canvas.getContext("2d");
  const hues = { street: 215, forest: 130, desert: 28 }[id] ?? 260;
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
