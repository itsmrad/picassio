import type { Box } from "./detect.ts";
import type { Look, Sight } from "./look.ts";

/** Decides where a smaller frame looks inside a video. Pure: the same look gives the same plan. */

export interface Size {
  width: number;
  height: number;
}
/** Centre of what is shown, as fractions of the source, and how far it is zoomed in. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}
export interface Move extends View {
  /** Time in the source. */
  atMs: number;
  /** Changes at once, as with a cut. Otherwise the camera glides here from the last move. */
  jump: boolean;
}
/** Where two people sit in a shot, for showing one above the other. */
export interface Pair {
  startMs: number;
  endMs: number;
  people: [Box, Box];
}

interface Point extends Box {
  atMs: number;
  talk: number;
}
/** One face or thing, followed through a shot. */
type Track = Point[];
interface Shot {
  startMs: number;
  endMs: number;
  sights: Sight[];
}

const SHORTEST_TURN_MS = 1500;
/** How far a subject may drift before the camera follows, as a fraction of what is shown. */
const SLACK = 0.12;
/** A face lower than this fraction of the frame is brought closer. */
const SMALL_FACE = 0.15;
const CLOSEST = 1.5;

/** Largest part of the source that has the shape of the frame, as fractions of the source. */
export function windowSize(source: Size, frame: Size) {
  const ratio = frame.width / frame.height / (source.width / source.height);
  return { w: Math.min(1, ratio), h: Math.min(1, 1 / ratio) };
}

export function planCamera(
  look: Look,
  range: { startMs: number; endMs: number },
  source: Size,
  frame: Size,
): Move[] {
  const window = windowSize(source, frame);
  const moves: Move[] = [];
  for (const shot of shots(look, range)) {
    for (const turn of turns(shot, window)) {
      const path = follow(turn.track, window);
      // Cutting into a title card would cut its words, so those are shown whole.
      const zoom = isPlain(shot) ? Math.min(window.w, window.h) : 1;
      const [first, ...rest] = path.length ? path : [{ atMs: turn.startMs, x: 0.5, y: 0.5, zoom }];
      const last = moves.at(-1);
      if (!last || rest.length || distance(last, first!) > 0.01) {
        moves.push({ ...first!, atMs: turn.startMs, jump: true });
      }
      moves.push(...rest.map((view) => ({ ...view, jump: false })));
    }
  }
  return moves;
}

const distance = (a: View, b: View) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.zoom - b.zoom));

/** Shots where two people are too far apart to be shown together. */
export function findPairs(
  look: Look,
  range: { startMs: number; endMs: number },
  source: Size,
  frame: Size,
): Pair[] {
  const window = windowSize(source, frame);
  return shots(look, range).flatMap((shot) => {
    const tracks = mainTracks(shot).filter((t) => t.length >= shot.sights.length * 0.6);
    if (tracks.length !== 2 || fitTogether(tracks, window)) return [];
    const [a, b] = tracks.map(typical).sort((p, q) => p.x - q.x) as [Box, Box];
    return [{ startMs: shot.startMs, endMs: shot.endMs, people: [a, b] as [Box, Box] }];
  });
}

const isPlain = ({ sights }: Shot) =>
  sights.length > 0 && sights.filter((s) => s.plain).length > sights.length * 0.6;

function shots(look: Look, { startMs, endMs }: { startMs: number; endMs: number }): Shot[] {
  const cuts = look.cuts.filter((c) => c > startMs + 100 && c < endMs - 100);
  const edges = [startMs, ...cuts, endMs];
  return edges.slice(1).map((end, i) => ({
    startMs: edges[i]!,
    endMs: end,
    sights: look.sights.filter((s) => s.atMs >= edges[i]! && s.atMs < end),
  }));
}

/** Joins what was seen from moment to moment into tracks. */
function followAll(sights: Sight[], pick: (sight: Sight) => Point[]): Track[] {
  const tracks: Track[] = [];
  for (const sight of sights) {
    const taken = new Set<Track>();
    for (const point of pick(sight)) {
      const near = tracks
        .filter((t) => {
          const last = t.at(-1)!;
          const reach = 0.7 * Math.max(last.w, point.w);
          return !taken.has(t) && sight.atMs - last.atMs <= 1000 && gap(last, point) < reach;
        })
        .sort((a, b) => gap(a.at(-1)!, point) - gap(b.at(-1)!, point))[0];
      if (near) near.push(point);
      else tracks.push([point]);
      taken.add(near ?? tracks.at(-1)!);
    }
  }
  return tracks;
}
const gap = (a: Box, b: Box) => Math.hypot(a.x - b.x, a.y - b.y);

/** The people a shot is about, or, without any, its largest thing. */
function mainTracks(shot: Shot): Track[] {
  const { sights } = shot;
  const lasting = (tracks: Track[]) =>
    tracks.filter((t) => t.at(-1)!.atMs - t[0]!.atMs >= 400 || sights.length < 5);
  const faces = lasting(followAll(sights, (s) => s.faces.map((f) => ({ ...f, atMs: s.atMs }))));
  if (isPlain(shot) && !faces.length) return [];
  if (faces.length) {
    const tallest = Math.max(...faces.map((t) => typical(t).h));
    return faces.filter((t) => typical(t).h > tallest * 0.45);
  }
  const things = (person: boolean) =>
    lasting(
      followAll(sights, (s) =>
        s.things.filter((t) => t.person === person).map((t) => ({ ...t, atMs: s.atMs, talk: 0 })),
      ),
    );
  const people = things(true);
  const found = people.length ? people : things(false);
  const area = (t: Track) => typical(t).w * typical(t).h * t.length;
  return found.sort((a, b) => area(b) - area(a)).slice(0, 1);
}

const median = (values: number[]) =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

function typical(track: Track): Box {
  const of = (key: keyof Box) => median(track.map((p) => p[key]));
  return { x: of("x"), y: of("y"), w: of("w"), h: of("h"), score: of("score") };
}

function fitTogether(tracks: Track[], window: { w: number; h: number }) {
  const boxes = tracks.map(typical);
  const span = (at: "x" | "y", size: "w" | "h") =>
    Math.max(...boxes.map((b) => b[at] + b[size] / 2)) -
    Math.min(...boxes.map((b) => b[at] - b[size] / 2));
  return span("x", "w") <= window.w * 0.92 && span("y", "h") <= window.h * 0.92;
}

/** Who is shown when. People who fit in the frame are shown together, others by who speaks. */
function turns(shot: Shot, window: { w: number; h: number }) {
  const tracks = mainTracks(shot);
  const { startMs } = shot;
  if (tracks.length < 2) return [{ startMs, track: tracks[0] ?? [] }];
  if (fitTogether(tracks, window)) return [{ startMs, track: together(tracks) }];

  const speech = (track: Track, atMs: number) => {
    const near = track.filter((p) => Math.abs(p.atMs - atMs) <= 1000);
    const present = near.some((p) => Math.abs(p.atMs - atMs) <= 500);
    return present ? near.reduce((sum, p) => sum + p.talk, 0) / near.length : -1;
  };
  const result: { startMs: number; track: Track }[] = [];
  let since: number | null = null;
  for (const { atMs } of shot.sights) {
    const scored = tracks.map((track) => ({ track, score: speech(track, atMs) }));
    const loudest = scored.reduce((a, b) => (b.score > a.score ? b : a));
    const current = result.at(-1);
    if (loudest.score < 0) continue;
    if (!current) {
      result.push({ startMs, track: loudest.track });
      continue;
    }
    const score = scored.find((s) => s.track === current.track)!.score;
    if (score < 0) {
      result.push({ startMs: atMs, track: loudest.track });
      since = null;
    } else if (loudest.track !== current.track && loudest.score > score * 1.3) {
      since ??= atMs;
      // Someone who only nods or laughs does not take over.
      const long = (ms: number) => ms >= SHORTEST_TURN_MS;
      if (atMs - since >= 750 && long(since - current.startMs) && long(shot.endMs - since)) {
        result.push({ startMs: since, track: loudest.track });
        since = null;
      }
    } else since = null;
  }
  return result.map((turn, i) => {
    const endMs = result[i + 1]?.startMs ?? shot.endMs;
    return {
      startMs: turn.startMs,
      track: turn.track.filter((p) => p.atMs >= turn.startMs && p.atMs < endMs),
    };
  });
}

/** One track around all of these. */
function together(tracks: Track[]): Track {
  const boxes = tracks.map(typical);
  const edge = (at: "x" | "y", size: "w" | "h", side: 1 | -1) =>
    boxes.map((b) => b[at] + (side * b[size]) / 2);
  const [left, right] = [Math.min(...edge("x", "w", -1)), Math.max(...edge("x", "w", 1))];
  const [top, bottom] = [Math.min(...edge("y", "h", -1)), Math.max(...edge("y", "h", 1))];
  const at = tracks[0]![0]!;
  const h = Math.min(...boxes.map((b) => b.h));
  return [{ ...at, x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h }];
}

/** Camera path for one subject: still while they stay put, then a smooth move after them. */
function follow(track: Track, window: { w: number; h: number }): Omit<Move, "jump">[] {
  if (!track.length) return [];
  const { h, w } = typical(track);
  const closer = h < 0.5 * window.h ? (SMALL_FACE * window.h) / h : 1;
  const zoom = Math.min(CLOSEST, Math.max(1, Math.min(closer, (0.9 * window.w) / w)));
  const shown = { w: window.w / zoom, h: window.h / zoom };
  const keep = (value: number, size: number) => Math.min(1 - size / 2, Math.max(size / 2, value));
  // Eyes sit a little above the middle.
  const aim = track.map((p) => ({
    atMs: p.atMs,
    x: keep(p.x, shown.w),
    y: keep(p.y + shown.h * 0.1, shown.h),
  }));
  const x = steady(
    aim.map((p) => p.x),
    shown.w * SLACK,
  );
  const y = steady(
    aim.map((p) => p.y),
    shown.h * SLACK,
  );
  const path = aim.map((p, i) => ({ atMs: p.atMs, x: x[i]!, y: y[i]!, zoom }));
  return simplify(path, 0.012 * Math.min(1, shown.w * 2));
}

/** Ignores movement within `slack`, and smooths the rest over about a second. */
function steady(values: number[], slack: number): number[] {
  const calm = values.map((_, i) => median(values.slice(Math.max(0, i - 2), i + 3)));
  const middle = median([...calm]);
  if (calm.every((v) => Math.abs(v - middle) <= slack)) return calm.map(() => middle);
  let camera = median(calm.slice(0, 8));
  const held = calm.map((v) => {
    if (v > camera + slack) camera = v - slack;
    else if (v < camera - slack) camera = v + slack;
    return camera;
  });
  return held.map((_, i) => {
    let [sum, weight] = [0, 0];
    for (let d = -8; d <= 8; d++) {
      const share = Math.exp(-(d * d) / 18);
      sum += held[Math.min(held.length - 1, Math.max(0, i + d))]! * share;
      weight += share;
    }
    return sum / weight;
  });
}

/** Drops points that lie on the line between their neighbours, give or take `tolerance`. */
export function simplify<T extends View & { atMs: number }>(path: T[], tolerance: number): T[] {
  if (path.length < 3)
    return path.length === 2 && distance(path[0]!, path[1]!) < tolerance ? [path[0]!] : path;
  const [first, last] = [path[0]!, path.at(-1)!];
  let [farthest, off] = [0, 0];
  for (let i = 1; i < path.length - 1; i++) {
    const p = path[i]!;
    const share = (p.atMs - first.atMs) / (last.atMs - first.atMs);
    const onLine = (key: "x" | "y" | "zoom") => first[key] + (last[key] - first[key]) * share;
    const away = distance(p, { x: onLine("x"), y: onLine("y"), zoom: onLine("zoom") });
    if (away > off) [farthest, off] = [i, away];
  }
  if (off <= tolerance) return distance(first, last) < tolerance ? [first] : [first, last];
  const left = simplify(path.slice(0, farthest + 1), tolerance);
  const right = simplify(path.slice(farthest), tolerance);
  // A still half gives one point; its end is where the next half starts.
  return [...left, ...(left.length === 1 ? [path[farthest]!] : []), ...right.slice(1)];
}
