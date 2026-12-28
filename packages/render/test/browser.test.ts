import { writeFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/index.ts";
import { registerFonts } from "../src/node.ts";
import { render } from "./node.ts";
import { openBrowser } from "./open-browser.ts";
import { places, SCENES } from "./scenes.ts";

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

// The browser draws with slices of the fonts, Node with whole files.
it.each([
  "今日は、自宅で美味しいコーヒーを淹れる方法を紹介します。まず、新鮮な豆を挽いて、お湯を九十度まで冷まします。ゆっくり注ぐのが大切です。",
  "ァイスクリームとチョコレートケーキ、ヴァイオリンのレッスン。「きょうは、いいてんきですね。」",
  "오늘은 집에서 맛있는 커피를 내리는 방법을 소개합니다. 먼저 신선한 원두를 갈고 물을 구십 도까지 식힙니다.",
  "今天我们一起学习怎么用手机拍摄好看的视频，然后分享给朋友。先把镜头擦干净，再找一个光线好的地方。",
  "今天我們一起學習怎麼用手機拍攝好看的影片，然後分享給朋友。先把鏡頭擦乾淨，再找一個光線好的地方。",
])("puts every word in the same place in Node and in Chromium: %s", async (content) => {
  registerFonts();
  const node = places(createCanvas(1, 1).getContext("2d") as unknown as Ctx, content);
  const web = await browser.places(content);
  expect(new Set(node.map((word) => word.y)).size).toBeGreaterThan(2);
  expect(web.map((word) => word.text)).toEqual(node.map((word) => word.text));
  web.forEach((word, i) => {
    for (const side of ["x", "y", "width"] as const) {
      expect(word[side]).toBeCloseTo(node[i]![side], 0);
    }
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
