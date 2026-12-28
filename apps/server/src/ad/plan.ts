export interface AdPicture {
  id: string;
  width: number;
  height: number;
  /** The product in it, as parts of the picture: middle and size. */
  product: { x: number; y: number; w: number; h: number };
  detail?: { x: number; y: number };
  isScreen: boolean;
}

export interface AdWords {
  hook: string;
  promise: string;
  /** Short true things, one shot each. */
  points: string[];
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
const SHARE = { hook: 1.15, promise: 1.1, point: 0.75, run: 0.3, price: 1, end: 1.35 };
const LEAST_MS = { hook: 1800, promise: 1800, point: 1400, run: 350, price: 1800, end: 2600 };
const RUN = 3;

/**
 * The shots of an ad: a close first look, one promise, true points, quick cuts, the price, and what to
 * do next. `beats` are the times of the music's beats. Every cut falls on one. Points that do not fit
 * are left out, and named in `left`.
 */
export function planAd(words: AdWords, pictures: AdPicture[], beats: number[], lengthMs: number) {
  const needs = (points: number) =>
    LEAST_MS.hook +
    LEAST_MS.promise +
    points * LEAST_MS.point +
    (words.price ? LEAST_MS.price : 0) +
    LEAST_MS.end;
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
  const starts = cutsFor(parts, beats, lengthMs);

  const choose = pictureFor(pictures, parts);
  let point = 0;
  const shots = parts.map((part, i): AdShot => {
    const startMs = starts[i]!;
    const durationMs = (starts[i + 1] ?? lengthMs) - startMs;
    const picture = choose[i]!;
    const text = {
      hook: { title: words.hook },
      promise: { title: words.promise },
      point: { title: part === "point" ? points[point++] : undefined },
      run: {},
      price: { title: words.priceTitle ?? "Yours for", price: words.price },
      end: { title: words.name, note: words.note, action: words.action },
    }[part];
    const { variant, ground, views } = lookOf(part, i % 2 === 1);
    // A second view needs time to be seen, and lands on a beat too.
    const middle = nearest(beats, startMs + durationMs * 0.45) - startMs;
    const two = views.length > 1 && middle > 600 && durationMs - middle > 1000;
    const shown: View[] = two ? views : part === "hook" ? ["product"] : views.slice(0, 1);
    return {
      part,
      startMs,
      durationMs,
      variant: picture.isScreen ? "phone" : variant,
      ground,
      beats: two ? [0, middle] : [0],
      content: {
        image: picture.id,
        product: picture.product,
        ...(picture.detail && { detail: picture.detail }),
        views: [...shown],
        closest: closest(picture),
        ...Object.fromEntries(Object.entries(text).filter(([, value]) => value)),
      },
    };
  });
  return { shots, left: words.points.slice(fit) };
}

type View = "whole" | "product" | "detail";
type Looks = Pick<AdShot, "variant" | "ground"> & { views: View[] };

function lookOf(part: AdShot["part"], odd: boolean): Looks {
  switch (part) {
    case "hook":
      return { variant: "full", ground: "base", views: ["detail", "product"] };
    case "promise":
      return { variant: "poster", ground: "base", views: ["product", "detail"] };
    case "point":
      return odd
        ? { variant: "poster", ground: "alt", views: ["product"] }
        : { variant: "full", ground: "base", views: ["detail"] };
    case "run":
      return { variant: "poster", ground: "base", views: [odd ? "detail" : "product"] };
    case "price":
      return { variant: "window", ground: "accent", views: ["product"] };
    case "end":
      return { variant: "window", ground: "alt", views: ["product"] };
  }
}

/** Enlarged further than this, a picture looks soft. */
const closest = ({ width, height }: AdPicture) =>
  Math.round(Math.max(1.2, Math.min(4, (Math.min(width, height) / 1080) * 2)) * 100) / 100;

/** Where each part starts: on a beat, in proportion, with at least the time it needs. */
function cutsFor(parts: AdShot["part"][], beats: number[], lengthMs: number) {
  const spare = lengthMs - parts.reduce((sum, part) => sum + LEAST_MS[part], 0);
  const shares = parts.reduce((sum, part) => sum + SHARE[part], 0);
  const starts = [0];
  let at = 0;
  for (const [i, part] of parts.slice(0, -1).entries()) {
    at += LEAST_MS[part] + (Math.max(0, spare) * SHARE[part]) / shares;
    const after = starts[i]! + LEAST_MS[part] * 0.8;
    const start = nearest(beats, at, after);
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

/** The first picture opens and closes the ad. Between, the same one never comes twice in a row. */
function pictureFor(pictures: AdPicture[], parts: AdShot["part"][]) {
  const chosen: AdPicture[] = [];
  const used = new Map<AdPicture, number>();
  parts.forEach((_, i) => {
    const last = i === parts.length - 1;
    const before = chosen[i - 1];
    // The one before the last must not be the first picture, which the ad ends on.
    const free = pictures.filter(
      (p) => p !== before && (pictures.length < 3 || i !== parts.length - 2 || p !== pictures[0]),
    );
    const next =
      i === 0 || last
        ? pictures[0]!
        : (free.sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0))[0] ?? pictures[0]!);
    chosen.push(next);
    used.set(next, (used.get(next) ?? 0) + 1);
  });
  return chosen;
}
