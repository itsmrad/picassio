import {
  applyOps,
  type ClipInput,
  emptyProject,
  Op,
  type OpInput,
  type ProjectDoc,
  TextStyle,
} from "@picassio/core";
import type { Ctx, FrameMedia } from "../src/index.ts";
import { layoutText } from "../src/layout.ts";

/** Pictures made with canvas calls, so Node and the browser start from the same pixels. */
export function testMedia(
  newCanvas: (width: number, height: number) => OffscreenCanvas,
): FrameMedia {
  const made = new Map<string, OffscreenCanvas>();
  return {
    picture(clip) {
      let canvas = made.get(clip.assetId);
      if (!canvas) {
        // The green one at full size, because removing a colour takes time for every pixel.
        const sizes: Record<string, [number, number]> = { tall: [720, 1280], green: [1920, 1080] };
        const [width, height] = sizes[clip.assetId] ?? [1280, 720];
        canvas = newCanvas(width, height);
        paint(canvas, clip.assetId);
        made.set(clip.assetId, canvas);
      }
      const { width, height } = canvas;
      return { image: canvas, width, height, opaque: clip.assetId !== "logo" };
    },
  };
}

/** Where the app puts each word of a text. */
export const places = (ctx: Ctx, content: string) =>
  layoutText(ctx, content, TextStyle.parse({ weight: 700, size: 0.0497, maxWidth: 0.36 }), {
    width: 1920,
    height: 1080,
  }).words.map(({ text, x, y, width }) => ({ text, x, y, width }));

function paint(canvas: OffscreenCanvas, name: string) {
  const ctx = canvas.getContext("2d")!;
  const { width: w, height: h } = canvas;
  if (name === "green") return paintGreenScreen(ctx, w, h);
  if (name === "logo") {
    ctx.fillStyle = "#ff5a36";
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, h * 0.45, 0, 7);
    ctx.fill();
    return;
  }
  const sky = ctx.createLinearGradient(0, 0, w, h);
  const colors = name === "b" ? ["#4b1d6b", "#e0564f"] : ["#12324f", "#5fa7a0"];
  sky.addColorStop(0, colors[0]!);
  sky.addColorStop(1, colors[1]!);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#f2c17d";
  ctx.beginPath();
  ctx.arc(w * 0.32, h * 0.42, h * 0.2, 0, 7);
  ctx.fill();
  ctx.fillStyle = "#1c2230";
  ctx.fillRect(w * 0.6, h * 0.35, w * 0.12, h * 0.65);
  ctx.fillRect(w * 0.75, h * 0.5, w * 0.15, h * 0.5);
}

/** Hair as thin lines, and a hand that moved while it was filmed, before a green wall. */
function paintGreenScreen(ctx: OffscreenCanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = "#12a53d";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#3c2619";
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= 40; i++) {
    const turn = Math.PI + (i / 40) * Math.PI;
    ctx.beginPath();
    ctx.moveTo(w * 0.4, h * 0.45);
    ctx.lineTo(w * 0.4 + Math.cos(turn) * h * 0.36, h * 0.45 + Math.sin(turn) * h * 0.36);
    ctx.stroke();
  }
  ctx.fillStyle = "#d6a082";
  ctx.beginPath();
  ctx.arc(w * 0.4, h * 0.45, h * 0.2, 0, 7);
  ctx.fill();
  ctx.fillStyle = "#828287";
  ctx.fillRect(w * 0.25, h * 0.7, w * 0.3, h * 0.3);
  const hand = ctx.createLinearGradient(w * 0.6, 0, w * 0.85, 0);
  for (const [at, color] of [
    [0, "#d6a08200"],
    [0.5, "#d6a082"],
    [1, "#d6a08200"],
  ] as const) {
    hand.addColorStop(at, color);
  }
  ctx.fillStyle = hand;
  ctx.fillRect(w * 0.6, h * 0.4, w * 0.25, h * 0.2);
}

const asset = (id: string, kind: "video" | "image") =>
  ({
    type: "asset.add",
    asset: {
      id,
      kind,
      name: id,
      durationMs: kind === "video" ? 60_000 : null,
      width: id === "tall" ? 720 : 1280,
      height: id === "tall" ? 1280 : 720,
      hasAudio: false,
    },
  }) satisfies OpInput;

export type Clips = Partial<Record<"trk_main" | "trk_overlay" | "trk_captions", ClipInput[]>>;

export function project(
  clips: Clips,
  canvas: Partial<ProjectDoc["canvas"]> = {},
  extra: OpInput[] = [],
): ProjectDoc {
  const ops: OpInput[] = [
    asset("a", "video"),
    asset("b", "video"),
    asset("tall", "video"),
    asset("green", "video"),
    asset("logo", "image"),
  ];
  for (const [trackId, list] of Object.entries(clips)) {
    for (const clip of list) ops.push({ type: "clip.add", trackId, clip });
  }
  return applyOps(
    emptyProject(canvas),
    [...ops, ...extra].map((op) => Op.parse(op)),
  );
}

type Extra<T extends ClipInput["type"]> = Partial<Omit<Extract<ClipInput, { type: T }>, "type">>;

export const video = (assetId: string, extra: Extra<"video"> = {}): ClipInput => ({
  type: "video",
  id: `v_${assetId}_${extra.startMs ?? 0}`,
  assetId,
  startMs: 0,
  durationMs: 5000,
  ...extra,
});

export const text = (content: string, extra: Extra<"text"> = {}): ClipInput => ({
  type: "text",
  id: `t_${extra.startMs ?? 0}`,
  startMs: 0,
  durationMs: 5000,
  text: content,
  ...extra,
});

const spoken = (words: readonly string[]) =>
  words.map((text, i) => ({ text, startMs: i * 500, endMs: i * 500 + 400 }));

/** Each word lasts 400 ms, with 100 ms between words. */
export const caption = (content: string, extra: Extra<"caption"> = {}): ClipInput => ({
  type: "caption",
  id: "cap",
  startMs: 0,
  durationMs: 5000,
  words: spoken(content.split(" ")),
  ...extra,
});

export const captionStyle = (style: Record<string, unknown>): OpInput => ({
  type: "track.update",
  trackId: "trk_captions",
  patch: { captionStyle: style as never },
});

const VERTICAL = { width: 1080, height: 1920 };
const at = 700;

const transitions = [
  "crossfade",
  "fadeBlack",
  "fadeWhite",
  "slideLeft",
  "slideRight",
  "slideUp",
  "slideDown",
  "wipe",
  "zoom",
  "blur",
  "iris",
  "dots",
  "ink",
] as const;

/** One sentence in each script, as the words someone speaks. */
const SCRIPTS = {
  simplified: [
    "我们",
    "用",
    "iPhone",
    "拍摄",
    "视频，",
    "「",
    "三分钟",
    "」",
    "学会",
    "剪辑",
    "！",
  ],
  traditional: ["我們", "用", "手機", "拍攝", "影片，", "佢哋", "喺", "臺灣", "學會", "剪輯", "！"],
  japanese: ["2026", "年", "、", "東京", "で", "ビデオ", "を", "編集", "して", "みましょう", "。"],
  korean: ["서울에서", "찍은", "영상을", "삼 분 만에", "편집하는", "방법을", "알아봅시다!"],
  bengali: ["আমরা", "একসাথে", "সুন্দর", "ভিডিও", "তৈরি", "করতে", "শিখব।"],
  tamil: ["நாம்", "ஒன்றாக", "அழகான", "காணொளிகளை", "உருவாக்கக்", "கற்போம்."],
  telugu: ["మనం", "కలిసి", "అందమైన", "వీడియోలు", "తయారు", "చేయడం", "నేర్చుకుందాం."],
  gujarati: ["આપણે", "સાથે", "મળીને", "સુંદર", "વિડિઓ", "બનાવતાં", "શીખીશું."],
  gurmukhi: ["ਅਸੀਂ", "ਇਕੱਠੇ", "ਸੁੰਦਰ", "ਵੀਡੀਓ", "ਬਣਾਉਣਾ", "ਸਿੱਖਾਂਗੇ।"],
  kannada: ["ನಾವು", "ಒಟ್ಟಿಗೆ", "ಸುಂದರ", "ವೀಡಿಯೊಗಳನ್ನು", "ಮಾಡಲು", "ಕಲಿಯೋಣ."],
  marathi: ["आपण", "एकत्र", "सुंदर", "व्हिडिओ", "तयार", "करायला", "शिकूया."],
  urdu: ["ہم", "2026", "میں", "ایک", "ساتھ", "Studio", "پر", "ٹھیک", "ویڈیو", "بنائیں", "گے۔"],
  signs: [
    "山﨑さんと",
    "髙橋さんは",
    "￥100",
    "，",
    "iPhone",
    "、",
    "25",
    "℃",
    "⑩",
    "㈱",
    "㎡",
    "Ⅱ",
  ],
  malayalam: ["നമുക്ക്", "ഒരുമിച്ച്", "മനോഹരമായ", "വീഡിയോകൾ", "ഉണ്ടാക്കാൻ", "പഠിക്കാം."],
};
const SPACELESS = ["simplified", "traditional", "japanese", "signs"];

/** Named frames that must look the same in Node and in a browser. */
export const SCENES: Array<{ name: string; doc: ProjectDoc; timeMs: number }> = [
  ...(["none", "color", "box", "pop", "karaoke", "reveal"] as const).map((highlight) => ({
    name: `caption-${highlight}`,
    timeMs: at,
    doc: project(
      {
        trk_main: [video("a", { transform: { fit: "cover" } })],
        trk_captions: [caption("This changes everything about editing")],
      },
      VERTICAL,
      [
        captionStyle({
          highlight,
          text: {
            font: "Montserrat",
            weight: 800,
            size: 0.04,
            stroke: { color: "#000000", width: 0.08 },
            shadow: true,
          },
        }),
      ],
    ),
  })),
  ...(
    [
      ["hindi", "क्या आप हिन्दी में वीडियो बनाते हैं", "Poppins"],
      ["tamil", "தமிழ் நிகழ்ச்சி எப்படி இருக்கிறது நண்பர்களே", "Inter"],
      ["arabic", "مرحبا بكم في Studio 2026 الجديد", "Anton"],
      ["latin-in-arabic", "اشتر iPhone 17 Pro الآن", "Poppins"],
      ["borrowed-letters", "Привет Ωμέγα ✓ ♪ ★", "Anton"],
      ["emoji", "Ship it 🚀 today 👩‍💻 😀🔥", "Bebas Neue"],
    ] as const
  ).map(([name, words, font]) => ({
    name,
    timeMs: 1200,
    doc: project({ trk_captions: [caption(words)] }, { background: "#334466" }, [
      captionStyle({ highlight: "box", wordsPerCue: 8, text: { font, size: 0.1, weight: 800 } }),
    ]),
  })),
  ...Object.entries(SCRIPTS).flatMap(([name, words]) =>
    [{ width: 1920, height: 1080 }, VERTICAL].map((canvas) => ({
      name: `script-${name}-${canvas === VERTICAL ? "9x16" : "16x9"}`,
      timeMs: 1200,
      doc: project(
        {
          trk_overlay: [
            text(words.join(SPACELESS.includes(name) ? "" : " "), {
              style: { size: canvas === VERTICAL ? 0.042 : 0.075, weight: 800, maxWidth: 0.8 },
              transform: { y: 0.3 },
            }),
          ],
          trk_captions: [caption("", { words: spoken(words) })],
        },
        { ...canvas, background: "#334466" },
        [
          captionStyle({
            highlight: "karaoke",
            wordsPerCue: 12,
            y: 0.75,
            text: { size: canvas === VERTICAL ? 0.036 : 0.065, maxWidth: 0.8, shadow: true },
          }),
        ],
      ),
    })),
  ),
  ...transitions.map((type) => ({
    name: `transition-${type}`,
    timeMs: 1400,
    doc: project({
      trk_main: [
        video("a", { durationMs: 1000 }),
        video("b", { startMs: 1000, transitionIn: { type, durationMs: 1000 } }),
      ],
    }),
  })),
  {
    name: "graphic-code-japanese",
    timeMs: 5500,
    doc: project({
      trk_main: [
        {
          type: "graphic",
          id: "graphic",
          startMs: 0,
          durationMs: 6000,
          graphic: {
            template: "code",
            theme: "bench",
            content: { title: "ファイルを直す", lines: ["// 直海角骨令", "open()"] },
          },
        },
      ],
    }),
  },
  ...(["title", "number", "list", "lowerThird"] as const).map((template, i) => ({
    name: `graphic-${template}`,
    timeMs: 3000,
    doc: project({
      trk_main: [video("a")],
      trk_overlay: [
        {
          type: "graphic",
          id: "graphic",
          startMs: 0,
          durationMs: 6000,
          graphic: {
            template,
            theme: ["storybook", "bench", "herbarium", "riso"][i],
            content: {
              title: { title: "Why every river *bends*", image: "logo" },
              number: { value: 68.5, suffix: "%", label: "of the city lives near a park" },
              list: {
                heading: "नींद की आदतें",
                items: [{ text: "Same bedtime" }, { text: "शांत कमरा" }],
              },
              lowerThird: { name: "Asha Menon", role: "Founder" },
            }[template],
          },
        },
      ],
    }),
  })),
  {
    name: "graphic-crossfade",
    timeMs: 1500,
    doc: project({
      trk_main: [
        video("a", { durationMs: 1000 }),
        {
          type: "graphic",
          id: "graphic",
          startMs: 1000,
          durationMs: 5000,
          transitionIn: { type: "crossfade", durationMs: 1000 },
          color: { contrast: 0.2, temperature: 0.4 },
          graphic: { template: "title", theme: "signal", content: { title: "One picture" } },
        },
      ],
    }),
  },
  {
    name: "everyday",
    timeMs: 1200,
    doc: project(
      {
        trk_main: [video("a")],
        trk_overlay: [
          text("How we grew to 10,000 readers", {
            style: { font: "Montserrat", size: 0.07, shadow: true },
            transform: { y: 0.15 },
            animateIn: "rise",
          }),
        ],
        trk_captions: [caption("Here is the first thing we changed about our letter")],
      },
      {},
      [captionStyle({ highlight: "pop" })],
    ),
  },
  {
    name: "title",
    timeMs: 2000,
    doc: project({
      trk_main: [video("a", { color: { brightness: -0.3, vignette: 0.6, grain: 0.3 } })],
      trk_overlay: [
        text("Make videos people\nactually finish", {
          style: { font: "Fraunces", size: 0.11, weight: 700, shadow: true, italic: true },
          transform: { y: 0.45 },
        }),
      ],
    }),
  },
  {
    name: "fading-words",
    timeMs: 260,
    doc: project({
      trk_main: [video("a")],
      trk_overlay: [
        text("Words arrive one by one", {
          style: { size: 0.12, stroke: { color: "#000000", width: 0.08 }, shadow: true },
          animateIn: "words",
        }),
      ],
    }),
  },
  {
    name: "lower-third",
    timeMs: 200,
    doc: project({
      trk_main: [video("b", { color: { temperature: 0.7, contrast: 0.3, saturation: 0.4 } })],
      trk_overlay: [
        text("Asha Menon, founder", {
          style: {
            size: 0.05,
            weight: 600,
            color: "#111111",
            background: { color: "#ffd84d", padding: 0.5, radius: 0.3 },
          },
          transform: { x: 0.25, y: 0.85 },
          animateIn: "slide",
        }),
      ],
    }),
  },
  {
    name: "reframed",
    timeMs: at,
    doc: project(
      {
        trk_main: [video("a", { transform: { backdrop: "blur" } })],
        trk_overlay: [
          {
            type: "image",
            id: "logo",
            assetId: "logo",
            startMs: 0,
            durationMs: 5000,
            color: { temperature: -0.8, blur: 8 },
            transform: {
              x: 0.75,
              y: 0.12,
              scale: 0.4,
              crop: { left: 0.2, right: 0.2 },
              keyframes: {
                rotation: [
                  { atMs: 0, value: 0 },
                  { atMs: 1400, value: 90 },
                ],
              },
              opacity: 0.8,
            },
          },
        ],
      },
      VERTICAL,
    ),
  },
  {
    name: "green-screen",
    timeMs: at,
    doc: project({
      trk_main: [video("b")],
      trk_overlay: [video("green", { removeColor: { color: "#12a53d" } })],
    }),
  },
  {
    name: "picture-in-picture",
    timeMs: at,
    doc: project({
      trk_main: [video("b", { color: { blur: 20 } })],
      trk_overlay: [
        {
          ...video("tall"),
          id: "pip",
          transform: { x: 0.8, y: 0.6, scale: 0.6, radius: 0.1, flipX: true, crop: { top: 0.2 } },
        } as ClipInput,
      ],
    }),
  },
];

/** The time of the frame that is `i` frames into the second around a scene's moment. */
export const around = (timeMs: number, i: number) =>
  Math.max(0, timeMs - 400) + ((i % 30) * 1000) / 30;
