import { writeFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { render } from "./node.ts";
import { openBrowser } from "./open-browser.ts";
import { SCENES } from "./scenes.ts";

const LONGEST = 960;
/** Set to a folder to keep each pair of pictures. */
const keep = process.env.KEEP_FRAMES;

let browser: Awaited<ReturnType<typeof openBrowser>>;
beforeAll(async () => {
  browser = await openBrowser();
}, 60_000);
afterAll(() => browser?.close());

describe("a frame looks the same in Node and in Chromium", () => {
  it.each(SCENES)("$name", async ({ name, doc, timeMs }) => {
    const node = render(doc, timeMs, LONGEST);
    const url = await browser.picture(name, LONGEST);
    const image = await loadImage(url);
    const web = createCanvas(image.width, image.height);
    web.getContext("2d").drawImage(image, 0, 0);
    if (keep) {
      writeFileSync(`${keep}/${name}-node.png`, node.toBuffer("image/png"));
      writeFileSync(`${keep}/${name}-web.png`, web.toBuffer("image/png"));
    }
    const { average, off } = difference(node, web);
    if (keep) console.log(name, average.toFixed(2), `${(off * 100).toFixed(2)}%`);
    expect(average).toBeLessThan(1);
    expect(off).toBeLessThan(0.004);
  });
});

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
