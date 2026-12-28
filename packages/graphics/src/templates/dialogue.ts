import { z } from "zod";
import { backdrop } from "../art.ts";
import { contrast, readable } from "../color.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import {
  backOf,
  CAST,
  faceAt,
  MOODS,
  type Mood,
  NAMES,
  person,
  talking,
  talkingPose,
  topOf,
} from "../people.ts";
import { distance, type Land, landOf, PLACES, prop, room, weather } from "../scenery.ts";
import { circle, type Point, panel, trace } from "../shapes.ts";
import type { Box, Stage } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Content = z
  .strictObject({
    people: z
      .array(z.strictObject({ look: z.enum(NAMES), name: words(20).optional() }))
      .min(1)
      .max(2)
      .describe("who is there. The same look is the same person in every scene"),
    place: z.enum(["room", ...PLACES]).optional(),
    lines: z
      .array(
        z.strictObject({
          by: z.int().min(0).max(1).optional().describe("which of the people says it, 0 or 1"),
          text: words(90),
          mood: z.enum(MOODS).optional(),
          cue,
        }),
      )
      .min(1)
      .max(5),
  })
  .refine((c) => c.lines.every((l) => (l.by ?? 0) < c.people.length), {
    error: "there is only one person, who must say every line",
    path: ["lines"],
  });
type Content = z.infer<typeof Content>;

export const dialogue = template({
  id: "dialogue",
  title: "Dialogue",
  useFor:
    "One or two drawn people in a place who say up to 5 short lines, with moving mouths and faces that show how they feel: a story, a question and its answer, both sides of an argument.",
  variants: {
    talk: "speech bubbles",
    think: "thought bubbles: what someone hopes, fears, or plans",
  },
  content: Content,
  example: {
    people: [{ look: "maya" }, { look: "leo" }],
    place: "room",
    lines: [
      { by: 0, text: "We paid the loan back *twice*. Why do we still owe money?", mood: "worried" },
      { by: 1, text: "Because the interest was paid first. The loan never got smaller." },
    ],
  },
  minMs: 2600,
  idealMs: (c) => Math.max(1200 + 2200 * c.lines.length, readingMs(c)),
  items: (c) => c.lines,
  suits: () => ["talk"],
  ground: "alt",
  draw,
});

function draw(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { ctx, w, h, u } = s;
  const inside = (c.place ?? "room") === "room";
  const land = landOf(s, inside ? "meadow" : (c.place as Land["place"]));
  const count = c.lines.length;
  const start = (i: number) => s.beat(i, count + 1, 350);
  const now = Math.max(
    0,
    c.lines.findLastIndex((_, i) => s.t >= start(i)),
  );
  const line = c.lines[now]!;
  const by = line.by ?? 0;
  const two = c.people.length > 1;
  const sideOf = (i: number) => (s.rtl ? i === 0 : i === 1);

  // The camera leans toward whoever speaks.
  const target = (i: number) => (two ? (sideOf(c.lines[i]!.by ?? 0) ? 1 : -1) : 0);
  let lean = 0;
  for (let i = 0; i <= now; i++)
    lean = lerp(lean, target(i), EASE.inOut(clamp01((s.realMs - start(i)) / 900)));
  const seated = c.people.some((one) => CAST[one.look].idle === "wheelchair");
  const sway = w * (seated ? 0.02 : s.pick(0.03, 0.015, 0.03));
  const closer = s.pick(0.05, 0.02, 0.03);
  const push = 1 + closer * EASE.soft(clamp01(s.realMs / s.durationMs));
  /** Where the camera shows a point of the people. */
  const seen = (at: Point, lean: number, push: number): Point => ({
    x: w / 2 - lean * sway + (at.x - w / 2) * push,
    y: h * 0.6 + (at.y - h * 0.6) * push,
  });

  if (inside) room(s, land, w / 2 - lean * w * 0.025);
  else {
    const horizon = h * s.pick(0.66, 0.6, 0.62);
    const sun = { x: w * (two || sideOf(0) ? 0.5 : 0.8), y: horizon - 210 * u };
    distance(s, land, { along: lean * w * 0.06 + s.realMs * 0.01 * u, horizon, sun });
    ctx.fillStyle = land.ground;
    ctx.fillRect(0, horizon + 60 * u, w, h);
    for (let i = 0; i < 9; i++)
      prop(s, land, i, w * (i * 0.14 - 0.06) - lean * w * 0.03, horizon + 74 * u, 210 * u);
  }

  // Seen from the waist or the knees up, so that the faces are large.
  const size = Math.min(h * s.pick(1.42, 0.86, 1.02), w * s.pick(1, 1.12, 1.02));
  // Captions lie on their clothes, not on their faces.
  const feet = h + size * s.pick(0.42, 0.17, 0.45) - (s.tight ? h * 0.075 : 0);
  // A wheelchair is wide, and has to fit beside the other one.
  const seat = s.pick(1, 0.83, 0.88);
  const places = c.people.map((one, i) => {
    const pose = CAST[one.look].idle;
    const sits = pose === "wheelchair";
    const side = sits ? s.pick(0.29, 0.34, 0.33) : s.pick(two ? 0.21 : 0.25, 0.24, 0.23);
    const tall = sits ? size * seat : size;
    // So far in that no elbow or wheel leaves the frame, even when the camera has come closest.
    const x = Math.max(
      w * side,
      w / 2 - (w / 2 - sway - 20 * u) / (1 + closer) + backOf(one.look, tall),
    );
    return {
      x: sideOf(i) ? w - x : x,
      // Someone who sits is lower, but not by so much that the face leaves the others.
      y: sits ? feet - size * 0.92 + tall * 0.836 : feet,
      size: tall,
      pose,
      flip: sideOf(i),
    };
  });
  c.people.forEach((one, i) => {
    const right = sideOf(i);
    // The first bubble may come before its words are heard. Nobody talks until then.
    const said = Math.max(start(now), s.moment(now, count + 1, 350));
    const active = i === by && s.t >= said;
    const since = s.realMs - said;
    const until = now < count - 1 ? start(now + 1) - 150 : s.durationMs;
    const voice =
      active && s.variant === "talk" ? talking(s, said + 120, until, line.text) : undefined;
    const mine = c.lines.findLast((l, k) => k <= now && (l.by ?? 0) === i);
    const calm = s.variant === "think" ? "doubtful" : GRAVE.has(line.mood) ? "sad" : "happy";
    const mood: Mood = mine ? (mine.mood ?? calm) : calm;
    const { x, y, size, pose: idle } = places[i]!;
    const speaking = active && s.variant === "talk" && since > 90;
    const pose = speaking ? talkingPose(one.look, now + i) : idle;
    // A small hop hides the change of pose.
    const hop = active ? Math.sin(clamp01(since / 260) * Math.PI) * 0.012 * size : 0;
    const arrive = EASE.out(clamp01((s.realMs - i * 90) / 700));
    const out = (1 - arrive) * w * 0.3 * (right ? 1 : -1);
    ctx.save();
    const middle = seen({ x: 0, y: 0 }, lean, push);
    ctx.translate(middle.x, middle.y);
    ctx.scale(push, push);
    person(
      s,
      land,
      {
        name: one.look,
        pose,
        from: idle,
        mood,
        top: topOf(s, one.look),
        flip: right,
        talk: voice,
        lean: active ? 0.7 * EASE.soft(clamp01(since / 400)) : 0,
      },
      x + out,
      y - hop,
      size,
    );
    ctx.restore();
  });
  if (!inside) weather(s, land, 0);
  // A bubble gets its place where the camera comes to rest, and only its tail follows the face.
  const facesFrom = (lean: number, push: number) =>
    places.map((at) => {
      const { hair, mouth } = faceAt(at, at.x, at.y, at.size);
      return { hair: seen(hair, lean, push), mouth: seen(mouth, lean, push) };
    });
  const faces = facesFrom(target(now), 1 + closer / 2);
  const live = facesFrom(lean, push)[by]!;
  bubble(s, c, land, now, start(now), { faces, live, size });
}

/** Lines at which nobody smiles. */
const GRAVE = new Set<Mood | undefined>(["sad", "angry", "worried", "tired"]);

type Face = ReturnType<typeof faceAt>;

function bubble(
  s: Stage,
  c: Content,
  land: Land,
  now: number,
  at: number,
  cast: { faces: Face[]; live: Face; size: number },
) {
  const p = s.arrive(at, 420);
  if (p <= 0) return;
  const { ctx, u, safe } = s;
  const line = c.lines[now]!;
  const by = line.by ?? 0;
  const name = c.people[by]!.name;
  const face = cast.faces[by]!;
  const right = (by === 1) !== s.rtl;
  const side = right ? 1 : -1;
  const wide = s.shape === "wide";
  const puffy = s.variant === "think" ? 62 * u : 0;
  const pad = 40 * u;
  const tall = name ? 50 * u : 0;
  // Beside the faces in a wide frame, above them in the others.
  const clear = cast.size * 0.145 + puffy * 0.8;
  const hair = Math.min(...cast.faces.map((f) => f.hair.y));
  const from = wide && !right ? face.hair.x + clear : safe.x;
  const other = cast.faces[1 - by];
  const until = wide && other ? other.hair.x + side * clear : safe.x + safe.w;
  const near = wide && right ? face.hair.x - clear : until;
  const space =
    right && wide
      ? { x: other ? until : safe.x, w: near - (other ? until : safe.x) }
      : { x: from, w: until - from };
  const reach = 76 * u + puffy;
  const height = wide ? safe.h * 0.62 : hair - reach - safe.y;
  const options = { role: "body", max: 66, min: 36, maxLines: 5, weight: 600 } as const;
  const size = layout(
    s,
    line.text,
    {
      x: 0,
      y: 0,
      w: Math.min(space.w, s.pick(760, 860, 860) * u) - pad * 2,
      h: height - pad * 1.6 - tall,
    },
    options,
  ).box;
  const box: Box = { x: 0, y: 0, w: size.w + pad * 2, h: size.h + pad * 1.6 + tall };
  box.x = wide
    ? right
      ? space.x + space.w - box.w
      : space.x
    : Math.max(
        safe.x,
        Math.min(safe.x + safe.w - box.w, face.hair.x - box.w * (right ? 0.7 : 0.3)),
      );
  box.y = Math.max(safe.y, (wide ? face.mouth.y - 40 * u : hair - reach) - box.h);
  const fill = land.light;
  // Paper on paper needs an edge, in the same ink as the people.
  const edge = s.theme.cartoon.outline || contrast(fill, land.sky) < 1.5 ? land.dark : undefined;
  // The tail starts at the side of the bubble in a wide frame, and under it in the others.
  const level = Math.min(face.mouth.y, box.y + box.h - 60 * u);
  const root = wide
    ? { x: right ? box.x + box.w : box.x, y: level }
    : { x: box.x + box.w * (right ? 0.75 : 0.25), y: box.y + box.h };
  const tip = wide
    ? { x: root.x + side * 72 * u, y: level + 26 * u }
    : {
        x: cast.live.hair.x,
        y: Math.max(root.y + 30 * u, cast.live.hair.y - 14 * u - puffy * 0.4),
      };
  ctx.save();
  // It grows out of the mouth of the speaker.
  ctx.translate(tip.x, tip.y);
  ctx.scale(lerp(0.4, 1, p), lerp(0.4, 1, p));
  ctx.translate(-tip.x, -tip.y);
  ctx.globalAlpha *= clamp01(p * 2);
  if (s.variant === "think") cloudy(s, box, root, tip, fill, edge);
  else {
    panel(s, box, fill, edge);
    const [dx, dy] = wide ? [0, 30 * u] : [34 * u, 0];
    const into = wide ? { x: -side * 8 * u, y: 0 } : { x: 0, y: -8 * u };
    const tail = [{ x: root.x - dx, y: root.y - dy }, tip, { x: root.x + dx, y: root.y + dy }];
    const inward = (at: Point) => ({ x: at.x + into.x, y: at.y + into.y });
    trace(ctx, [inward(tail[0]!), ...tail, inward(tail[2]!)], true);
    ctx.fillStyle = fill;
    ctx.fill();
    if (edge) {
      trace(ctx, tail);
      ctx.strokeStyle = edge;
      ctx.lineWidth = s.theme.shape.line * u;
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  }
  ctx.restore();
  const inner = { x: box.x + pad, y: box.y + pad * 0.8, w: size.w + 4 * u, h: size.h + 4 * u };
  const ink = { color: land.dark, on: fill };
  const motion = { at: at + s.after(140), enter: "fade" } as const;
  // Stressed words must read on the bubble, which is not the ground of this scene.
  const colors = {
    ...s.colors,
    accentText: readable(s.colors.accentText, [fill]),
  };
  const inside: Stage = Object.assign(Object.create(s), { colors });
  if (name)
    text(
      inside,
      name,
      { ...inner, h: 44 * u },
      { role: "label", max: 34, min: 24, maxLines: 1, weight: 700, ...ink },
      motion,
    );
  text(inside, line.text, { ...inner, y: inner.y + tall }, { ...options, ...ink }, motion);
}

/** A bubble for thoughts: puffs around the words, and small ones on the way to the head. */
function cloudy(s: Stage, box: Box, root: Point, tip: Point, fill: string, edge?: string) {
  const { ctx, u } = s;
  const puffs = [
    { ...tip, r: 11 * u },
    { x: lerp(root.x, tip.x, 0.5), y: lerp(root.y, tip.y, 0.5) + 4 * u, r: 19 * u },
  ];
  const [across, down] = [Math.round(box.w / (84 * u)), Math.round(box.h / (76 * u))];
  const next = s.random("puffs");
  for (let i = 0; i <= across; i++)
    for (const y of [box.y, box.y + box.h])
      puffs.push({ x: box.x + (box.w * i) / across, y, r: (42 + next() * 14) * u });
  for (let i = 1; i < down; i++)
    for (const x of [box.x, box.x + box.w])
      puffs.push({ x, y: box.y + (box.h * i) / down, r: (42 + next() * 14) * u });
  for (const [color, more] of [
    [edge, s.theme.shape.line * u],
    [fill, 0],
  ] as const) {
    if (!color) continue;
    ctx.fillStyle = color;
    for (const { x, y, r } of puffs) {
      circle(ctx, x, y, r + more);
      ctx.fill();
    }
  }
  ctx.fillRect(box.x, box.y, box.w, box.h);
}
