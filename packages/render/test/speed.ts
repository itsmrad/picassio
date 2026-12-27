import { createCanvas } from "@napi-rs/canvas";
import { type Ctx, drawFrame } from "../src/index.ts";
import { registerFonts } from "../src/node.ts";
import { media } from "./node.ts";
import { openBrowser } from "./open-browser.ts";
import { around, SCENES } from "./scenes.ts";

/** Prints milliseconds per full-size frame, in Node and in Chromium: node test/speed.ts [part of a scene name] */
const FRAMES = 30;

function msPerFrameInNode({ doc, timeMs }: (typeof SCENES)[number]) {
  const canvas = createCanvas(doc.canvas.width, doc.canvas.height);
  const ctx = canvas.getContext("2d");
  const draw = (count: number) => {
    for (let i = 0; i < count; i++) {
      drawFrame(ctx as unknown as Ctx, doc, around(timeMs, i), media);
      ctx.getImageData(0, 0, 1, 1);
    }
  };
  draw(5);
  const start = performance.now();
  draw(FRAMES);
  return (performance.now() - start) / FRAMES;
}

registerFonts();
const browser = await openBrowser();
for (const scene of SCENES.filter((s) => s.name.includes(process.argv[2] ?? ""))) {
  const node = msPerFrameInNode(scene);
  const web = await browser.msPerFrame(scene.name, FRAMES);
  console.log(`${scene.name.padEnd(24)} node ${node.toFixed(1)} ms   browser ${web.toFixed(1)} ms`);
}
await browser.close();
