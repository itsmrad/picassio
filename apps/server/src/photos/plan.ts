import type { Transform } from "@picassio/core";
import type { Size } from "../smart/camera.ts";
import { windowSize } from "../smart/camera.ts";

/** Turns photos into shots: how long each is seen, and how the camera moves in it. Pure. */

/** A rectangle by its centre and size, as fractions of the photo. */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Photo extends Size {
  /** Whole heads, hair included. */
  heads: Area[];
  /** Whole people, animals, boats, and other things, the largest first. */
  things: (Area & { person?: boolean })[];
  /** What the photo is about, when somebody said so. */
  focus?: { x: number; y: number };
  /** Only what the photo is about, from near. */
  close?: boolean;
  /** Shows the same shape as the photo before, such as boat after boat. */
  match?: boolean;
  /** Milliseconds that the words on it need. */
  readingMs?: number;
}
export interface View {
  x: number;
  y: number;
  zoom: number;
}
export interface Shot {
  /** Index of the photo. */
  photo: number;
  /** In beats from the start. */
  from: number;
  to: number;
}

/** What is seen of a face is less than the head. */
export function headOf(face: Area): Area {
  const [w, h] = [face.w * 1.5, face.h * 1.7];
  return { x: face.x, y: face.y - face.h * 0.2, w, h };
}

const sides = (a: Area) => ({
  left: a.x - a.w / 2,
  right: a.x + a.w / 2,
  top: a.y - a.h / 2,
  bottom: a.y + a.h / 2,
});

export function around(areas: Area[]): Area {
  const all = areas.map(sides);
  const left = Math.max(0, Math.min(...all.map((a) => a.left)));
  const right = Math.min(1, Math.max(...all.map((a) => a.right)));
  const top = Math.max(0, Math.min(...all.map((a) => a.top)));
  const bottom = Math.min(1, Math.max(...all.map((a) => a.bottom)));
  return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top };
}

/** The part of the photo that a view shows, as fractions of the photo. */
export function shown(view: View, photo: Size, frame: Size): Area {
  const window = windowSize(photo, frame);
  return { x: view.x, y: view.y, w: window.w / view.zoom, h: window.h / view.zoom };
}

/** Where something in the photo is on the screen, as fractions of the screen. */
function onScreen(area: Area, view: View, photo: Size, frame: Size): Area {
  const now = shown(view, photo, frame);
  return {
    x: (area.x - now.x) / now.w + 0.5,
    y: (area.y - now.y) / now.h + 0.5,
    w: area.w / now.w,
    h: area.h / now.h,
  };
}

const isIn = ({ x, y }: { x: number; y: number }, area: Area) =>
  Math.abs(x - area.x) <= area.w / 2 && Math.abs(y - area.y) <= area.h / 2;

/** The person or thing that the photo is about, whole. */
export function subjectOf({ focus, heads, things }: Photo): Area | undefined {
  const [head] = heads;
  if (focus) return things.find((t) => isIn(focus, t)) ?? { ...focus, w: 0, h: 0 };
  return (head && things.find((t) => t.person && isIn(head, t))) ?? head ?? things[0];
}

/** Whether the edge of the picture goes through this. Outside altogether is not cut. */
export function isCut(area: Area, frame: Area): boolean {
  const [a, f] = [sides(area), sides(frame)];
  // An area can reach past the photo itself, where there is nothing to lose.
  const [left, right] = [Math.max(0, a.left), Math.min(1, a.right)];
  const [top, bottom] = [Math.max(0, a.top), Math.min(1, a.bottom)];
  if (right <= f.left || left >= f.right || bottom <= f.top || top >= f.bottom) return false;
  const near = 0.001;
  return (
    left < f.left - near || right > f.right + near || top < f.top - near || bottom > f.bottom + near
  );
}

/** How far the camera goes across a wide photo, as part of the photo. */
const TRAVELS = [0.2, 0.15, 0.1, 0.06, 0];
/** Faster than this in a second and a photo is a blur. */
const FASTEST = 0.09;
/** Towards people the camera goes further than towards a view. */
const PUSH = { person: 1.16, view: 1.08 };
const CLOSE = 1.7;
/** A photo may be enlarged this much beyond its own pixels. */
const SOFT = 1.3;
/** Room between a head and the edge, as part of what is seen. */
const MARGIN = 0.06;

/** How a photo comes into the video. */
export interface Shown {
  /** Which one it is, so that neighbours do not move alike. */
  turn?: number;
  lengthMs?: number;
  /** Where the subject of the photo before was on the screen when it left. */
  before?: Area;
}

/**
 * Where the camera begins and ends. It ends on what the photo is about, and comes from the side
 * where there is more to see. Heads that fit are whole from the first moment to the last, and it
 * rests where nobody is cut in half by the edge.
 */
export function cameraFor(
  photo: Photo,
  frame: Size,
  { turn = 0, lengthMs = 3000, before }: Shown = {},
): [View, View] {
  const matched = photo.match && before && matching(photo, frame, before);
  if (matched) return matched;
  const window = windowSize(photo, frame);
  const { focus } = photo;
  const heads =
    photo.close && focus
      ? photo.heads.toSorted((a, b) => distance(a, focus) - distance(b, focus)).slice(0, 1)
      : photo.heads;
  const keep = heads.length ? around(heads) : undefined;
  const thing = photo.things[0];
  const subject = focus ?? keep ?? thing ?? { x: 0.5, y: 0.5 };
  const hasSubject = !!(focus ?? keep ?? thing);
  const room = { w: window.w * (1 - 2 * MARGIN), h: window.h * (1 - 2 * MARGIN) };

  // More people than the picture has room for: from one end of the row to the other.
  if (keep && keep.w > room.w) {
    const y = inside(keep.y, window.h);
    // Shoulders and arms are wider than heads, and somebody may carry a child.
    const people = photo.things.filter((t) => t.person && heads.some((head) => shared(head, t)));
    const all = around([...heads, ...people]);
    const end = (side: 1 | -1): View => ({
      x: inside(all.x + side * (all.w / 2 - window.w * (0.5 - MARGIN)), window.w),
      y,
      zoom: 1,
    });
    return turn % 2 ? [end(1), end(-1)] : [end(-1), end(1)];
  }

  const at = (x: number, zoom: number): View => {
    const [w, h] = [window.w / zoom, window.h / zoom];
    // Eyes sit a little above the middle.
    const y = hasSubject ? subject.y + h * 0.06 : 0.5;
    let [cx, cy] = [inside(x, w), inside(y, h)];
    if (keep) {
      cx = inside(holding(cx, keep.x, keep.w, w), w);
      cy = inside(holding(cy, keep.y, keep.h, h), h);
    }
    return { x: cx, y: cy, zoom };
  };
  const whole = subjectOf(photo);
  /** How bad the edges look: people first, then boats and the like. */
  const lost = (view: View) => {
    const now = shown(view, photo, frame);
    const cut = photo.things.filter((t) => isCutAcross(t, now));
    return cut.reduce((sum, t) => {
      const weight = (t.person ? 1 : 0.3) * (0.3 + t.h);
      // An arm of somebody else is worse than a sleeve missing from whom this is about.
      const missing = 1 - shared(t, { ...now, y: t.y, h: t.h }) / (t.w * t.h);
      return sum + weight * (t === whole ? missing : 1);
    }, 0);
  };
  const best = (views: View[], from: number) =>
    views.reduce((a, b) => {
      const cost = (v: View) => lost(v) + 2 * Math.abs(v.x - from);
      return cost(b) < cost(a) - 1e-6 ? b : a;
    });
  // As near as whole heads allow. A close face is not brought closer still.
  const nearest = keep ? Math.min(room.h / keep.h, room.w / keep.w) : Number.POSITIVE_INFINITY;
  const hasPeople = heads.length > 0 || !!thing?.person;
  const wide = photo.close ? Math.max(1, Math.min(CLOSE, sharpest(photo, frame), nearest)) : 1;
  const zoom = Math.max(wide, Math.min(wide * (hasPeople ? PUSH.person : PUSH.view), nearest));
  if (window.w / wide > 0.8) {
    const views: [View, View] = [at(subject.x, wide), at(subject.x, zoom)];
    // Every other one draws back, so that a row of them does not breathe alike.
    return turn % 2 && !keep ? [views[1], views[0]] : views;
  }
  const near = Array.from({ length: 21 }, (_, i) => subject.x + (i - 10) * 0.012);
  const wanted = at(subject.x, zoom).x;
  const end = best(
    [wanted, ...near].map((x) => at(x, zoom)),
    wanted,
  );
  const from = end.x > 0.501 || (end.x > 0.499 && turn % 2) ? -1 : 1;
  const most = (FASTEST * lengthMs) / 1000;
  const starts = [from, -from].flatMap((side) =>
    TRAVELS.map((t) => at(end.x + (side * Math.min(t, most)) / wide, wide)),
  );
  // As far as nobody is in the way, because the first picture is seen for as long as the last.
  const start = starts.reduce((a, b) => {
    const cost = (v: View) => lost(v) - 1.5 * Math.abs(v.x - end.x);
    return cost(b) < cost(a) - 1e-6 ? b : a;
  });
  return [start, end];
}

/** How near the camera can come before the photo looks soft. */
const sharpest = (photo: Size, frame: Size) =>
  ((windowSize(photo, frame).w * photo.width) / frame.width) * SOFT;

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

/** Begins with the subject as large as the one before, and in the same place. */
function matching(photo: Photo, frame: Size, before: Area): [View, View] | undefined {
  const window = windowSize(photo, frame);
  const subject = subjectOf(photo);
  if (!subject) return;
  const same = subject.h && before.h ? (before.h * window.h) / subject.h : 1;
  // A little nearer than needed, so that there is room to move it up and down.
  const zoom = Math.min(1.6, sharpest(photo, frame), Math.max(1.15, same));
  const view = (zoom: number): View => {
    const [w, h] = [window.w / zoom, window.h / zoom];
    const x = inside(subject.x - (before.x - 0.5) * w, w);
    return { x, y: inside(subject.y - (before.y - 0.5) * h, h), zoom };
  };
  const views: [View, View] = [view(zoom), view(zoom * 1.06)];
  const isWhole = views.every((v) => photo.heads.every((h) => !isCut(h, shown(v, photo, frame))));
  return isWhole ? views : undefined;
}

/** The left or right edge goes through this. Legs may leave the picture at the bottom. */
const isCutAcross = (area: Area, frame: Area) =>
  isCut({ ...area, y: frame.y, h: 0.001 }, { ...frame, h: 1 });

const inside = (centre: number, size: number) =>
  size >= 1 ? 0.5 : Math.min(1 - size / 2, Math.max(size / 2, centre));

/** Moves a window of this size as little as needed to hold something whole. */
function holding(centre: number, x: number, length: number, size: number) {
  const slack = Math.max(0, size / 2 - length / 2 - size * MARGIN);
  return Math.min(x + slack, Math.max(x - slack, centre));
}

const round = (value: number) => Math.round(value * 1e4) / 1e4;

/** Keyframes for a photo that fills the picture. The first moment moves faster, as on a beat. */
export function moving(
  views: [View, View],
  photo: Size,
  frame: Size,
  lengthMs: number,
): Partial<Transform> {
  const [from, to] = views.map((view) => {
    const { x, y } = onScreen({ x: 0.5, y: 0.5, w: 1, h: 1 }, view, photo, frame);
    return { x: round(x), y: round(y), scale: round(view.zoom) };
  }) as [Place, Place];
  return { fit: "cover", ...between(from, to, lengthMs) };
}

/** Someone in front comes closer than what is behind them by this much. */
const PARTING = 1.07;

/** Who in this photo can come out of it: large, and seen from the first moment to the last. */
export function inFront(photo: Photo, views: [View, View], frame: Size): Area | undefined {
  const one = subjectOf(photo) as Photo["things"][number] | undefined;
  if (!one?.person) return;
  const seen = views.map((view) => onScreen(one, view, photo, frame));
  if (!seen.every((s) => s.h > 0.3 && s.x > 0.15 && s.x < 0.85)) return;
  const area = sides(around([{ ...one, w: one.w + one.h * 0.12, h: one.h * 1.12 }]));
  // Somebody beside them stays in the photo.
  for (const other of photo.things) {
    // Someone small behind them is no part of the cut-out.
    const isNear = other.person && other.h > one.h * 0.4;
    if (!isNear || other === one || !shared(other, one)) continue;
    if (other.x > one.x) area.right = Math.min(area.right, sides(other).left);
    else area.left = Math.max(area.left, sides(other).right);
  }
  const { left, right, top, bottom } = area;
  if (right - left < one.w * 0.9) return;
  return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top };
}

/** Keyframes for a cut-out of `area`, which lies on the same photo moving by `views`. */
export function parting(
  area: Area,
  views: [View, View],
  photo: Size,
  frame: Size,
  lengthMs: number,
): Partial<Transform> {
  // How large the cut-out is drawn at a scale of 1: whole, and as large as fits.
  const [w, h] = [area.w * photo.width, area.h * photo.height];
  const fits = Math.min(frame.width / w, frame.height / h);
  const [from, to] = views.map((view, i) => {
    const seen = onScreen(area, view, photo, frame);
    const scale = ((seen.w * frame.width) / (w * fits)) * (i ? PARTING : 1);
    return { x: round(seen.x), y: round(seen.y), scale: round(scale) };
  }) as [Place, Place];
  const { left, right, top, bottom } = sides(area);
  return {
    fit: "contain",
    crop: {
      left: round(left),
      right: round(1 - right),
      top: round(top),
      bottom: round(1 - bottom),
    },
    ...between(from, to, lengthMs),
  };
}

type Place = { x: number; y: number; scale: number };

function between(from: Place, to: Place, lengthMs: number): Partial<Transform> {
  const quick = Math.min(350, Math.round(lengthMs * 0.25));
  const frames = (key: "x" | "y" | "scale") =>
    Math.abs(from[key] - to[key]) < 1e-3
      ? []
      : [
          { atMs: 0, value: from[key], ease: "linear" as const },
          {
            atMs: quick,
            value: round(from[key] + (to[key] - from[key]) * 0.35),
            ease: "out" as const,
          },
          { atMs: lengthMs, value: to[key], ease: "linear" as const },
        ];
  return {
    ...from,
    keyframes: { x: frames("x"), y: frames("y"), scale: frames("scale") },
  };
}

/** Beats in a bar. Photos change with a bar, in the middle of one, or on each beat when they are quick. */
const BAR = 4;
/** From this length on, half a bar is enough for a view. Otherwise every photo would stay equally long. */
const LONG_BAR_MS = 2000;
/** Less than this and a photo is only a flash. */
const SHORTEST_MS = 500;
/** The last photo stays at least this long. */
const LAST_MS = 2800;
/** Photos with people as near as this are never quick. */
export const NEAR = 0.2;
/** And they stay at least this long. */
const NEAR_MS = 1700;
/** Beats of quick photos that share a bar, by how many there are. */
const QUICK = [[BAR], [BAR], [2, 2], [2, 1, 1], [1, 1, 1, 1]];

/** When each photo is seen. `beatMs` is the length of a beat, `wantedMs` how long all may take. */
export function timing(
  photos: Photo[],
  beatMs: number,
  wantedMs = usualLength(photos.length),
): Shot[] {
  // People are held longer, and views without them pass more quickly.
  const byPeople = photos
    .map((_, i) => i)
    .sort((a, b) => nearness(photos[b]!) - nearness(photos[a]!));
  const plans = photos.map((_, most) => shots(photos, beatMs, new Set(byPeople.slice(0, most))));
  const off = (plan: Shot[]) => Math.abs(plan.at(-1)!.to * beatMs - wantedMs);
  return plans.reduce((best, plan) => (off(plan) < off(best) ? plan : best));
}

/** How large the people in it are. */
export const nearness = ({ heads, things, close }: Photo) =>
  (close ? CLOSE : 1) *
  Math.max(0, ...heads.map((h) => h.h * 3), ...things.map((t) => (t.person ? t.h * 0.5 : 0)));

/** Less than two seconds for each photo. More photos than fit into half a minute change faster. */
const usualLength = (count: number) => Math.min(30_000, Math.max(7_000, 3_000 + count * 1_400));

function shots(photos: Photo[], beatMs: number, held: Set<number>): Shot[] {
  const result: Shot[] = [];
  const last = photos.length - 1;
  let at = 0;
  const add = (beats: number) => {
    result.push({ photo: result.length, from: at, to: at + beats });
    at += beats;
  };
  const isQuick = (i: number) =>
    i > 0 && i < last && !held.has(i) && !photos[i]!.readingMs && nearness(photos[i]!) < NEAR;
  const bar = BAR * beatMs >= LONG_BAR_MS ? BAR / 2 : BAR;
  const most = [4, 2, 1].find((n) => n === 1 || (BAR / n) * beatMs >= SHORTEST_MS)!;
  while (result.length <= last) {
    const i = result.length;
    let quick = 0;
    while (quick < most && isQuick(i + quick)) quick++;
    if (quick > 1) {
      for (const beats of QUICK[quick]!) add(beats);
    } else {
      const isHeld = held.has(i) || nearness(photos[i]!) >= NEAR;
      const needsMs = Math.max(
        photos[i]!.readingMs ?? 0,
        isHeld ? NEAR_MS : 0,
        i === last ? LAST_MS : 0,
      );
      add(bar * Math.max(1, Math.ceil(needsMs / (bar * beatMs) - 0.1)));
    }
  }
  return result;
}

/** Where the subject is on the screen when the photo leaves. */
export function leaves(photo: Photo, [, end]: [View, View], frame: Size): Area | undefined {
  const subject = subjectOf(photo);
  return subject && onScreen(subject, end, photo, frame);
}

/** Heights of the middle of a text that no phone app covers, the best one first. */
const HEIGHTS = [0.24, 0.2, 0.3, 0.36, 0.56, 0.5, 0.43];

/** Where words of this height cover the least of heads and things while the camera moves. */
export function textHeight(photo: Photo, views: [View, View], frame: Size, height: number): number {
  const covered = (y: number) => {
    const band = { x: 0.5, y, w: 1, h: height };
    let sum = 0;
    for (const view of views) {
      const seen = (area: Area) => onScreen(area, view, photo, frame);
      for (const head of photo.heads) sum += 10 * shared(band, seen(head));
      for (const thing of photo.things.slice(0, 3)) sum += shared(band, seen(thing));
      if (photo.focus)
        sum += 0.1 * Math.max(0, 0.15 - Math.abs(seen({ ...photo.focus, w: 0, h: 0 }).y - y));
    }
    return sum;
  };
  return HEIGHTS.reduce((best, y) => (covered(y) < covered(best) - 1e-4 ? y : best));
}

function shared(a: Area, b: Area): number {
  const [p, q] = [sides(a), sides(b)];
  const w = Math.min(p.right, q.right) - Math.max(p.left, q.left);
  const h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
  return Math.max(0, w) * Math.max(0, h);
}
