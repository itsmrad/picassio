import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import {
  applyOps,
  CaptionLook,
  captionLook,
  Op,
  type ProjectDoc,
  SAFE,
  TextStyle,
} from "@picassio/core";
import { describe, expect, it, vi } from "vitest";
import { pageAt } from "../src/captions.ts";
import { hasEastLetter, lettersFor, type Region } from "../src/east.ts";
import { FONT_NAMES, fontNeeds } from "../src/fonts.ts";
import {
  breakLines,
  type Ctx,
  clipBox,
  contrast,
  drawableText,
  drawFrame,
  FONTS,
  loadFonts,
  lostGraphics,
  missingFonts,
  type Picture,
  picturesAt,
  projectFonts,
  textOn,
} from "../src/index.ts";
import { layoutText, layoutWords } from "../src/layout.ts";
import { characters, wrapWords } from "../src/lines.ts";
import { registerFonts } from "../src/node.ts";
import { lettersIn } from "./font-letters.ts";
import { render } from "./node.ts";
import { caption, captionStyle, project, text, video } from "./scenes.ts";

registerFonts();
const ctx = createCanvas(16, 16).getContext("2d") as unknown as Ctx;
const HD = { width: 1920, height: 1080 };
const pixel = (canvas: ReturnType<typeof render>, x: number, y: number) => [
  ...canvas.getContext("2d").getImageData(x, y, 1, 1).data,
];

const fontsUsed = (doc: ProjectDoc) => [...projectFonts(doc).keys()];

it("looks for the fonts of clips that look alike once, not for each clip", () => {
  const cues = Array.from({ length: 400 }, (_, i) =>
    caption(`cup ${i}`, { id: `cap${i}`, startMs: i * 1000, durationMs: 1000 }),
  );
  const doc = project({ trk_captions: cues });
  const looks = vi.spyOn(RegExp.prototype, "test");
  projectFonts(doc);
  const count = looks.mock.calls.length;
  looks.mockRestore();
  expect(count).toBeLessThan(100);
});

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
      const asked = new Map<string, number>();
      drawFrame(ctx, doc, timeMs, {
        picture(clip, sourceMs) {
          asked.set(clip.assetId, sourceMs);
          return null;
        },
      });
      expect(asked).toEqual(new Map(at(timeMs) as Array<[string, number]>));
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

  it("keeps a number inside the Latin phrase it belongs to", () => {
    const words = ["اشتر", "iPhone", "17", "Pro", "الآن"];
    const placed = layoutWords(ctx, words, style({ size: 0.05 }), HD).words;
    const fromLeft = placed.toSorted((a, b) => a.x - b.x).map((w) => w.text);
    expect(fromLeft).toEqual(["الآن", "iPhone", "17", "Pro", "اشتر"]);
  });

  it("remembers which word each piece of a broken word came from", () => {
    const { words } = layoutWords(ctx, ["go", "a".repeat(200), "now"], style(), HD);
    expect(words.length).toBeGreaterThan(3);
    expect([...new Set(words.map((w) => w.index))]).toEqual([0, 1, 2]);
    expect(words.at(-1)).toMatchObject({ text: "now", index: 2 });
  });

  it("does not let the outline show through letters that are fading", () => {
    const title = (opacity: number, extra = {}) =>
      project(
        {
          trk_overlay: [
            text("I", {
              style: { size: 0.8, weight: 900, stroke: { color: "#000000", width: 0.05 } },
              transform: { opacity },
              ...extra,
            }),
          ],
        },
        { background: "#808080" },
      );
    const middle = (doc: ReturnType<typeof title>, timeMs: number) =>
      pixel(render(doc, timeMs), 480, 270)[0]!;
    expect(middle(title(1), 1000)).toBe(255);
    // Halfway between grey and white. With the black outline under it, it would be 160.
    expect(middle(title(0.5), 1000)).toBeCloseTo(191, -0.5);
    expect(middle(title(1, { animateIn: "fade" }), 225)).toBeCloseTo(191, -0.5);
    // "words" fades each word by itself.
    const partly = middle(title(1, { animateIn: "words" }), 60);
    expect(partly).toBeGreaterThan(135);
  });

  it("shows all of a word that is still fading in", () => {
    const doc = project({
      trk_overlay: [
        text("Ẫjgỹ", {
          style: {
            size: 0.2,
            italic: true,
            shadow: true,
            stroke: { color: "#ff0000", width: 0.16 },
          },
          transform: { rotation: 30, scale: 1.5 },
          animateIn: "words",
        }),
      ],
    });
    // Nearly there, on its own layer, and there. Small, because it still moves by part of a pixel.
    const [fading, solid] = [415, 1000].map((timeMs) => {
      const small = createCanvas(120, 68);
      const ctx = small.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(render(doc, timeMs), 0, 0, 120, 68);
      return small.data();
    });
    const off = solid!.map((value, i) => Math.abs(value - fading![i]!));
    expect(Math.max(...off)).toBeGreaterThan(0);
    expect(Math.max(...off)).toBeLessThan(40);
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

it("a see-through background does not build up when a frame is drawn again", () => {
  const doc = project({}, { background: "#ff000080" });
  const canvas = createCanvas(16, 9);
  const draw = () => {
    drawFrame(canvas.getContext("2d") as unknown as Ctx, doc, 0, { picture: () => null });
    return pixel(canvas, 4, 4);
  };
  expect(draw()).toEqual(draw());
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

it("tints a small video without colouring what is around it", () => {
  const doc = project(
    { trk_main: [video("a", { color: { temperature: 1 }, transform: { scale: 0.5001 } })] },
    { background: "#ffffff" },
  );
  const frame = render(doc, 0);
  for (let x = 0; x < frame.width; x++) {
    const [r, g, b] = pixel(frame, x, 270);
    // Around the video everything is white; a tinted edge would be yellow.
    if (x < 238 || x > 721) expect([r, g, b], `at ${x}`).toEqual([255, 255, 255]);
  }
  const beside = pixel(frame, 239, 270);
  expect(Math.min(...beside)).toBeGreaterThan(200);
});

it("uses Inter for letters a design lacks, and names what no font has", () => {
  const families = (content: string) =>
    fontsUsed(project({ trk_overlay: [text(content, { style: { font: "Anton" } })] })).map(
      (f) => f.family,
    );
  expect(families("Plain title, 100%")).toEqual(["Anton"]);
  expect(families("Привет")).toEqual(["Anton", "Inter"]);
  expect(families("Done \u2713")).toEqual(["Anton", "Inter"]);
  expect(families("\u266a la la")).toContain("Noto Sans Symbols");

  // Rare letters, and an old script.
  const doc = project({
    trk_overlay: [text("Hello 㐀㐁", { id: "t" }), text("𐎀", { startMs: 6000 })],
  });
  expect(missingFonts(doc)).toEqual([
    { clipId: "t", language: "Chinese", characters: "㐀㐁" },
    { clipId: "t_6000", language: "these characters", characters: "𐎀" },
  ]);
  const fine =
    "Hi, ¿qué? Привет नमस्ते। தமிழ் مرحبا، ไทย שלום 👩‍💻🇮🇳 1️⃣ ♪ ✓ ₹ 你好，世界！「喺臺灣」 ビデオを〜 ｶﾅ 안녕하세요 ㅋㅋ";
  expect(missingFonts(project({ trk_overlay: [text(fine)] }))).toEqual([]);
  // Left out rather than drawn as empty boxes.
  const words = layoutText(ctx, "Hello 㐀㐁", TextStyle.parse({}), HD).words.map((w) => w.text);
  expect(words.join("")).toBe("Hello");
});

describe("Chinese, Japanese, and Korean", () => {
  const fonts = (...clips: string[]) =>
    fontsUsed(project({ trk_overlay: clips.map((t, i) => text(t, { startMs: i * 6000 })) }))
      .map((f) => f.family)
      .filter((f) => / (SC|TC|JP|KR)$/.test(f));

  it("are drawn with the letters of their own region", () => {
    expect(fonts("Plain")).toEqual([]);
    expect(fonts("我们学习视频")).toEqual(["Noto Sans SC"]);
    expect(fonts("我們學習影片")).toEqual(["Noto Sans TC"]);
    expect(fonts("編集を学ぶ")).toEqual(["Noto Sans JP"]);
    expect(fonts("영상 편집")).toEqual(["Noto Sans KR"]);
    // The Chinese font has these letters too, but only Japan writes them every day.
    for (const name of ["豊田", "伝説", "埼玉"]) expect(fonts(name)).toEqual(["Noto Sans JP"]);
    for (const name of ["臺灣", "豐田", "傳說"]) expect(fonts(name)).toEqual(["Noto Sans TC"]);
    // Letters that every region writes follow the rest of the project.
    expect(fonts("中国", "これはビデオです")).toEqual(["Noto Sans JP"]);
    // One region can lack a letter that another has.
    expect(fonts("우리는 大韓民國 만세라고")).toEqual(["Noto Sans KR", "Noto Sans TC"]);
  });

  const measure = (t: string) => [...t].length;
  const lines = (t: string, width: number) => breakLines(t, width, measure);

  it("never start with a comma that fits on the line before", () => {
    // Captions get the sign with the next word, or alone.
    const spoken = [
      "WordPress",
      "、Photoshop",
      "、",
      "Illustrator",
      "と",
      "Excel",
      "。",
      "次",
      "は",
    ];
    for (let from = 0; from < 5; from++) {
      for (let count = 2; count <= spoken.length; count++) {
        const words = spoken.slice(from, from + count);
        const tokens = words.map((text, index) => ({ text, index, spaceBefore: false }));
        for (let width = 21; width < 50; width++) {
          const starts = wrapWords(tokens, width, measure).slice(1);
          for (const [first] of starts)
            expect(first!.text, `${words} in ${width}`).not.toMatch(/^[、。]/);
        }
      }
    }
  });

  it("leave a sign behind when the word it came with is too long for the line", () => {
    const spoken = ["WordPress", "、Photoshop", "」、Illustrator", "と"];
    const tokens = spoken.map((text, index) => ({ text, index, spaceBefore: false }));
    for (let width = 12; width < 40; width++) {
      const broken = wrapWords(tokens, width, measure);
      expect(
        broken
          .flat()
          .map((w) => w.text)
          .join(""),
      ).toBe(spoken.join(""));
      for (const [first] of broken) expect(first!.text, `in ${width}`).not.toMatch(/^[、」]/);
    }
    const [first, second] = wrapWords(tokens.slice(0, 2), 12, measure);
    expect([first, second].map((line) => line!.map((w) => [w.text, w.index]))).toEqual([
      [
        ["WordPress", 0],
        ["、", 1],
      ],
      [["Photoshop", 1]],
    ]);
    // Together when there is room.
    expect(wrapWords(tokens.slice(0, 2), 19, measure)).toHaveLength(1);
    // In plain text too, names stay whole.
    expect(lines("WordPress、Photoshop、Illustrator", 14)).toEqual([
      "WordPress、",
      "Photoshop、",
      "Illustrator",
    ]);
  });

  it("break between words, with punctuation where it belongs", () => {
    expect(lines("我们用三分钟学会剪辑视频。", 7).join("|")).toBe("我们用三分钟|学会剪辑视频。");
    for (const sample of [
      "他说：「我们学会了」，然后（很快）离开。",
      "東京タワーで「ビデオ」を編集して、みんなで見ましょう！",
      "价格是¥100，“很便宜”。",
    ]) {
      for (let width = 5; width < 20; width++) {
        const broken = lines(sample, width);
        expect(broken.join("")).toBe(sample);
        for (const line of broken) {
          expect(line).not.toMatch(/^[，。、！」）”：ーッャュョ]/);
          expect(line).not.toMatch(/[「（“¥]$/);
        }
      }
    }
    expect(lines("周末去#旅行真开心", 5).join("|")).toBe("周末去|#旅行|真开心");
    for (let width = 3; width < 9; width++)
      for (const line of lines("周末去#旅行真开心，写信给@小明", width))
        expect(line).not.toMatch(/[#@]$/);
    expect(lines("学C#语言", 4)).toEqual(["学", "C#语言"]);
    // Even inside a word that has to be cut.
    expect(lines("aaaa。", 4)).toEqual(["aaa", "a。"]);
  });

  it("keep spoken words whole, without spaces, and never start a line with punctuation", () => {
    const words = ["2026", "年", "、", "東京", "で", "ビデオ", "を", "編集", "しました", "。"];
    for (const maxWidth of [0.15, 0.2, 0.3, 0.5]) {
      const placed = layoutWords(ctx, words, TextStyle.parse({ size: 0.05, maxWidth }), HD).words;
      expect(placed.map((w) => w.text)).toEqual(words);
      placed.forEach((word, i) => {
        const before = placed[i - 1];
        if (before?.y === word.y) expect(word.x).toBeCloseTo(before.x + before.width);
        else expect(word.text).not.toMatch(/^[、。]/);
      });
    }
  });

  it("have no space beside their punctuation, even next to a Latin word", () => {
    const joined = (...words: string[]) => {
      const placed = layoutWords(ctx, words, TextStyle.parse({ size: 0.03 }), HD).words;
      return placed
        .map((w, i) => {
          const before = placed[i - 1];
          return (before && w.x - before.x - before.width > 1 ? " " : "") + w.text;
        })
        .join("");
    };
    expect(joined("用", "iPhone", "，", "Mac", "。")).toBe("用 iPhone，Mac。");
    expect(joined("（", "iPhone", "）", "「", "Mac", "」")).toBe("（iPhone）「Mac」");
    expect(joined("Hello", ",", "(", "world", ")", "!")).toBe("Hello, (world)!");
    expect(joined("室温", "25", "℃", "100", "㎡")).toBe("室温25℃ 100㎡");
    expect(joined("fish", "&", "chips", "#1", ".NET", "...and")).toBe(
      "fish & chips #1 .NET ...and",
    );
  });

  it("have the prices, units, and names people write", () => {
    for (const sample of [
      "只要￥100，25℃，３０％，⑩ ⑳ ㈠ ㎡ ㎏ ㎝ Ⅱ ± × ÷ ∴ ※ → ￠ ￡",
      "欧阳娜娜 陶喆 游錫堃 朱镕基 王珺玥 赵䶮 李翀 冼星海 单田芳 仇英 尉迟恭 佘诗曼",
      "NT＄1,200 HK＄88 ３坪 ㎞ ℃ 陳喆 游錫堃 栢芝 衞斯理 林煊 張燊 邨 蔡珮軒 黃瑠",
      "許瑋甯 鄺美雲 鰂魚涌 赤鱲角機場 麻糬 𨋢 㩒掣 㗎 囍 比分3∶2 甲﹑乙﹕︰",
      "∑ ∏ ∫ ∂ ⊕ √ ∞ ≈ ≠ ≤ ≥ ⌘ Кофе Ελλάδα",
      "山﨑さんと髙橋さん 濵田 渡邉 渡邊 齋藤 𠮷田 塚本 神谷 福田 栁田 桒原 嵜本 德川 𠮟る",
      "㈱山田 ㍿ ℡03-1234 〒100-0001 ￥1,980 ㍑ ㌔ ㋿ ㍻ ◎ ◯ 〆切 々 ㊤ № ①②③",
      "￦10,000 ㈜한국 ㉠ ㉮ ㎖ ㎢ 25℃ 김철수 남궁민 황보라 제갈량 선우은숙 뷁 金哲洙 李承晩 旼 玧 晛",
    ]) {
      expect(drawableText(sample)).toBe(sample);
      expect(missingFonts(project({ trk_overlay: [text(sample)] }))).toEqual([]);
    }
  });

  it("are allowed when a font file has them, and only then", () => {
    const signs = FONTS.filter((f) =>
      /^(Inter|Noto Sans Symbols|Noto Color Emoji)$/.test(f.family),
    );
    const has = signs.map((font) => lettersIn(new URL(font.url)));
    const wrong: string[] = [];
    for (const [first, last] of [
      [0x20, 0x52f],
      [0x1e00, 0x2bff],
    ] as const) {
      for (let code = first; code <= last; code++) {
        const letter = String.fromCodePoint(code);
        // These draw nothing, or go on the letter before.
        if (/[\p{C}\p{Zl}\p{Zp}\p{M}]/u.test(letter) || letter !== letter.normalize("NFC"))
          continue;
        const drawn = drawableText(letter) !== "" && !hasEastLetter(letter);
        if (drawn !== has.some((letters) => letters.has(code)) && !hasEastLetter(letter)) {
          wrong.push(`${letter} ${code.toString(16)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("are whole when their letters were stored in parts", () => {
    const [korean, kana] = ["한국어 영상", "ガギグ"];
    expect(drawableText(korean.normalize("NFD"))).toBe(korean);
    expect(drawableText(kana.normalize("NFD"))).toBe(kana);
    expect(fonts(korean.normalize("NFD"))).toEqual(["Noto Sans KR"]);
    expect(missingFonts(project({ trk_overlay: [text(korean.normalize("NFD"))] }))).toEqual([]);
    // Old Korean files have a second copy of some Han letters. No font has it.
    expect(drawableText("\uf95c")).toBe("樂");
  });

  it("are in font files made from the recorded sources", () => {
    const file = (name: string) => readFileSync(new URL(`../fonts/${name}`, import.meta.url));
    const sums = file("noto-sans-east.sha256").toString().trim().split("\n");
    expect(sums).toHaveLength(4);
    for (const line of sums) {
      const [sum, name] = line.split("  ") as [string, string];
      expect(createHash("sha256").update(file(name)).digest("hex")).toBe(sum);
    }
  });

  it("are in slices cut from those files, each letter in one slice", async () => {
    const sums = (path: string) =>
      readFileSync(new URL(`../fonts/${path}`, import.meta.url), "utf8");
    // Different: run scripts/slice-fonts.py again.
    expect(sums("slices/cut-from.sha256")).toBe(sums("noto-sans-east.sha256"));
    for (const region of ["sc", "tc", "jp", "kr"] as Region[]) {
      const { SLICES } = await import(`../src/slices/${region}.ts`);
      const sliced: string[] = [];
      for (const [letters, file] of SLICES as [string, URL][]) {
        expect(existsSync(file)).toBe(true);
        for (const range of letters.split(",")) {
          const [first, last = first] = range
            .slice(2)
            .split("-")
            .map((n) => Number.parseInt(n, 16));
          for (let code = first!; code <= last!; code++) sliced.push(String.fromCodePoint(code));
        }
      }
      expect(new Set(sliced).size).toBe(sliced.length);
      const all = Array.from({ length: 0x323b0 }, (_, code) => String.fromCodePoint(code));
      const drawn = lettersFor(all.join(""), region).get(region)!;
      const found = new Set(sliced);
      expect([...drawn].filter((letter) => !found.has(letter))).toEqual([]);
    }
  });

  it("break a sentence that came as one spoken word, and sweep through it in order", () => {
    const sentence = "今天我们一起学习怎么用手机拍摄好看的视频然后分享给朋友";
    const style = TextStyle.parse({ size: 0.08, maxWidth: 0.4 });
    const layout = layoutWords(ctx, [sentence], style, HD);
    expect(layout.size).toBeCloseTo(0.08 * HD.height);
    expect(new Set(layout.words.map((w) => w.y)).size).toBeGreaterThan(1);
    expect(new Set(layout.words.map((w) => w.index))).toEqual(new Set([0]));

    const doc = project({ trk_captions: [caption(sentence)] }, { background: "#000000" }, [
      captionStyle({ highlight: "karaoke", highlightColor: "#ff0000", y: 0.5, text: style }),
    ]);
    const { data, width, height } = render(doc, 150).getContext("2d").getImageData(0, 0, 960, 540);
    const lit = (row: number) => {
      let count = 0;
      const half = (width * height * 4) / 2;
      for (let i = row * half; i < (row + 1) * half; i += 4)
        if (data[i]! > 200 && data[i + 1]! < 50) count++;
      return count;
    };
    // Before the middle of the word, no line below the middle is lit.
    expect(lit(0)).toBeGreaterThan(100);
    expect(lit(1)).toBe(0);
  });
});

it("measures text again when a font arrives, even if another one failed", async () => {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  vi.stubGlobal("fonts", new Set());
  vi.stubGlobal(
    "FontFace",
    class {
      constructor(private family: string) {}
      load = () => (this.family === "Anton" ? arrived : Promise.reject(new Error("offline")));
    },
  );
  const measured = () => layoutText(ctx, "Late", TextStyle.parse({ font: "Anton" }), HD);
  const needed = FONTS.filter((f) => ["Anton", "Gloock"].includes(f.family)).map(
    (f) => [f, ""] as const,
  );
  await expect(loadFonts(needed)).rejects.toThrow("offline");
  const before = measured();
  expect(measured()).toBe(before);
  arrive();
  await vi.waitFor(() => expect(measured()).not.toBe(before));
  vi.unstubAllGlobals();
});

it("lists only the fonts a project needs", () => {
  const doc = project({ trk_captions: [caption("नमस्ते world 🚀")] }, {}, [
    captionStyle({ text: { font: "Poppins", weight: 900 } }),
  ]);
  expect(fontsUsed(doc).map((f) => f.family)).toEqual([
    "Poppins Black",
    "Poppins Devanagari Black",
    "Noto Color Emoji",
  ]);
});

describe("Hindi", () => {
  const families = (content: string, font: string, weight = 700) =>
    fontNeeds(content, font, weight).map(([f]) => f.family);

  it("has letters of the same character as the design", () => {
    expect(families("नमस्ते", "Besley")).toEqual(["Besley", "Noto Serif Devanagari"]);
    expect(families("नमस्ते", "Anton")).toEqual(["Anton", "Khand Bold"]);
    expect(families("नमस्ते", "Patrick Hand")).toEqual(["Patrick Hand", "Kalam Regular"]);
    expect(families("नमस्ते", "Nunito")).toEqual(["Nunito", "Baloo 2"]);
    expect(families("नमस्ते", "Baloo 2")).toEqual(["Baloo 2"]);
    expect(families("नमस्ते", "Inter")).toEqual(["Inter", "Noto Sans Devanagari"]);
    // Only the Noto fonts have the short vowels of other languages.
    expect(families("ऎक", "Patrick Hand")).toEqual(["Patrick Hand", "Noto Sans Devanagari"]);
  });

  it("finds every letter and the rupee sign in some font, whatever the design", () => {
    const has = new Map(FONTS.map((font) => [font.family, lettersIn(new URL(font.url))]));
    const wrong: string[] = [];
    for (const name of FONT_NAMES) {
      for (const weight of [500, 700, 900]) {
        for (let code = 0x900; code <= 0x97f; code++) {
          const letter = String.fromCodePoint(code);
          // The full stop of Hindi never stands in a text without Hindi letters.
          const content = `क${letter}`;
          if (!families(content, name, weight).some((f) => has.get(f)!.has(code)))
            wrong.push(`${name} ${weight} ${letter}`);
        }
        // The first font with the sign is a design that goes with the figures, and not the last resort.
        const rupee = families("₹499", name, weight).find((f) => has.get(f)!.has(0x20b9));
        if (!rupee) wrong.push(`${name} ${weight} ₹`);
      }
    }
    expect(wrong).toEqual([]);
    const first = (name: string) => families("₹499", name).find((f) => has.get(f)!.has(0x20b9));
    expect(["Gloock", "Young Serif", "Patrick Hand", "Karla"].map(first)).toEqual([
      "Noto Serif Devanagari",
      "Noto Serif Devanagari",
      "Kalam Regular",
      "Inter",
    ]);
  });

  it("is never cut inside a group of letters", () => {
    expect(characters("क्षत्रिय")).toEqual(["क्ष", "त्रि", "य"]);
    expect(characters("कीर्ति श्री")).toEqual(["की", "र्ति", " ", "श्री"]);
    expect(characters("ज़िंदगी")).toEqual(["ज़िं", "द", "गी"]);
    // The dot of Tamil joins nothing.
    expect(characters("தமிழ்நாடு")).toEqual(["த", "மி", "ழ்", "நா", "டு"]);
  });

  it("keeps its words apart in a font for code, and by hand", () => {
    const gap = (font: string) => {
      const { words, size } = layoutWords(ctx, ["नहीं", "की"], TextStyle.parse({ font }), HD);
      return (words[1]!.x - words[0]!.x - words[0]!.width) / size;
    };
    for (const font of ["JetBrains Mono", "Caveat Brush", "Inter"]) {
      expect(gap(font)).toBeGreaterThan(0.24);
      expect(gap(font)).toBeLessThan(0.33);
    }
  });
});

describe("graphics", () => {
  const clip = {
    type: "graphic",
    id: "g",
    startMs: 0,
    durationMs: 6000,
    graphic: {
      template: "list",
      theme: "riso",
      content: { heading: "Pets", items: [{ text: "Cat" }, { text: "Dog" }, { text: "Fish" }] },
    },
  } as const;
  const frame = (doc: ProjectDoc, timeMs: number) => Buffer.from(render(doc, timeMs, 480).data());

  it("are named when this version does not know them", () => {
    const unknown = {
      ...clip,
      id: "u",
      startMs: 6000,
      graphic: { ...clip.graphic, template: "x" },
    };
    const doc = project({ trk_overlay: [clip, unknown] });
    expect(lostGraphics(doc).map((c) => c.id)).toEqual(["u"]);
  });

  it("look the same before and after a split and a trim", () => {
    const whole = project({ trk_overlay: [clip] });
    const cut = applyOps(
      whole,
      [
        { type: "clip.split", clipId: "g", atMs: 3000, newClipId: "h" },
        { type: "clip.trim", clipId: "h", edge: "end", toMs: 5000 },
      ].map((op) => Op.parse(op)),
    );
    for (const timeMs of [1500, 2966, 3000, 4500])
      expect(frame(cut, timeMs).equals(frame(whole, timeMs)), `${timeMs}`).toBe(true);
  });

  const title = {
    ...clip,
    graphic: { template: "title", theme: "signal", content: { title: "One" } },
  };
  const sample = (doc: ProjectDoc, timeMs: number, media: Picture | null = null) => {
    const canvas = createCanvas(480, 270);
    drawFrame(canvas.getContext("2d") as unknown as Ctx, doc, timeMs, { picture: () => media });
    return canvas;
  };

  it("stay in full until a clip that comes in over them is there", () => {
    const next = (transitionIn: object | null, startMs = 6000) =>
      project({
        trk_main: [title, { ...title, id: "h", startMs, durationMs: 4000, transitionIn } as never],
      });
    const slide = { type: "slideLeft", durationMs: 1000 };
    const words = (doc: ProjectDoc, timeMs: number) =>
      new Set(
        sample(doc, timeMs)
          .data()
          .filter((_, i) => i % 4 === 0),
      ).size > 20;
    expect(words(next(slide), 5990)).toBe(true);
    expect(words(next(slide), 6020)).toBe(true);
    expect(words(next(null), 5999)).toBe(false);
    expect(words(next(slide, 7000), 5999)).toBe(false);
  });

  it("change colour without touching the footage beside them", () => {
    const moved = {
      ...title,
      color: { vignette: 1, temperature: 0.8 },
      transform: { x: 0.1, y: 0.1, scale: 1.3 },
    };
    const footage = createCanvas(16, 9);
    const paint = footage.getContext("2d");
    paint.fillStyle = "#3c7ab4";
    paint.fillRect(0, 0, 16, 9);
    const image = footage as unknown as CanvasImageSource;
    const media = { image, width: 16, height: 9, opaque: true };
    const canvas = sample(
      project({ trk_main: [video("a")], trk_overlay: [moved as never] }),
      3000,
      media,
    );
    expect(pixel(canvas, 475, 265)).toEqual([0x3c, 0x7a, 0xb4, 255]);
  });

  it("keep their picture at a cut when the second half gets longer", () => {
    const whole = project({ trk_overlay: [clip] });
    const longer = applyOps(
      whole,
      [
        { type: "clip.split", clipId: "g", atMs: 3000, newClipId: "h" },
        { type: "clip.trim", clipId: "h", edge: "end", toMs: 9000 },
      ].map((op) => Op.parse(op)),
    );
    for (const timeMs of [2966, 3000, 4500])
      expect(frame(longer, timeMs).equals(frame(whole, timeMs)), `${timeMs}`).toBe(true);
    // The words are there until the new end.
    expect(frame(longer, 8000).equals(frame(longer, 5500))).toBe(false);
    expect(frame(longer, 8000).equals(frame(longer, 8999))).toBe(false);
  });

  it("keep a name bar until the clip ends, or for a clip that comes in over it", () => {
    const content = { name: "Mira", role: "Engineer" };
    const bar = { ...clip, graphic: { template: "lowerThird", theme: "riso", content } };
    const empty = sample(project({}), 0).data();
    const drawn = (doc: ProjectDoc, timeMs: number) => !sample(doc, timeMs).data().equals(empty);
    const longer = applyOps(
      project({ trk_main: [bar as never] }),
      [
        { type: "clip.split", clipId: "g", atMs: 3000, newClipId: "h" },
        { type: "clip.trim", clipId: "h", edge: "end", toMs: 9000 },
      ].map((op) => Op.parse(op)),
    );
    expect([5900, 7500, 8600].map((timeMs) => drawn(longer, timeMs))).toEqual([true, true, true]);
    const slide = { type: "slideLeft", durationMs: 1000 };
    const next = { ...bar, id: "h", startMs: 6000, transitionIn: slide };
    const before = (clips: object[]) => sample(project({ trk_main: clips as never }), 5990).data();
    const still = sample(project({ trk_main: [bar as never] }), 5000).data();
    expect(before([bar, next]).equals(still)).toBe(true);
    expect(before([bar]).equals(still)).toBe(false);
  });

  it("fade in as one picture", () => {
    const fading = {
      ...clip,
      durationMs: 4000,
      transitionIn: { type: "crossfade", durationMs: 1000 },
    };
    const at = (doc: ProjectDoc, timeMs: number) => {
      const canvas = createCanvas(480, 270);
      drawFrame(canvas.getContext("2d") as unknown as Ctx, doc, timeMs, { picture: () => null });
      return canvas.data();
    };
    const under = { ...clip, id: "u", graphic: { ...clip.graphic, theme: "signal" } };
    const doc = project({
      trk_main: [under],
      trk_overlay: [{ ...fading, startMs: 3000 } as never],
    });
    const [before, after] = [
      at(project({ trk_main: [under] }), 3500),
      at(project({ trk_overlay: [{ ...clip, startMs: 3000, durationMs: 4000 }] }), 3500),
    ];
    const mixed = at(doc, 3500);
    const wrong = mixed.filter((value, i) => Math.abs(value - (before[i]! + after[i]!) / 2) > 3);
    expect(wrong.length).toBe(0);
  });

  it("make room for captions, all through the clip", () => {
    const words = caption("hello there", { startMs: 5000, durationMs: 900 });
    const without = project({ trk_overlay: [clip] });
    const withCaptions = project({ trk_overlay: [clip], trk_captions: [words] });
    expect(frame(withCaptions, 4000).equals(frame(without, 4000))).toBe(false);
    // What a clip once saved about captions does not matter. They may have come or gone since.
    const saved = (captions: boolean) => ({ ...clip, graphic: { ...clip.graphic, captions } });
    const added = project({ trk_overlay: [saved(false)], trk_captions: [words] });
    expect(frame(added, 4000).equals(frame(withCaptions, 4000))).toBe(true);
    const removed = project({ trk_overlay: [saved(true)] });
    expect(frame(removed, 4000).equals(frame(without, 4000))).toBe(true);
  });
});

it("draws signs a design lacks with another font", () => {
  const doc = project({ trk_overlay: [text("2 × 3 ± 1 §", { style: { font: "Poppins" } })] });
  expect(fontsUsed(doc).map((f) => f.family)).toEqual(["Poppins Bold", "Inter"]);
});

describe("a picture that fills the frame", () => {
  /** Plain colours. The right half of "b" is see-through. */
  const plain = (color: string, opaque: boolean): Picture => {
    const canvas = createCanvas(64, 36);
    const c = canvas.getContext("2d");
    c.fillStyle = color;
    c.fillRect(0, 0, opaque ? 64 : 32, 36);
    return { image: canvas as unknown as CanvasImageSource, width: 64, height: 36, opaque };
  };
  const draw = (doc: ProjectDoc, timeMs: number, pictures: Record<string, Picture>) => {
    const canvas = createCanvas(320, 180);
    const target = canvas.getContext("2d");
    const drawImage = vi.spyOn(target, "drawImage");
    drawFrame(target as unknown as Ctx, doc, timeMs, {
      picture: (clip) => pictures[clip.assetId]!,
    });
    const images = Object.values(pictures).map((p) => p.image);
    const direct = drawImage.mock.calls.filter(([i]) => images.includes(i as never)).length;
    return { left: pixel(canvas, 80, 90), right: pixel(canvas, 315, 5), direct };
  };
  const crossfade = project({
    trk_main: [
      video("a", { durationMs: 1000 }),
      video("b", { startMs: 1000, transitionIn: { type: "crossfade", durationMs: 1000 } }),
    ],
  });
  const near = (color: number[], wanted: number[]) =>
    color.forEach((value, i) => {
      expect(Math.abs(value - wanted[i]!)).toBeLessThanOrEqual(2);
    });

  it("crossfades straight onto the frame when it is solid", () => {
    const pictures = { a: plain("#c80000", true), b: plain("#0000c8", true) };
    const { left, direct } = draw(crossfade, 1500, pictures);
    near(left, [100, 0, 100, 255]);
    expect(direct).toBe(2);
  });

  it("lets the clip before fade away behind its see-through parts", () => {
    const pictures = { a: plain("#c80000", true), b: plain("#0000c8", false) };
    const { left, right, direct } = draw(crossfade, 1500, pictures);
    near(left, [100, 0, 100, 255]);
    near(right, [100, 0, 0, 255]);
    expect(direct).toBe(0);
  });

  it("does not colour what shows through it", () => {
    const color = { temperature: 0.8, vignette: 1, grain: 1 };
    const doc = project({ trk_main: [video("a")], trk_overlay: [video("b", { color })] });
    const { right } = draw(doc, 0, { a: plain("#14355a", true), b: plain("#0000c8", false) });
    near(right, [0x14, 0x35, 0x5a, 255]);
  });

  it("is treated as see-through when nobody said", () => {
    const { opaque, ...unknown } = plain("#0000c8", true);
    expect(draw(crossfade, 1500, { a: plain("#c80000", true), b: unknown }).direct).toBe(0);
  });
});

it.each(
  CaptionLook.options.flatMap((look) =>
    ["water", "गरम", "WordPress"].map((word) => [look, word] as const),
  ),
)("keeps two lines of %s captions clear of what phone apps show: %s", (look, word) => {
  const canvas = { width: 1080, height: 1920 };
  const style = captionStyle({ ...captionLook({ canvas }, look), wordsPerCue: 12 });
  const boxOf = (count: number) => {
    const words = Array(count).fill(word).join(" ");
    const doc = project({ trk_captions: [caption(words)] }, canvas, [style]);
    const [clip] = doc.tracks.find((t) => t.id === "trk_captions")!.clips;
    return clipBox(ctx, doc, clip!, 300)!;
  };
  const counts = Array.from({ length: 12 }, (_, i) => i + 1);
  const box = counts.map(boxOf).find(({ height }) => height > boxOf(1).height * 1.2)!;
  expect(box.y + box.height / 2).toBeLessThanOrEqual(SAFE.bottom * canvas.height + 1);
  expect(box.x + box.width / 2).toBeLessThanOrEqual(SAFE.right * canvas.width + 1);
});

// A font file with one weight must say 900 inside, or the Node canvas draws it fatter from 600 on.
it.each(FONTS.map((font) => [font.family, font] as const))("%s gets no faked bold", (_, font) => {
  const letters = ["A", "अ", "அ", "అ", "ಅ", "അ", "অ", "અ", "ਅ", "ଅ", "ا", "א", "ก", "♪", "😀"];
  const letter = letters.find((l) => font.script?.test(l) ?? true)!;
  const inkAt = (weight: number) => {
    const canvas = createCanvas(200, 200);
    const ctx = canvas.getContext("2d");
    ctx.font = `${weight} 100px "${font.family}"`;
    ctx.fillText(letter, 20, 140);
    return ctx.getImageData(0, 0, 200, 200).data.reduce((sum, v, i) => sum + (i % 4 === 3 ? v : 0));
  };
  expect(inkAt(599)).toBeGreaterThan(0);
  expect(inkAt(600) / inkAt(599)).toBeLessThan(1.05);
});
