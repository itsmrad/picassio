import { writeFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { render } from "./node.ts";
import { openBrowser } from "./open-browser.ts";
import { SCENES } from "./scenes.ts";

/** The edges of letters are smoothed a little differently. Frames full of text need more pixels to judge. */
const longest = (name: string) => (name.startsWith("script-") ? 1920 : 960);
const USES_FILTERS = ["lower-third", "title", "reframed", "picture-in-picture", "transition-blur"];
/** Set to a folder to keep each pair of pictures. */
const keep = process.env.KEEP_FRAMES;

let browser: Awaited<ReturnType<typeof openBrowser>>;
beforeAll(async () => {
  browser = await openBrowser();
}, 60_000);
afterAll(() => browser?.close());

describe("a frame looks the same in Node and in Chromium", () => {
  it.each(SCENES)("$name", async (scene) => {
    const { average, off } = await compare(scene);
    expect(average).toBeLessThan(1);
    expect(off).toBeLessThan(0.004);
  });
});

describe("a browser without canvas filters still shows", () => {
  beforeAll(() => browser.removeFilters());

  it.each(SCENES.filter((s) => USES_FILTERS.includes(s.name)))("$name", async (scene) => {
    const { average, off } = await compare(scene, "-no-filters");
    // Blurring in 8-bit steps rounds up a little: about 3 levels of 255, too few to see.
    expect(average).toBeLessThan(4);
    expect(off).toBeLessThan(0.004);
  });
});

async function compare({ name, doc, timeMs }: (typeof SCENES)[number], note = "") {
  const node = render(doc, timeMs, longest(name));
  const url = await browser.picture(name, longest(name));
  const image = await loadImage(url);
  const web = createCanvas(image.width, image.height);
  web.getContext("2d").drawImage(image, 0, 0);
  if (keep) {
    writeFileSync(`${keep}/${name}${note}-node.png`, node.toBuffer("image/png"));
    writeFileSync(`${keep}/${name}${note}-web.png`, web.toBuffer("image/png"));
  }
  const result = difference(node, web);
  if (keep) {
    console.log(name + note, result.average.toFixed(2), `${(result.off * 100).toFixed(2)}%`);
  }
  return result;
}

/** Average difference per channel (0-255), and the share of pixels that are clearly different. */
function difference(a: ReturnType<typeof render>, b: ReturnType<typeof render>) {
  expect([b.width, b.height]).toEqual([a.width, a.height]);
  const pixels = (c: typeof a) => c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  const [one, two] = [pixels(a), pixels(b)];
  let sum = 0;
  let off = 0;
  for (let i = 0; i < one.length; i += 4) {
    let worst = 0;
    for (let c = i; c < i + 3; c++) {
      const d = Math.abs(one[c]! - two[c]!);
      sum += d;
      worst = Math.max(worst, d);
    }
    if (worst > 60) off++;
  }
  return { average: sum / ((one.length / 4) * 3), off: off / (one.length / 4) };
}
