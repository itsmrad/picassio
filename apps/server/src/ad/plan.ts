export interface AdPicture {
  id: string;
  width: number;
  height: number;
  /** The product in it, as parts of the picture: middle and size. */
  product: { x: number; y: number; w: number; h: number };
  detail?: { x: number; y: number };
  /** What goes on at the detail. */
  alive?: "flame" | "steam" | "tap";
  isScreen: boolean;
}

export interface AdWords {
  hook: string;
  promise: string;
  /** Short true things, one shot each, and the picture that shows it. */
  points: { text: string; image?: string }[];
  price?: string;
  /** Above the price. */
  priceTitle?: string;
  name: string;
  note?: string;
  action: string;
}

export interface AdShot {
  part: "hook" | "promise" | "point" | "run" | "price" | "end";
  startMs: number;
  durationMs: number;
  variant: "poster" | "full" | "window" | "phone";
  ground: "base" | "alt" | "accent";
  /** When each view begins, from the start of the shot. */
  beats: number[];
  content: Record<string, unknown> & { image: string };
}

/** Share of the ad that each part takes, and the least it needs in milliseconds. */
const SHARE = { hook: 0.6, promise: 1.1, point: 1, run: 0.3, price: 0.7, end: 1.2 };
const LEAST_MS = { hook: 2000, promise: 1800, point: 1500, run: 350, price: 2000, end: 2600 };
const RUN = 3;

/**
 * The shots of an ad: a close first look, one promise, true points, quick cuts, the price, and what to
 * do next. `beats` are the times of the music's beats. Every cut falls on one. Points that do not fit
 * are left out, and named in `left`. `swapped` is a second order of the layouts, so that two ads of one
 * seller do not look the same. `night` is the dark ground of the theme, for words on a whole picture.
 */
export function planAd(
  words: AdWords,
  pictures: AdPicture[],
  beats: number[],
  lengthMs: number,
  { swapped = false, night = "base" }: { swapped?: boolean; night?: "base" | "alt" } = {},
) {
  // What is sold, and for how much, is clear within the first seconds.
  const offer = [words.name, words.price].filter(Boolean).join(", ");
  const said = {
    hook: { title: words.hook, note: offer },
    promise: { title: words.promise },
    run: {},
    price: { title: words.priceTitle ?? "Yours for", price: words.price, note: words.action },
    end: { title: words.name, note: words.note ?? words.price, action: words.action },
  };
  const texts = words.points.map(({ text }) => ({ title: text }));
  const needs = (points: number) =>
    [
      said.hook,
      said.promise,
      ...texts.slice(0, points),
      ...(words.price ? [said.price] : []),
    ].reduce((sum, text) => sum + readingMs(text), Math.max(LEAST_MS.end, readingMs(said.end)));
  let fit = words.points.length;
  while (fit > 0 && needs(fit) > lengthMs * 0.92) fit--;
  const points = words.points.slice(0, fit);
  const hasRun = pictures.length > 1 && lengthMs - needs(fit) > 3000;
  const parts: AdShot["part"][] = [
    "hook",
    "promise",
    ...points.map(() => "point" as const),
    ...(hasRun ? Array<"run">(RUN).fill("run") : []),
    ...(words.price ? ["price" as const] : []),
    "end",
  ];
  const firstPoint = 2;
  const textOf = (part: AdShot["part"], i: number) =>
    part === "point" ? texts[i - firstPoint]! : said[part];
  const least = parts.map((part, i) => Math.max(LEAST_MS[part], readingMs(textOf(part, i))));
  const starts = cutsFor(parts, least, beats, lengthMs);
  const wanted = parts.map((part, i) =>
    part === "point" ? pictures.find((p) => p.id === points[i - firstPoint]!.image) : undefined,
  );
  const choose = pictureFor(pictures, wanted);
  const shots = parts.map((part, i): AdShot => {
    const startMs = starts[i]!;
    const durationMs = (starts[i + 1] ?? lengthMs) - startMs;
    const picture = choose[i]!;
    const { variant, ground, views } = lookOf(part, i % 2 === 1, swapped);
    // The first picture fills the frame, and words stand on it: never words on a plain ground.
    const shape = picture.isScreen && part !== "hook" ? "phone" : variant;
    // A second view needs time to be seen, and lands on a beat too.
    // The first ad picture has little time to win a viewer.
    const half = durationMs * 0.45;
    const middle =
      nearest(beats, startMs + (part === "hook" ? Math.min(half, 1300) : half)) - startMs;
    const two = views.length > 1 && middle > 600 && durationMs - middle > 1000;
    const shown: View[] = two ? views : part === "hook" ? ["product"] : views.slice(0, 1);
    return {
      part,
      startMs,
      durationMs,
      variant: shape,
      ground: shape === "full" ? night : ground,
      beats: two ? [0, middle] : [0],
      content: {
        image: picture.id,
        product: picture.product,
        ...(picture.detail && { detail: picture.detail }),
        ...(picture.alive && {
          alive: part === "hook" && picture.alive === "flame" ? "lighting" : picture.alive,
        }),
        views: [...shown],
        closest: closest(picture),
        ...Object.fromEntries(Object.entries(textOf(part, i)).filter(([, value]) => value)),
      },
    };
  });
  return { shots, left: words.points.slice(fit).map((p) => p.text) };
}

type View = "whole" | "product" | "detail";
type Looks = Pick<AdShot, "variant" | "ground"> & { views: View[] };

function lookOf(part: AdShot["part"], odd: boolean, swapped: boolean): Looks {
  switch (part) {
    case "hook":
      return {
        ...{ variant: "full", ground: "base" },
        views: swapped ? ["product", "detail"] : ["detail", "product"],
      };
    case "promise":
      return {
        ...{ variant: swapped ? "window" : "poster", ground: swapped ? "alt" : "base" },
        views: ["product", "detail"],
      };
    case "point":
      return odd !== swapped
        ? { variant: "poster", ground: "alt", views: ["product"] }
        : { variant: "full", ground: "base", views: ["detail"] };
    case "run":
      return { variant: "poster", ground: "base", views: [odd ? "detail" : "product"] };
    case "price":
      return { variant: "full", ground: "accent", views: ["product"] };
    case "end":
      return { variant: "window", ground: "alt", views: ["product"] };
  }
}

/** Enlarged further than this, a picture looks soft. */
const closest = ({ width, height }: AdPicture) =>
  Math.round(Math.max(1.2, Math.min(4, (Math.min(width, height) / 1080) * 2)) * 100) / 100;

/** How long a viewer needs for these words. Nothing for a shot without any. */
const readingMs = (text: Record<string, string | undefined>) => {
  const count = Object.values(text).join(" ").split(/\s+/).filter(Boolean).length;
  return count ? Math.max(1500, 500 + count * 330) : 0;
};

/** Where each part starts: on a beat, in proportion, with at least the time it needs. */
function cutsFor(parts: AdShot["part"][], least: number[], beats: number[], lengthMs: number) {
  const spare = Math.max(0, lengthMs - least.reduce((sum, ms) => sum + ms, 0));
  const shares = parts.reduce((sum, part) => sum + SHARE[part], 0);
  const starts = [0];
  let at = 0;
  for (const [i, part] of parts.slice(0, -1).entries()) {
    at += least[i]! + (spare * SHARE[part]) / shares;
    const start = nearest(beats, at, starts[i]! + least[i]! * 0.8);
    starts.push(start);
    // Quick cuts follow each other in equal steps, so they start again from the cut itself.
    if (part === "run") at = start;
  }
  return starts;
}

/** The beat nearest to a time, and later than `after`. The time itself without a beat close by. */
function nearest(beats: number[], ms: number, after = 0) {
  const near = beats
    .filter((beat) => beat > after && Math.abs(beat - ms) < 700)
    .sort((a, b) => Math.abs(a - ms) - Math.abs(b - ms))[0];
  return Math.round(near ?? Math.max(ms, after));
}

/** The first picture opens and closes the ad. Between, the same one does not come twice in a row, unless a point asks for it. */
function pictureFor(pictures: AdPicture[], wanted: (AdPicture | undefined)[]) {
  const chosen: AdPicture[] = [];
  const used = new Map<AdPicture, number>();
  wanted.forEach((own, i) => {
    const last = i === wanted.length - 1;
    const before = chosen[i - 1];
    // The one before the last must not be the first picture, which the ad ends on.
    const free = pictures.filter(
      (p) =>
        p !== before &&
        p !== wanted[i + 1] &&
        (pictures.length < 3 || i !== wanted.length - 2 || p !== pictures[0]),
    );
    const next =
      i === 0 || last
        ? pictures[0]!
        : (own ?? free.sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0))[0] ?? pictures[0]!);
    chosen.push(next);
    used.set(next, (used.get(next) ?? 0) + 1);
  });
  return chosen;
}
