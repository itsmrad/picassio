import { cssFont, drawableText } from "@picassio/render/fonts";
import { z } from "zod";
import { alpha } from "../color.ts";
import { clamp01, EASE, lerp, noise } from "../ease.ts";
import { type Loop, loopsOf } from "../path.ts";
import { circle, fillBox, roundRect } from "../shapes.ts";
import type { Box, Stage } from "../stage.ts";
import { template, words } from "../template.ts";
import { text } from "../text.ts";
import { isJoinedScript } from "../type.ts";

/**
 * A picture made of simple shapes, for what no other template draws: a cat, a kitchen, a storm.
 * Shapes make a piece, pieces make a thing, and things stand and move in the scene.
 */

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a colour like #1a2b3c");
const place = z.number().min(-4000).max(4000);
const share = z.number().min(0).max(1);

const loops = new Map<string, Loop[] | null>();
/** Read once for each text, because every frame draws it. null when it cannot be read. */
function pathOf(d: string): Loop[] | null {
  let found = loops.get(d);
  if (found === undefined) {
    try {
      found = loopsOf(d);
      const numbers = found.flatMap(({ start, curves }) => [...start, ...curves.flat(2)]);
      if (!numbers.length || !numbers.every(Number.isFinite)) found = null;
    } catch {
      found = null;
    }
    if (loops.size > 5000) loops.clear();
    loops.set(d, found);
  }
  return found;
}

const Shape = z
  .strictObject({
    path: z
      .string()
      .max(1200)
      .regex(/^\s*[Mm]/, "start the path with M")
      .refine((d) => pathOf(d), "write SVG path data, such as M0 0 C10 0 20 10 20 20 Z")
      .optional()
      .describe("SVG path data"),
    oval: z
      .array(place)
      .length(4)
      .optional()
      .describe("middle x, middle y, half width, half height"),
    box: z.array(place).length(4).optional().describe("left, top, width, height"),
    round: z.number().min(0).max(1000).optional().describe("corners of the box"),
    text: words(24)
      .optional()
      .describe("a word on the thing, as on a sign, in the size of its box and the colour of fill"),
    fill: Hex.optional(),
    shade: Hex.optional().describe("colour at the bottom, for a soft shade"),
    line: Hex.optional(),
    width: z.number().min(1).max(120).optional().describe("of the line, 8 if not given"),
    soft: z.boolean().optional().describe("oval that fades out to its edge: light, glow, shade"),
    see: share.optional().describe("0 is clear, 1 is solid"),
  })
  .refine((s) => s.path || s.oval || s.box, "give path, oval, or box")
  .refine((s) => !s.text || s.box, "give the box that the text fills");
type Shape = z.infer<typeof Shape>;

/** Small movements that go on for as long as the scene lasts. */
const MOVES = ["bob", "sway", "breathe", "shake", "spin", "blink", "drift"] as const;
const moving = {
  moves: z.enum(MOVES).optional(),
  every: z.number().min(0.1).max(30).optional().describe("seconds for one movement"),
  much: z.number().min(0).max(3).optional().describe("1 is usual"),
  pivot: z.array(place).length(2).optional().describe("x, y it turns and grows around"),
};

const Name = z.string().trim().min(1).max(40);
const Piece = z.strictObject({
  name: Name.optional(),
  spare: z.boolean().optional().describe("not drawn unless the thing says show"),
  shapes: z.array(Shape).min(1).max(14),
  ...moving,
});
type Piece = z.infer<typeof Piece>;

const ENTERS = ["pop", "drop", "rise", "left", "right", "fade"] as const;
const Act = z.strictObject({
  at: share.describe("when it starts, as a part of the scene"),
  for: z.number().min(0.01).max(1).describe("how long it takes, as a part of the scene"),
  x: place.optional(),
  y: place.optional(),
  size: z.number().min(0).max(10).optional(),
  turn: z.number().min(-1080).max(1080).optional().describe("degrees"),
  how: z.enum(["smooth", "snap", "fall"]).optional(),
  piece: Name.optional().describe(
    "moves only this piece, from where it is, around its pivot: a paw that hits, a door that opens",
  ),
  show: z.array(Name).max(16).optional().describe("spare pieces to draw from here on"),
  hide: z.array(Name).max(16).optional().describe("pieces to leave out from here on"),
});

type Act = z.infer<typeof Act>;

export const Thing = z
  .strictObject({
    name: Name.optional(),
    hide: z.array(Name).max(16).optional().describe("names of pieces to leave out here"),
    show: z.array(Name).max(16).optional().describe("names of spare pieces to draw here"),
    pieces: z.array(Piece).min(1).max(16),
    x: place.default(0).describe("where its own 0,0 comes"),
    y: place.default(0),
    size: z.number().min(0.02).max(10).default(1),
    turn: z.number().min(-360).max(360).default(0).describe("degrees"),
    flip: z.boolean().default(false),
    shadow: z.boolean().optional().describe("a soft shadow, as of cut paper"),
    enter: z.enum(ENTERS).optional(),
    at: share.optional().describe("when it comes in, as a part of the scene"),
    acts: z
      .array(Act)
      .max(8)
      .default([])
      .describe("moves to a new place, size, or turn, or changes how it looks"),
    ...moving,
  })
  .superRefine(({ pieces, hide = [], show = [], acts }, context) => {
    const names = pieces.flatMap(({ name }) => name ?? []);
    const meant = [
      ...hide,
      ...show,
      ...acts.flatMap((act) => [act.piece ?? [], act.hide ?? [], act.show ?? []].flat()),
    ];
    const missing = meant.find((name) => !names.includes(name));
    if (missing === undefined) return;
    const there = names.length ? `Its pieces are: ${names.join(", ")}` : "Its pieces have no names";
    context.addIssue({ code: "custom", message: `there is no piece "${missing}". ${there}` });
  });
type Thing = z.infer<typeof Thing>;

const Lettering = z.strictObject({
  words: words(60),
  box: z.array(place).length(4).describe("left, top, width, height. Letters are as large as fits"),
  color: Hex.optional(),
  plate: Hex.optional().describe("a solid block behind the words"),
  font: z.enum(["display", "text"]).default("display"),
  align: z.enum(["left", "center", "right"]).default("center"),
  turn: z.number().min(-45).max(45).default(0).describe("degrees"),
  enter: z.enum(["pop", "stamp", "slide", "mask", "wipe", "fade", "none"]).default("pop"),
  at: share.default(0),
});
type Lettering = z.infer<typeof Lettering>;

const View = z.strictObject({
  x: place.describe("what is in the middle"),
  y: place,
  zoom: z.number().min(1).max(5),
});

const FRAMES = { tall: [1080, 1920], wide: [1920, 1080], square: [1080, 1080] } as const;

const Content = z.strictObject({
  frame: z
    .enum(["tall", "wide", "square"])
    .default("tall")
    .describe("all places are pixels in it: tall 1080x1920, wide 1920x1080, square 1080x1080"),
  things: z.array(Thing).min(1).max(24).describe("the furthest first, the nearest last"),
  letters: z.array(Lettering).max(6).default([]),
  from: View.optional().describe("camera at the start"),
  to: View.optional().describe("camera at the end"),
});
type Content = z.infer<typeof Content>;

type Ctx = CanvasRenderingContext2D;

function trace(ctx: Ctx, path: Loop[]) {
  ctx.beginPath();
  for (const { start, curves, closed } of path) {
    ctx.moveTo(...start);
    for (const [a, b, end] of curves) ctx.bezierCurveTo(...a, ...b, ...end);
    if (closed) ctx.closePath();
  }
}

/** The box around a shape. Curves stay inside their handles, which is near enough for a shade. */
function boundsOf({ path, oval, box }: Shape): Box {
  if (oval) {
    const [x, y, rx, ry] = oval as [number, number, number, number];
    return { x: x - rx, y: y - ry, w: rx * 2, h: ry * 2 };
  }
  if (!path) {
    const [x, y, w, h] = box as [number, number, number, number];
    return { x, y, w, h };
  }
  const points = pathOf(path)!.flatMap(({ start, curves }) => [start, ...curves.flat()]);
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Belongs to its thing, so it moves, turns, and grows with it. */
function drawText({ ctx, theme, region }: Stage, value: string, box: Box, fill: string) {
  const { family, weight, uppercase } = theme.fonts.display;
  const said = drawableText(uppercase && !isJoinedScript(value) ? value.toUpperCase() : value);
  ctx.font = cssFont(said, family, weight, 100, region);
  const { width } = ctx.measureText(said);
  const size = Math.min((box.w / Math.max(1, width)) * 100, box.h * 0.95);
  ctx.font = cssFont(said, family, weight, size, region);
  ctx.fillStyle = fill;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(said, box.x + box.w / 2, box.y + box.h / 2);
}

function drawShape(s: Stage, shape: Shape) {
  const { ctx } = s;
  const { path, oval, fill, shade, line, width = 8, soft, see = 1 } = shape;
  const box = boundsOf(shape);
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  ctx.save();
  ctx.globalAlpha *= see;
  if (shape.text && shape.box) {
    drawText(s, shape.text, box, fill ?? line ?? "#17171a");
    ctx.restore();
    return;
  }
  if (soft && oval) {
    // A round glow, pressed flat into its oval.
    const r = Math.max(1, Math.abs(box.w) / 2);
    ctx.translate(middle.x, middle.y);
    ctx.scale(1, Math.abs(box.h) / 2 / r);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    glow.addColorStop(0, fill ?? "#ffffff");
    glow.addColorStop(1, alpha(fill ?? "#ffffff", 0));
    ctx.fillStyle = glow;
    circle(ctx, 0, 0, r);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (path) trace(ctx, pathOf(path)!);
  else if (oval) {
    ctx.beginPath();
    ctx.ellipse(middle.x, middle.y, Math.abs(box.w) / 2, Math.abs(box.h) / 2, 0, 0, Math.PI * 2);
  } else roundRect(ctx, box, shape.round ?? 0);
  if (fill) {
    if (shade) {
      const down = ctx.createLinearGradient(0, box.y, 0, box.y + box.h);
      down.addColorStop(0, fill);
      down.addColorStop(1, shade);
      ctx.fillStyle = down;
    } else ctx.fillStyle = fill;
    ctx.fill();
  }
  if (line || !fill) {
    ctx.strokeStyle = line ?? "#17171a";
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  ctx.restore();
}

function middleOf(shapes: Shape[]) {
  const boxes = shapes.map(boundsOf);
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return [(x + right) / 2, (y + bottom) / 2] as const;
}

const EVERY = { bob: 2.4, sway: 2.6, breathe: 3, shake: 0.35, spin: 6, blink: 3.2, drift: 9 };
const BLINK_MS = 150;

/** Sets the canvas to where something that keeps moving is at this moment. */
function keepMoving(
  s: Stage,
  node: Pick<Thing, keyof typeof moving>,
  pivot: readonly number[],
  salt: number,
) {
  const { moves, much = 1 } = node;
  if (!moves) return;
  const { ctx } = s;
  const seconds = node.every ?? EVERY[moves];
  // Two things that move the same way must not move together.
  const turns = s.realMs / 1000 / seconds + (moves === "spin" ? 0 : (salt * 0.37) % 1);
  const wave = Math.sin(turns * Math.PI * 2) * much;
  const [x, y] = [pivot[0]!, pivot[1]!];
  if (moves === "bob") ctx.translate(0, wave * 16);
  if (moves === "drift") ctx.translate(wave * 60, 0);
  if (moves === "shake")
    ctx.translate(noise(turns * 4, salt) * 14 * much, noise(turns * 4, salt + 9) * 10 * much);
  ctx.translate(x, y);
  if (moves === "sway") ctx.rotate((wave * 8 * Math.PI) / 180);
  if (moves === "spin") ctx.rotate(turns * Math.PI * 2);
  if (moves === "breathe") ctx.scale(1 + wave * 0.012, 1 + wave * 0.025);
  if (moves === "blink") {
    const into = ((turns % 1) * seconds * 1000) / BLINK_MS;
    if (into < 1) ctx.scale(1, Math.max(0.08, Math.abs(1 - into * 2)));
  }
  ctx.translate(-x, -y);
}

const HOW = { smooth: EASE.inOut, snap: EASE.back, fall: EASE.in };

/** Where a thing is after the acts that have begun. */
function actedOut(part: number, { x, y, size, turn, acts }: Thing) {
  return after(
    part,
    { x, y, size, turn },
    acts.filter((act) => !act.piece),
  );
}

const inOrder = (acts: Act[]) => [...acts].sort((a, b) => a.at - b.at);

function after(part: number, start: Record<"x" | "y" | "size" | "turn", number>, acts: Act[]) {
  const now = { ...start };
  for (const act of inOrder(acts)) {
    const p = HOW[act.how ?? "smooth"](clamp01((part - act.at) / act.for));
    for (const key of ["x", "y", "size", "turn"] as const) {
      const goal = act[key];
      if (goal !== undefined) now[key] = lerp(now[key], goal, p);
    }
  }
  return { ...now, size: Math.max(0, now.size) };
}

const ENTER_MS = 420;
/** An eye has no shadow of its own. */
const isLarge = (shape: Shape) => {
  const { w, h } = boundsOf(shape);
  return Math.max(w, h) > 90;
};

function drawPiece(s: Stage, piece: Piece, salt: number, { shadow, acts }: Thing) {
  const { ctx } = s;
  const pivot = piece.pivot ?? middleOf(piece.shapes);
  const own = acts.filter((act) => act.piece && act.piece === piece.name);
  ctx.save();
  if (own.length) {
    const now = after(s.realMs / s.durationMs, { x: 0, y: 0, size: 1, turn: 0 }, own);
    ctx.translate(now.x + pivot[0]!, now.y + pivot[1]!);
    ctx.rotate((now.turn * Math.PI) / 180);
    ctx.scale(now.size, now.size);
    ctx.translate(-pivot[0]!, -pivot[1]!);
  }
  keepMoving(s, piece, pivot, salt);
  piece.shapes.forEach((shape, i) => {
    if (shadow && i === 0 && isLarge(shape)) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.28)";
      ctx.shadowBlur = 26 * s.u;
      ctx.shadowOffsetY = 10 * s.u;
      drawShape(s, shape);
      ctx.restore();
    } else drawShape(s, shape);
  });
  ctx.restore();
}

function drawThing(s: Stage, thing: Thing, index: number, frame: readonly [number, number]) {
  const { ctx } = s;
  const startMs = (thing.at ?? 0) * s.durationMs;
  if (s.realMs < startMs) return;
  const p = thing.enter ? clamp01((s.realMs - startMs) / ENTER_MS) : 1;
  const come = thing.enter === "pop" || thing.enter === "drop" ? EASE.back(p) : EASE.out(p);
  const { x, y, size, turn } = actedOut(s.realMs / s.durationMs, thing);
  const away = 1 - come;
  ctx.save();
  if (thing.enter === "left") ctx.translate(-frame[0] * away, 0);
  if (thing.enter === "right") ctx.translate(frame[0] * away, 0);
  if (thing.enter === "drop") ctx.translate(0, -frame[1] * away);
  if (thing.enter === "rise") ctx.translate(0, frame[1] * away);
  if (thing.enter === "fade") ctx.globalAlpha *= p;
  ctx.translate(x, y);
  ctx.rotate((turn * Math.PI) / 180);
  const grown = size * (thing.enter === "pop" ? Math.max(0, come) : 1);
  ctx.scale(thing.flip ? -grown : grown, grown);
  keepMoving(s, thing, thing.pivot ?? [0, 0], index + 1);
  thing.pieces.forEach((piece, i) => {
    if (isDrawn(s.realMs / s.durationMs, thing, piece)) drawPiece(s, piece, index * 7 + i, thing);
  });
  ctx.restore();
}

/** What the camera has in its middle, and how near it is. */
function viewAt(part: number, { from, to }: Content, [w, h]: readonly [number, number]) {
  if (!from && !to) return { x: w / 2, y: h / 2, zoom: 1 };
  const [a, b] = [from ?? to!, to ?? from!];
  const p = EASE.inOut(part);
  const zoom = lerp(a.zoom, b.zoom, p);
  // Never past the edge of the frame.
  const inside = (at: number, length: number) =>
    Math.max(length / zoom / 2, Math.min(length - length / zoom / 2, at));
  return { x: inside(lerp(a.x, b.x, p), w), y: inside(lerp(a.y, b.y, p), h), zoom };
}

/** The last word about a piece counts: that of the thing, then that of each act that has begun. */
function isDrawn(part: number, { hide, show, acts }: Thing, { name, spare }: Piece) {
  let drawn = !spare;
  if (!name) return drawn;
  for (const said of [{ hide, show }, ...inOrder(acts).filter((act) => act.at <= part)]) {
    if (said.hide?.includes(name)) drawn = false;
    if (said.show?.includes(name)) drawn = true;
  }
  return drawn;
}

const FACE = /\b(head|face|ears?|eyes?|mouth|nose|beak|muzzle|snout)\b/i;

export interface Seen {
  name?: string;
  /** In pixels of the drawing's own frame, as the camera shows it. */
  box: Box;
  /** Around its head, eyes, and mouth, when its pieces have such names. */
  face?: Box;
}

/** Where everything in a drawing is at a part of its time, the furthest first. Small movements are left out. */
export function whereThings(value: unknown, part: number): Seen[] {
  const content = Content.parse(value);
  const frame = FRAMES[content.frame];
  const view = viewAt(part, content, frame);
  return content.things.flatMap((thing) => {
    if (part < (thing.at ?? 0)) return [];
    const { x, y, size, turn } = actedOut(part, thing);
    const angle = (turn * Math.PI) / 180;
    const around = (pieces: Piece[]): Box | undefined => {
      const boxes = pieces.flatMap((piece) => piece.shapes.map(boundsOf));
      if (!boxes.length) return undefined;
      const corners = boxes.flatMap((b) =>
        [
          [b.x, b.y],
          [b.x + b.w, b.y],
          [b.x, b.y + b.h],
          [b.x + b.w, b.y + b.h],
        ].map(([cx, cy]) => {
          const [px, py] = [cx! * size * (thing.flip ? -1 : 1), cy! * size];
          const [wx, wy] = [
            x + px * Math.cos(angle) - py * Math.sin(angle),
            y + px * Math.sin(angle) + py * Math.cos(angle),
          ];
          return [
            (wx - view.x) * view.zoom + frame[0] / 2,
            (wy - view.y) * view.zoom + frame[1] / 2,
          ] as const;
        }),
      );
      const [xs, ys] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
      const [left, top] = [Math.min(...xs), Math.min(...ys)];
      return { x: left, y: top, w: Math.max(...xs) - left, h: Math.max(...ys) - top };
    };
    const drawn = thing.pieces.filter((piece) => isDrawn(part, thing, piece));
    const box = around(drawn);
    const face = around(drawn.filter(({ name }) => name && FACE.test(name)));
    return box ? [{ name: thing.name, box, face }] : [];
  });
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function drawLetters(s: Stage, letters: Lettering, scale: number, left: number, top: number) {
  const startMs = letters.at * s.durationMs;
  if (s.realMs < startMs) return;
  const { ctx } = s;
  const [x, y, w, h] = letters.box as [number, number, number, number];
  // Kept clear of the edges, the captions, and what phone apps draw over a video.
  const { safe } = s;
  const free = {
    w: clamp(w * scale, safe.w * 0.15, safe.w),
    h: clamp(h * scale, safe.h * 0.04, safe.h),
  };
  const x0 = clamp(left + x * scale, safe.x, safe.x + safe.w - free.w);
  const y0 = clamp(top + y * scale, safe.y, safe.y + safe.h - free.h);
  // Turned words need more room, so they get smaller.
  const angle = (Math.abs(letters.turn) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const fit = Math.min(
    free.w / (free.w * cos + free.h * sin),
    free.h / (free.w * sin + free.h * cos),
  );
  const room = {
    x: x0 + (free.w * (1 - fit)) / 2,
    y: y0 + (free.h * (1 - fit)) / 2,
    w: free.w * fit,
    h: free.h * fit,
  };
  const [cx, cy] = [room.x + room.w / 2, room.y + room.h / 2];
  const pad = letters.plate ? Math.min(room.w, room.h) * 0.12 : 0;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((letters.turn * Math.PI) / 180);
  ctx.translate(-cx, -cy);
  if (letters.plate) fillBox(ctx, room, letters.plate, 6 * s.u);
  const color = letters.color ?? (letters.plate ? s.textOn(letters.plate) : s.colors.ink);
  text(
    s,
    letters.words,
    { x: room.x + pad, y: room.y + pad, w: room.w - pad * 2, h: room.h - pad * 2 },
    {
      role: letters.font === "display" ? "hero" : "label",
      color,
      // What lies behind is a picture, which only a look can judge.
      on: letters.plate ?? s.textOn(color),
      align: letters.align,
      valign: "middle",
      max: 420,
    },
    { at: letters.enter === "none" ? undefined : startMs, enter: letters.enter, by: "block" },
  );
  ctx.restore();
}

/** A penguin that stands on 0,0. It shows how a figure is built, with a face that can change. */
const PENGUIN: z.input<typeof Piece>[] = [
  {
    name: "feet",
    shapes: [
      { oval: [-70, -12, 72, 26], fill: "#f6a13a", shade: "#d97f1e" },
      { oval: [70, -12, 72, 26], fill: "#f6a13a", shade: "#d97f1e" },
    ],
  },
  {
    name: "body",
    moves: "breathe",
    pivot: [0, 0],
    shapes: [
      {
        path: "M0 -640 C-190 -640 -215 -470 -215 -300 C-215 -90 -130 -20 0 -20 C130 -20 215 -90 215 -300 C215 -470 190 -640 0 -640 Z",
        fill: "#34446e",
        shade: "#1f2a4a",
      },
      {
        path: "M0 -540 C-70 -590 -150 -540 -138 -450 C-128 -390 -160 -340 -160 -250 C-160 -110 -90 -50 0 -50 C90 -50 160 -110 160 -250 C160 -340 128 -390 138 -450 C150 -540 70 -590 0 -540 Z",
        fill: "#fffaf0",
        shade: "#dfe3ee",
      },
      { oval: [-104, -408, 30, 18], fill: "#f7a8a0", see: 0.7 },
      { oval: [104, -408, 30, 18], fill: "#f7a8a0", see: 0.7 },
      { path: "M-34 -436 Q0 -462 34 -436 Q0 -388 -34 -436 Z", fill: "#f6a13a", shade: "#d97f1e" },
    ],
  },
  {
    name: "wing",
    moves: "sway",
    pivot: [-196, -380],
    shapes: [
      {
        path: "M-190 -400 C-290 -330 -300 -220 -268 -160 C-220 -190 -180 -270 -176 -340 Z",
        fill: "#2a3860",
      },
    ],
  },
  {
    name: "eyes open",
    moves: "blink",
    shapes: [
      { oval: [-64, -486, 24, 28], fill: "#1a2036" },
      { oval: [64, -486, 24, 28], fill: "#1a2036" },
      { oval: [-56, -496, 8, 9], fill: "#ffffff" },
      { oval: [72, -496, 8, 9], fill: "#ffffff" },
    ],
  },
  {
    name: "eyes happy",
    spare: true,
    shapes: [
      {
        path: "M-90 -478 Q-64 -512 -38 -478 M38 -478 Q64 -512 90 -478",
        line: "#1a2036",
        width: 14,
      },
    ],
  },
];

const example: z.input<typeof Content> = {
  things: [
    {
      pieces: [
        { shapes: [{ box: [0, 0, 1080, 1920], fill: "#5d7ea8", shade: "#b9cbd8" }] },
        { shapes: [{ oval: [540, 1480, 900, 260], fill: "#8fb0c4", shade: "#5f86a3" }] },
        { shapes: [{ oval: [540, 1500, 330, 46], fill: "#3e627f", see: 0.5 }] },
      ],
    },
    {
      x: 540,
      y: 340,
      moves: "drift",
      shadow: true,
      pieces: [
        {
          shapes: [
            {
              path: "M-300 60 C-380 60 -380 -60 -280 -60 C-270 -160 -120 -190 -70 -110 C0 -200 170 -170 180 -60 C300 -80 340 60 250 60 Z",
              fill: "#eef3f7",
              shade: "#a9bccb",
            },
          ],
        },
      ],
    },
    {
      name: "rain",
      acts: [{ at: 0, for: 1, y: 420 }],
      pieces: [
        {
          shapes: [
            {
              path: "M250 260 l-14 60 M420 120 l-14 60 M600 300 l-14 60 M780 160 l-14 60 M300 560 l-14 60 M820 600 l-14 60 M200 820 l-14 60 M900 900 l-14 60",
              line: "#e6f1f8",
              width: 9,
              see: 0.75,
            },
          ],
        },
      ],
    },
    {
      name: "penguin",
      x: 540,
      y: 1490,
      shadow: true,
      enter: "rise",
      pieces: PENGUIN,
      acts: [
        { at: 0.55, for: 0.12, y: 1430, how: "snap", hide: ["eyes open"], show: ["eyes happy"] },
        { at: 0.55, for: 0.12, piece: "wing", turn: 50, how: "snap" },
        { at: 0.7, for: 0.1, y: 1490, how: "fall" },
        { at: 0.7, for: 0.1, piece: "wing", turn: 0 },
      ],
    },
  ],
  letters: [{ words: "Rain. Finally.", box: [90, 520, 900, 150], color: "#fffaf0", at: 0.2 }],
  from: { x: 540, y: 960, zoom: 1 },
  to: { x: 540, y: 1000, zoom: 1.06 },
};

export const drawing = template({
  id: "drawing",
  title: "Drawing",
  useFor:
    "A scene you draw yourself, with a figure, a place, and things that move: for a story, a joke, or anything no other template shows. Build figures from pieces, so that a tail or an eye can move alone.",
  variants: { scene: "what the content draws" },
  content: Content,
  example: Content.parse(example),
  minMs: 400,
  idealMs: () => 3000,
  overlay: true,
  ownPlate: true,
  pictured: true,
  draw(s, c) {
    const { ctx } = s;
    const frame = FRAMES[c.frame];
    // The drawing covers the frame, whatever the shape of the video is.
    const scale = Math.max(s.w / frame[0], s.h / frame[1]);
    const [left, top] = [(s.w - frame[0] * scale) / 2, (s.h - frame[1] * scale) / 2];
    if (!s.overlay) fillBox(ctx, { x: 0, y: 0, w: s.w, h: s.h }, s.colors.bg);
    ctx.save();
    ctx.translate(left, top);
    ctx.scale(scale, scale);
    const view = viewAt(s.realMs / s.durationMs, c, frame);
    ctx.translate(frame[0] / 2, frame[1] / 2);
    ctx.scale(view.zoom, view.zoom);
    ctx.translate(-view.x, -view.y);
    c.things.forEach((thing, i) => {
      drawThing(s, thing, i, frame);
    });
    ctx.restore();
    for (const letters of c.letters) drawLetters(s, letters, scale, left, top);
  },
});
