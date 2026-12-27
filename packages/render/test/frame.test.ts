import { createCanvas } from "@napi-rs/canvas";
import { TextStyle } from "@picassio/core";
import { describe, expect, it } from "vitest";
import { pageAt } from "../src/captions.ts";
import {
  breakLines,
  type Ctx,
  contrast,
  drawFrame,
  fontsUsed,
  picturesAt,
  textOn,
} from "../src/index.ts";
import { layoutText, layoutWords } from "../src/layout.ts";
import { registerFonts } from "../src/node.ts";
import { render } from "./node.ts";
import { caption, captionStyle, project, text, video } from "./scenes.ts";

registerFonts();
const ctx = createCanvas(16, 16).getContext("2d") as unknown as Ctx;
const HD = { width: 1920, height: 1080 };
const pixel = (canvas: ReturnType<typeof render>, x: number, y: number) => [
  ...canvas.getContext("2d").getImageData(x, y, 1, 1).data,
];

describe("picturesAt", () => {
  const doc = project({
    trk_main: [
      video("a", { durationMs: 1000, inMs: 500, speed: 2 }),
      video("b", { startMs: 1000, transitionIn: { type: "crossfade", durationMs: 400 } }),
    ],
  });
  const at = (timeMs: number) => picturesAt(doc, timeMs).map((p) => [p.clip.assetId, p.sourceMs]);

  it("asks for both clips in a transition, the first one past its end", () => {
    expect(at(900)).toEqual([["a", 2300]]);
    expect(at(1100)).toEqual([
      ["a", 2700],
      ["b", 100],
    ]);
    expect(at(1400)).toEqual([["b", 400]]);
  });

  it("is exactly what drawFrame asks for", () => {
    for (const timeMs of [0, 1100, 3000]) {
      const asked: unknown[] = [];
      drawFrame(ctx, doc, timeMs, {
        picture(clip, sourceMs) {
          asked.push([clip.assetId, sourceMs]);
          return null;
        },
      });
      expect(asked).toEqual(at(timeMs));
    }
  });

  it("includes the images inside a graphic", () => {
    const graphic = {
      template: "title",
      theme: "riso",
      content: { title: "Hello", image: "logo" },
    };
    const clip = { type: "graphic", id: "g", startMs: 0, durationMs: 3000, graphic } as const;
    const withGraphic = project({ trk_overlay: [clip] });
    expect(picturesAt(withGraphic, 500).map((p) => p.clip.assetId)).toEqual(["logo"]);
    const families = fontsUsed(withGraphic).map((font) => font.family);
    expect(families).toEqual(expect.arrayContaining(["Bricolage Grotesque", "Figtree"]));
  });

  it("stops at the last frame when the file ends", () => {
    const end = project({
      trk_main: [
        video("a", { durationMs: 1000, inMs: 59_000 }),
        video("b", { startMs: 1000, transitionIn: { type: "wipe", durationMs: 900 } }),
      ],
    });
    expect(picturesAt(end, 1500)[0]!.sourceMs).toBeCloseTo(60_000 - 1000 / 30);
  });
});

describe("text", () => {
  const style = (extra: Partial<TextStyle> = {}) => TextStyle.parse({ size: 0.1, ...extra });

  it("keeps every line inside the allowed width, whatever is typed", () => {
    const samples = [
      "A perfectly ordinary title that needs a few lines to fit",
      "https://example.com/a/very/long/address/without/any/spaces/that/cannot/wrap/at/all/really",
      "यह एक लंबा हिन्दी शीर्षक है जिसे कई पंक्तियों में बाँटना होगा",
      "這是一個沒有空格的很長的標題需要換行才能放得下",
      "อักษรไทยเขียนติดกันโดยไม่มีช่องว่างระหว่างคำ",
    ];
    for (const sample of samples) {
      const layout = layoutText(ctx, sample, style({ maxWidth: 0.4 }), HD);
      expect(layout.width, sample).toBeLessThanOrEqual(0.4 * HD.width + 1);
      expect(layout.words.map((w) => w.text).join("")).toBe(sample.replace(/\s/g, ""));
    }
  });

  it("does not leave one word alone on the last line", () => {
    const measure = (s: string) => s.length;
    expect(breakLines("one two three four five", 19, measure)).toEqual([
      "one two three",
      "four five",
    ]);
  });

  it("puts right-to-left words from the right, with a Latin phrase still readable", () => {
    const words = ["مرحبا", "New", "York", "اليوم"];
    const x = layoutWords(ctx, words, style(), HD).words.map((w) => w.x);
    expect(x[0]).toBeGreaterThan(x[2]!);
    expect(x[2]).toBeGreaterThan(x[1]!);
    expect(x[1]).toBeGreaterThan(x[3]!);
  });

  it("picks a text colour that can be read on a box", () => {
    expect(textOn("#ffd84d")).toBe("#000000");
    expect(textOn("#1b2a6b")).toBe("#ffffff");
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21);
  });
});

describe("captions", () => {
  it("shows long captions in even groups", () => {
    const { words } = caption("a b c d e f") as {
      words: Array<{ text: string; startMs: number; endMs: number }>;
    };
    const shown = (timeMs: number) =>
      pageAt(words, 5, timeMs)
        .map((w) => w.text)
        .join("");
    expect(shown(0)).toBe("abc");
    expect(shown(1499)).toBe("abc");
    expect(shown(1500)).toBe("def");
    expect(shown(9000)).toBe("def");
  });

  it("stay on the canvas when placed at its very edge", () => {
    const doc = project({ trk_captions: [caption("hello there")] }, { background: "#000000" }, [
      captionStyle({ y: 1, highlight: "none", text: { size: 0.1 } }),
    ]);
    const frame = render(doc, 100);
    const { data } = frame.getContext("2d").getImageData(0, frame.height - 14, frame.width, 14);
    expect(data.some((v, i) => i % 4 === 0 && v > 0)).toBe(false);
  });
});

it("draws the same frame every time, in any order", () => {
  const doc = project({
    trk_main: [video("a", { color: { grain: 0.5, blur: 10 } })],
    trk_overlay: [text("Hello there", { animateIn: "words", style: { shadow: true } })],
  });
  const first = render(doc, 200).toBuffer("image/png");
  render(doc, 4000);
  expect(render(doc, 200).toBuffer("image/png").equals(first)).toBe(true);
});

it("fills the sides of tall footage only when asked to", () => {
  const plain = project({ trk_main: [video("tall")] }, { background: "#000000" });
  const filled = project({ trk_main: [video("tall", { transform: { backdrop: "blur" } })] });
  expect(pixel(render(plain, 0), 20, 200)).toEqual([0, 0, 0, 255]);
  expect(pixel(render(filled, 0), 20, 200)[2]).toBeGreaterThan(20);
});

it("animates opacity between keyframes", () => {
  const doc = project({
    trk_main: [
      video("a", {
        transform: {
          keyframes: {
            opacity: [
              { atMs: 1000, value: 0 },
              { atMs: 2000, value: 1, ease: "linear" },
            ],
          },
        },
      }),
    ],
  });
  expect(pixel(render(doc, 500), 10, 10)).toEqual([0, 0, 0, 255]);
  const half = pixel(render(doc, 1500), 10, 10)[2]!;
  const full = pixel(render(doc, 2500), 10, 10)[2]!;
  expect(half / full).toBeCloseTo(0.5, 1);
});

it("lists only the fonts a project needs", () => {
  const doc = project({ trk_captions: [caption("नमस्ते world 🚀")] }, {}, [
    captionStyle({ text: { font: "Poppins", weight: 900 } }),
  ]);
  expect(fontsUsed(doc).map((f) => f.family)).toEqual([
    "Poppins Black",
    "Noto Sans Devanagari",
    "Noto Color Emoji",
  ]);
});
