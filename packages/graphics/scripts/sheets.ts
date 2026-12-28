/**
 * Renders contact sheets and short films so a person can judge the graphics.
 *   npm run sheets -- [template,...] [--theme a,b] [--film] [--out folder]
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createCanvas } from "@napi-rs/canvas";
import { registerFonts } from "@picassio/render/node";
import {
  drawGraphic,
  EDITION,
  type GraphicSpec,
  parseGraphic,
  TEMPLATES,
  THEMES,
} from "../src/index.ts";
import { picture, SAMPLES } from "./samples.ts";

registerFonts();
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    theme: { type: "string" },
    variant: { type: "string" },
    ground: { type: "string" },
    shape: { type: "string", default: "wide,tall,square" },
    at: { type: "string", default: "0.06,0.3,0.6,0.9" },
    film: { type: "boolean" },
    out: { type: "string", default: "/tmp/picassio-graphics" },
    scale: { type: "string", default: "0.33" },
  },
});
const SHAPES = { wide: [1920, 1080], tall: [1080, 1920], square: [1080, 1080] } as const;
const ids = positionals.length ? positionals.flatMap((p) => p.split(",")) : Object.keys(TEMPLATES);
const themes = values.theme?.split(",") ?? Object.keys(THEMES);
const moments = values.at.split(",").map(Number);
const shapes = values.shape.split(",") as (keyof typeof SHAPES)[];
mkdirSync(values.out, { recursive: true });

for (const id of ids) {
  const variants = values.variant?.split(",") ?? Object.keys(TEMPLATES[id]!.variants);
  const specs = variants.flatMap((variant, v) =>
    // A sample made for one variant is shown there, and the example everywhere else.
    (SAMPLES[id] ?? [])
      .filter((sample, i, all) =>
        all.some((other) => other.variant === variant) ? sample.variant === variant : i === 0,
      )
      .map(
        (sample, i): GraphicSpec => ({
          template: id,
          variant,
          theme: themes[(ids.indexOf(id) + v + i) % themes.length]!,
          ground: values.ground as GraphicSpec["ground"],
          seed: v + i,
          edition: EDITION,
          ...sample,
        }),
      ),
  );
  for (const spec of specs) {
    const parsed = parseGraphic(JSON.parse(JSON.stringify(spec)));
    if (!parsed.ok) throw new Error(`${id}: ${parsed.problems.join("; ")}`);
  }
  if (values.film) for (const spec of specs) for (const shape of shapes) await film(spec, shape);
  else sheet(id, specs);
}

function length(spec: GraphicSpec) {
  return Math.round(TEMPLATES[spec.template]!.idealMs(spec.content));
}

function sheet(id: string, specs: GraphicSpec[]) {
  const scale = Number(values.scale);
  const tallest = Math.max(...shapes.map((s) => SHAPES[s][1])) * scale;
  const rowWidth = shapes.reduce((sum, s) => sum + moments.length * (SHAPES[s][0] * scale + 6), 0);
  const canvas = createCanvas(Math.ceil(rowWidth), Math.ceil(specs.length * (tallest + 6)));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#777";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  specs.forEach((spec, row) => {
    let x = 0;
    for (const shape of shapes)
      for (const moment of moments) {
        const [width, height] = SHAPES[shape];
        const frame = createCanvas(width, height);
        const durationMs = length(spec);
        paint(frame.getContext("2d"), spec, moment * durationMs, durationMs, width, height);
        ctx.drawImage(frame, x, row * (tallest + 6), width * scale, height * scale);
        x += width * scale + 6;
      }
  });
  const path = join(values.out, `${id}.jpg`);
  writeFileSync(path, canvas.toBuffer("image/jpeg", 88));
  console.log(path);
}

function paint(
  ctx: unknown,
  spec: GraphicSpec,
  localMs: number,
  durationMs: number,
  width: number,
  height: number,
) {
  const context = ctx as CanvasRenderingContext2D;
  if (spec.ground === "none" || spec.template === "lowerThird") {
    // Something like footage behind transparent graphics.
    context.drawImage(picture("street")!.source, 0, 0, width, height);
  }
  drawGraphic(context, spec, { localMs, durationMs, width, height, image: picture });
}

function film(spec: GraphicSpec, shape: keyof typeof SHAPES): Promise<void> {
  const [width, height] = SHAPES[shape];
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const fps = 30;
  const durationMs = length(spec);
  const path = join(values.out, `${spec.template}-${spec.variant}-${shape}.mp4`);
  const ffmpeg = spawn(
    process.env.FFMPEG ?? "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      `${width}x${height}`,
      "-r",
      `${fps}`,
      "-i",
      "-",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "20",
      path,
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const done = new Promise<void>((resolve, reject) =>
    ffmpeg.on("close", (code) => (code ? reject(new Error(`ffmpeg ${code}`)) : resolve())),
  );
  return (async () => {
    for (let i = 0; i < (durationMs / 1000) * fps; i++) {
      paint(ctx, spec, (i * 1000) / fps, durationMs, width, height);
      if (!ffmpeg.stdin.write(Buffer.from(canvas.data())))
        await new Promise((resolve) => ffmpeg.stdin.once("drain", resolve));
    }
    ffmpeg.stdin.end();
    await done;
    console.log(path);
  })();
}
