import { Acting } from "./act.ts";
import { faceOf, isFourLegged } from "./animals.ts";
import { personBetween, posed, type View, viewAt } from "./camera.ts";
import { handAt } from "./deeds/limbs.ts";
import { headsAt } from "./effects/room.ts";
import { contactOf, dot, FAR_DEEDS, nearestOf, project, propBetween } from "./fit.ts";
import type { FilmPlan, PlannedShot } from "./plan.ts";
import type { Way } from "./pose.ts";
import type { Film } from "./schema.ts";
import { SHAPES } from "./shapes.ts";

/** What a viewer gets of one shot, worked out without drawing it. */
export interface Seen {
  shot: string;
  /** What is spoken during it, which the picture has to show. */
  says: string;
  /** Who acts or speaks, or whom the picture is about. */
  who?: string;
  /** Whether their face can be read, and if not, why. */
  isSeen: boolean;
  why?: string;
  /** The height of their face, as a part of the picture. */
  face: number;
  /** How far they are turned away from us, in degrees. */
  turned: number;
  /** What a deed is done to, and whether it is in the picture when it is touched. */
  thing?: string;
  isThingSeen?: boolean;
  /** Who or what stands before the face, or before the thing. */
  before: string[];
  /** Everybody whose face is in the picture. */
  people: string[];
  /** Whether something stands before the face of whom it is about. */
  isHidden: boolean;
  /** One plain sentence that says what to change, for each thing that is wrong. */
  wrong: string[];
}

/** Smaller, a face is a dot on a phone. */
const SMALLEST = 0.04;
/** Flying bits that only follow from an action, and never are one. */
const FOLLOWS = ["earth", "splash", "smoke", "sparks"];
/** They have no moment that matters. */
const LITTLE = ["look", "blink", "stare", "feel", "nod", "turn", "walk", "run", "shiver"];

/** For each shot: is the one who acts seen, and the thing, how large is the face, what is in the way. */
export const seenIn = ({ shots, shape }: Pick<FilmPlan, "shots" | "shape">): Seen[] =>
  shots.map((shot) => seenOf(shot, shape));

export function seenOf(shot: PlannedShot, shape: Film["shape"]): Seen {
  const acting = new Acting(shot);
  const aspect = SHAPES[shape].width / SHAPES[shape].height;
  const { on } = shot.camera;
  const spoken = shot.says.filter((l) => l.at < shot.seconds && l.at + l.seconds > 0);
  const deed =
    shot.does.find((d) => shot.cast[d.who] && !LITTLE.includes(d.do)) ??
    shot.does.find((d) => shot.cast[d.who]);
  const speaker = spoken.find((l) => shot.cast[l.who] && !l.unseen);
  // The camera says whom it is about. Without that it is who does something, and then who speaks.
  const who =
    (typeof on === "string" && shot.cast[on] && on) ||
    deed?.who ||
    speaker?.who ||
    (typeof on === "string" ? undefined : Object.keys(shot.cast)[0]);
  const own = who === undefined ? undefined : shot.does.find((d) => d.who === who && d === deed);
  const { glimpse } = shot.camera;
  const middle =
    own && !LITTLE.includes(own.do)
      ? Math.min(contactOf(own), shot.seconds)
      : speaker
        ? (Math.max(0, speaker.at) + Math.min(shot.seconds, speaker.at + speaker.seconds)) / 2
        : shot.seconds / 2;
  // A glimpse shows another thing on purpose. The rest of the shot has to show them.
  const isAway = glimpse && middle >= glimpse.at && middle < glimpse.at + glimpse.for;
  const moment = isAway ? Math.max(0, glimpse.at - 0.05) : middle;
  const view = viewAt(acting, moment, shape);
  const wrong: string[] = [];
  const seen: Seen = {
    ...{ shot: shot.id, says: spoken.map((l) => l.text).join(" "), isSeen: false },
    ...{ face: 0, turned: 0, before: [], wrong },
    isHidden: false,
    people: headsAt(acting, moment, shape).map(({ id }) => id),
    ...(who !== undefined && { who }),
  };
  if (who !== undefined) Object.assign(seen, faceSeen(acting, who, moment, view, aspect));
  if (who !== undefined && !seen.isSeen) wrong.push(`${who} acts, but ${seen.why}.`);

  if (typeof own?.to === "string" && own.to !== who && !FAR_DEEDS.includes(own.do)) {
    seen.thing = own.to;
    const prop = shot.place.props.find((p) => p.id === own.to);
    const spot = prop ? touchedAt(acting, own.to, own.who, moment) : acting.spot(own.to, moment);
    if (spot) {
      const { x, y, away } = project(view, aspect, spot);
      const before = inTheWay(acting, [own.to, who!], moment, view, spot);
      seen.isThingSeen = away > 0 && isIn(x, 0.02) && isIn(y, 0.02) && !before.length;
      seen.before.push(...before);
      if (!seen.isThingSeen)
        wrong.push(
          before.length
            ? `${before.join(" and ")} hides ${own.to}, to which ${who} does ${own.do}. Look from another side.`
            : `${own.to} is outside the picture when ${who} does ${own.do}. Stand them closer to it, or use the size place.`,
        );
    }
  }
  for (const { show, at } of shot.effects ?? [])
    if (FOLLOWS.includes(show) && !causes(shot, at))
      wrong.push(
        `${show} comes at ${at.toFixed(1)}s, and nobody does anything that makes it. Add the deed.`,
      );
  return seen;
}

const isIn = (n: number, edge = 0) => n > edge && n < 1 - edge;
const causes = ({ does, hits }: PlannedShot, at: number) =>
  hits.some((hit) => Math.abs(hit - at) < 0.6) ||
  does.some(
    (d) =>
      !["look", "blink", "stare", "feel", "nod", "turn"].includes(d.do) &&
      at > d.at - 0.3 &&
      at < d.at + d.for + 0.6,
  );

/** Where a prop is touched by somebody, where it is now. */
function touchedAt(acting: Acting, id: string, who: string, t: number): Way {
  const prop = acting.shot.place.props.find((p) => p.id === id)!;
  const { at, yaw, size } = acting.prop(id, t);
  const now = { ...prop, at, turn: (yaw * 180) / Math.PI, size: Math.max(size, 0.01) };
  const { x, z, up } = acting.stand(who, t, false);
  return nearestOf(now, [x, up + 1.4 * acting.shot.cast[who]!.size, z]);
}

function inTheWay(acting: Acting, without: string[], t: number, view: View, point: Way) {
  const { cast, place } = acting.shot;
  const people = Object.keys(cast).filter(
    (id) =>
      !without.includes(id) &&
      !view.gone.includes(id) &&
      personBetween(acting, id, t, view.eye, point, 0.05),
  );
  const props = place.props.filter(
    (p) =>
      !(p.id && (without.includes(p.id) || acting.prop(p.id, t).open > 0.4)) &&
      propBetween(p, view.eye, point),
  );
  return [...people, ...props.map((p) => `the ${p.id ?? p.prop}`)];
}

/** They put something before their own face on purpose. */
const COVERS = ["cover-face", "eat", "drink", "hug", "faint", "fall", "trip", "peek", "hide"];
/** Half as thick as an arm and what it hides of a face, in blocks. */
const ARM = 0.24;

/** Whose arm is between the lens and the middle of a face. */
function armsBefore(acting: Acting, t: number, view: View, face: Way) {
  const { cast, does } = acting.shot;
  const isMeant = (id: string) =>
    does.some((d) => d.who === id && COVERS.includes(d.do) && t >= d.at && t <= d.at + d.for);
  const sight = face.map((v, i) => v - view.eye[i]!) as Way;
  const long = dot(sight, sight);
  return Object.entries(cast).flatMap(([id, figure]) => {
    if (view.gone.includes(id) || figure.kind === "built" || isFourLegged(figure)) return [];
    const pose = posed(acting, id, t, view.eye);
    if (pose.hidden || isMeant(id)) return [];
    const isBefore = ([-1, 1] as const).some((side) =>
      // From the hand to above the elbow.
      [0, 0.15, 0.3, 0.45, 0.6].some((back) => {
        const point = handAt(figure, pose, side, -back);
        const own = point.map((v, i) => v - view.eye[i]!) as Way;
        const k = dot(own, sight) / long;
        const beside = Math.hypot(...own.map((v, i) => v - sight[i]! * k));
        return k > 0 && k < 0.97 && beside < ARM * figure.size;
      }),
    );
    return isBefore ? [`the arm of ${id}`] : [];
  });
}

function faceSeen(acting: Acting, who: string, t: number, view: View, aspect: number) {
  const figure = acting.shot.cast[who]!;
  const { yaw, head, hidden } = posed(acting, who, t, view.eye);
  const face = acting.face(who, t);
  const { x, y, away, size } = project(view, aspect, face);
  const high = 2 * faceOf(figure).face * figure.size * size;
  const isFlat = acting.isLying(who, t);
  const [dx, dy, dz] = view.eye.map((v, i) => v - face[i]!) as Way;
  const way = Math.atan2(dx, dz) - yaw - head[0];
  const turned = isFlat
    ? Math.atan2(Math.hypot(dx, dz), dy)
    : Math.abs(Math.atan2(Math.sin(way), Math.cos(way)));
  const before = [
    ...inTheWay(acting, [who], t, view, face),
    ...armsBefore(acting, t, view, face),
  ];
  const why =
    hidden || view.gone.includes(who)
      ? "is not there"
      : away < 0 || !isIn(x) || !isIn(y)
        ? "is outside the picture"
        : before.length
          ? `${before.join(" and ")} stands before the face`
          : high < SMALLEST
            ? "the face is a dot. Come closer"
            : turned > 1.4
              ? "is seen from behind. Let them turn, or use an angle between -60 and 60"
              : undefined;
  return {
    isHidden: before.length > 0,
    ...{ isSeen: !why, face: Math.round(high * 1000) / 1000, before },
    turned: Math.round((turned * 180) / Math.PI),
    ...(why && { why }),
  };
}
