import { faceOf, isFourLegged } from "./animals.ts";
import { goesAlong, goesUp, type Spot, spotFor } from "./deeds/aims.ts";
import { climbed } from "./deeds/body.ts";
import { roomBelow, shoulderOf } from "./deeds/limbs.ts";
import { arms, eyesOn, handDeeds } from "./deeds/moves.ts";
import { contactsOf, isHandDeed } from "./deeds/table.ts";
import { type HeldNow, Things } from "./deeds/things.ts";
import { going, heft, idle, settle, stride, turnsSoon } from "./deeds/weight.ts";
import { NONE, STRONG_BODIES, STRONG_FACES } from "./feelings.ts";
import { lipsAt, soundedAt } from "./mouth.ts";

import type { PlannedDeed, PlannedShot } from "./plan.ts";
import type { Face, Pose, Way } from "./pose.ts";
import type { FEELINGS, Prop, Standing } from "./schema.ts";
import { clamp, during, ease, hashOf, mix, radians, seeded, spring, towards } from "./sums.ts";

/** Works out what everybody does at a moment of a shot. Depends on nothing but the shot and the time. */

const FEEL: Record<(typeof FEELINGS)[number], Face & { nod: number }> = {
  ...STRONG_FACES,
  calm: { open: 0.84, worry: 0.05, lift: 0, pupil: 1, smile: 0.2, talk: 0, doubt: 0, nod: 0 },
  happy: {
    open: 0.8,
    worry: 0.1,
    lift: 0.2,
    pupil: 1.15,
    smile: 1,
    talk: 0.16,
    doubt: 0,
    nod: -0.05,
  },
  sad: { open: 0.62, worry: 0.85, lift: 0, pupil: 1.08, smile: -0.85, talk: 0, doubt: 0, nod: 0.2 },
  scared: {
    open: 1,
    worry: 0.95,
    lift: 0.4,
    pupil: 0.66,
    smile: -0.55,
    talk: 0.22,
    doubt: 0,
    nod: -0.04,
  },
  angry: {
    open: 0.7,
    worry: -0.95,
    lift: -0.4,
    pupil: 0.82,
    smile: -0.7,
    talk: 0.05,
    doubt: 0,
    nod: 0.08,
  },
  surprised: {
    open: 1,
    worry: 0.25,
    lift: 0.9,
    pupil: 0.72,
    smile: 0,
    talk: 0.6,
    doubt: 0,
    nod: -0.1,
  },
  suspicious: {
    open: 0.52,
    worry: -0.4,
    lift: -0.1,
    pupil: 0.85,
    smile: -0.25,
    talk: 0,
    doubt: 0.7,
    nod: 0.05,
  },
  sleepy: { open: 0.3, worry: 0.3, lift: -0.1, pupil: 1, smile: 0, talk: 0, doubt: 0, nod: 0.18 },
  evil: {
    open: 0.74,
    worry: -0.9,
    lift: 0,
    pupil: 0.55,
    smile: 0.95,
    talk: 0,
    doubt: 0.2,
    nod: 0.16,
  },
};

/** What a feeling does to the body: leaning, how far the arms go there, and how much they move. */
const BODY: Record<
  (typeof FEELINGS)[number],
  { lean: number; arms: number; left: Way; right: Way; stir: number }
> = {
  ...STRONG_BODIES,
  calm: { lean: 0, arms: 0.12, left: [0.1, -1, 0.35], right: [-0.1, -1, 0.35], stir: 1 },
  happy: { lean: -0.03, arms: 0.4, left: [-0.5, -0.8, 0.35], right: [0.5, -0.8, 0.35], stir: 2 },
  sad: { lean: 0.1, arms: 0.3, left: [0.12, -1, 0.3], right: [-0.12, -1, 0.3], stir: 0.6 },
  scared: {
    lean: -0.07,
    arms: 0.85,
    left: [0.42, -0.3, 0.85],
    right: [-0.42, -0.2, 0.85],
    stir: 1.6,
  },
  angry: {
    lean: 0.09,
    arms: 0.7,
    left: [-0.45, -0.95, -0.15],
    right: [0.45, -0.95, -0.15],
    stir: 1.2,
  },
  surprised: {
    lean: -0.08,
    arms: 0.75,
    left: [-0.6, -0.5, 0.6],
    right: [0.6, -0.5, 0.6],
    stir: 1.2,
  },
  suspicious: {
    lean: 0.07,
    arms: 0.55,
    left: [0.55, -0.45, 0.7],
    right: [-0.1, -1, 0.1],
    stir: 0.8,
  },
  sleepy: { lean: 0.06, arms: 0.1, left: [0, -1, 0.1], right: [0, -1, 0.1], stir: 0.5 },
  evil: { lean: 0.1, arms: 0.85, left: [0.5, -0.5, 0.8], right: [-0.5, -0.4, 0.8], stir: 1.4 },
};
/** Hands while somebody talks. Each part of a sentence gets another one. */
const TALK: [Way, Way][] = [
  [
    [-0.1, -0.5, 0.9],
    [-0.05, -0.35, 0.95],
  ],
  [
    [-0.55, -0.45, 0.7],
    [0.55, -0.45, 0.7],
  ],
  [
    [0.1, -0.9, 0.35],
    [0.15, -0.05, 0.95],
  ],
  [
    [0.3, -0.35, 0.9],
    [-0.3, -0.35, 0.9],
  ],
  [
    [-0.35, -0.1, 0.9],
    [0, -0.95, 0.3],
  ],
];

const SPEED = { walk: 2.3, run: 5.2 };
const REST = { L: [-0.07, -1, 0.02] as Way, R: [0.07, -1, 0.02] as Way };

/** Where somebody stands and which way they face, before gestures. */
export interface Stand {
  x: number;
  z: number;
  up: number;
  yaw: number;
  pace: number;
  /** Blocks walked so far, which moves the legs. */
  walked: number;
}

export class Acting {
  readonly shot: PlannedShot;
  private readonly deeds = new Map<string, PlannedDeed[]>();

  /** Follows what goes from hand to hand. */
  readonly things: Things;
  /** Before that, where somebody stands can still change, and nothing is kept. */
  private isFollowed = false;

  constructor(shot: PlannedShot) {
    this.shot = shot;
    for (const deed of [...shot.does].sort((a, b) => a.at - b.at)) {
      const own = this.deeds.get(deed.who) ?? [];
      own.push(deed);
      this.deeds.set(deed.who, own);
    }
    this.things = new Things(this);
    this.things.follow();
    this.isFollowed = true;
  }

  of(id: string) {
    return this.deeds.get(id) ?? [];
  }

  private readonly sought = new Set<string>();
  /** Where a name, or a point, is. `y` is about the height of its face. */
  spot(what: PlannedDeed["to"] | undefined, t: number): Way | undefined {
    if (Array.isArray(what)) return what.length === 2 ? [what[0], 1.8, what[1]] : [...what];
    if (typeof what !== "string") return;
    const figure = this.shot.cast[what];
    if (figure) {
      const { x, z, up } = this.stand(what, t, false);
      const own = this.shot.people[what] ?? {};
      const { y: whole, z: ahead, sits } = faceOf(figure);
      const y = whole - (own.pose === "sit" ? sits : 0);
      const s = figure.size;
      const { flat } = this.posture(own, this.of(what), t);
      const low = own.pose === "crouch" ? 0.75 : 1;
      // Whoever lies has their head behind their feet, and looks up.
      const yaw = flat ? this.home(what).yaw : 0;
      const back = y * s * flat;
      return [
        x - Math.sin(yaw) * back,
        up + mix(y * low, 0.34 + ahead, flat) * s,
        z - Math.cos(yaw) * back,
      ];
    }
    const holder = Object.keys(this.shot.cast).find((id) => this.things.held(id, t)?.id === what);
    if (holder) {
      // Whoever looks at or goes to what they hold themselves has it already.
      if (this.sought.has(what)) {
        this.circles++;
        return;
      }
      this.sought.add(what);
      // About there: exactly would depend on where they look.
      const { x, z, up, yaw } = this.stand(holder, t);
      this.sought.delete(what);
      const { size } = this.shot.cast[holder]!;
      return [x + Math.sin(yaw) * 0.8 * size, up + 1.4 * size, z + Math.cos(yaw) * 0.8 * size];
    }
    const prop = this.shot.place.props.find((p) => p.id === what);
    if (!prop) return;
    const now = this.prop(what, t);
    const high = prop.prop === "door" || prop.prop === "window" ? 2.3 : 0.8;
    return [now.at[0], now.at[1] + high * prop.size, now.at[2]];
  }

  private readonly leans = new Map<string, number>();
  /** Where a face is when somebody leans, without the small movements that a camera does not follow. */
  face(id: string, t: number): Way {
    const [x, y, z] = this.spot(id, t)!;
    const figure = this.shot.cast[id]!;
    if (!this.leans.has(id)) {
      const isFlat = this.shot.people[id]?.pose === "lie";
      this.leans.set(id, isFlat ? 0 : clamp(this.pose(id, this.shot.seconds / 2).lean, -0.6, 0.6));
    }
    const lean = this.leans.get(id)!;
    const { yaw } = this.stand(id, t);
    // From where they bend up to the face.
    const long = (faceOf(figure).y - faceOf(figure).hips) * figure.size;
    const ahead = Math.sin(lean) * long;
    return [x + Math.sin(yaw) * ahead, y - (1 - Math.cos(lean)) * long, z + Math.cos(yaw) * ahead];
  }

  /** Where the face really is, also while somebody jumps, crouches, bends, or grows. `size` is how many times as large. */
  faceNow(id: string, t: number): { at: Way; size: number } {
    if (this.isLying(id, t)) return { at: this.face(id, t), size: 1 };
    const pose = this.pose(id, t);
    const figure = this.shot.cast[id]!;
    const { y, hips, sits } = faceOf(figure);
    const { seat } = this.posture(this.shot.people[id] ?? {}, this.of(id), t);
    const high = figure.size * pose.size * pose.squash;
    const long = (y - hips) * high;
    const ahead = Math.sin(pose.lean) * long;
    return {
      at: [
        pose.at[0] + Math.sin(pose.yaw) * ahead,
        pose.at[1] + (hips - seat * sits) * high + Math.cos(pose.lean) * long,
        pose.at[2] + Math.cos(pose.yaw) * ahead,
      ],
      size: pose.size,
    };
  }

  isLying(id: string, t: number) {
    return this.posture(this.shot.people[id] ?? {}, this.of(id), t).flat > 0.5;
  }

  /** Where somebody is when the shot begins. Whoever lies near a bed lies in it, their head on the pillow. */
  private home(
    id: string,
    withFacing = true,
  ): { x: number; z: number; up: number; yaw: number; bed?: Prop } {
    const own = this.shot.people[id] ?? {};
    const figure = this.shot.cast[id]!;
    const [x, z] = own.at ?? [0, 0];
    const bed = this.shot.place.props.find(
      (p) =>
        own.pose === "lie" &&
        p.prop === "bed" &&
        (!own.at || Math.hypot(p.at[0] - x, p.at[2] - z) < 2.2 * p.size),
    );
    if (!bed) return { x, z, up: own.up ?? 0, yaw: withFacing ? this.facing(id, own, x, z, 0) : 0 };
    const yaw = radians(bed.turn);
    const feet = faceOf(figure).y * figure.size - 1.3 * bed.size;
    return {
      x: bed.at[0] + Math.sin(yaw) * feet,
      z: bed.at[2] + Math.cos(yaw) * feet,
      up: bed.at[1] + 0.8 * bed.size,
      ...{ yaw, bed },
    };
  }

  private facing(id: string, own: Standing, x: number, z: number, t: number): number {
    const { facing = 0 } = own;
    if (typeof facing === "number") return radians(facing);
    if (facing === "away") return Math.PI;
    if (facing === id) return 0;
    // Two people who face each other: where they stand is enough to know.
    if (this.shot.cast[facing]) {
      const to = this.stand(facing, t, false);
      return Math.atan2(to.x - x, to.z - z);
    }
    const target = this.spot(facing, t);
    return target ? Math.atan2(target[0] - x, target[2] - z) : 0;
  }

  /** Kept, because the camera asks for the same few moments a thousand times. */
  private readonly stands = new Map<string, Stand>();
  private readonly asking = new Set<string>();
  private circles = 0;
  stand(id: string, t: number, withFacing = true): Stand {
    const key = `${id}/${t}/${withFacing}`;
    const known = this.stands.get(key);
    if (known) return known;
    if (this.asking.has(key)) {
      // Where they are hangs on itself, as for somebody who turns to what they hold.
      this.circles++;
      const { x, z, up } = this.home(id, false);
      return { x, z, up, yaw: 0, pace: 0, walked: 0 };
    }
    this.asking.add(key);
    const before = this.circles;
    const { free: _, ...now } = this.path(id, t, withFacing);
    if (withFacing) now.yaw = this.facesPartner(id, now.x, now.z, now.yaw, t);
    this.asking.delete(key);
    if (this.stands.size > MOST_KEPT) this.stands.clear();
    if (this.isFollowed && this.circles === before) this.stands.set(key, now);
    return now;
  }

  /** What the deeds of somebody, or only those before one of them, make of where they stand. */
  private path(
    id: string,
    t: number,
    withFacing: boolean,
    before?: PlannedDeed,
  ): Stand & { free: number } {
    const home = this.home(id, withFacing);
    let { x, z, up } = home;
    let yaw = withFacing ? home.yaw : 0;
    let [pace, walked] = [0, 0];
    let free = 0;
    for (const deed of this.of(id)) {
      if (deed === before) break;
      if (isHandDeed(deed)) {
        const goes = this.goes.get(deed);
        if (goes && t >= goes.from) {
          const k = clamp((t - goes.from) / goes.takes);
          const way = goes.far * soft(k);
          x = goes.x + (goes.to.x - goes.x) * soft(k);
          z = goes.z + (goes.to.z - goes.z) * soft(k);
          walked += way;
          const speed = goes.far / goes.takes;
          if (goes.far > 0.7)
            yaw = turned(yaw, Math.atan2(goes.to.x - goes.x, goes.to.z - goes.z), t - goes.from);
          yaw = towards(yaw, goes.to.yaw, ease((t - goes.from - goes.takes + 0.22) / 0.26));
          if (k < 1)
            pace =
              Math.min(ease(k * goes.takes * 5), ease((1 - k) * goes.takes * 5)) *
              clamp(speed / 4, 0.25, 1);
        }
        const along = goesAlong(this, deed, t);
        if (along) {
          x += along[0];
          z += along[2];
          const long = Math.hypot(along[0], along[2]);
          walked += deed.do === "pull" ? -long : long;
          if (t < deed.at + deed.for * 0.92) pace = 0.3;
        }
        free = deed.at + deed.for;
      }
      // What comes later may have steps before it that have begun.
      if (deed.at > t) continue;
      if (deed.do === "climb" && goesUp(this, deed)) {
        const { up: k, over } = climbed(deed, t);
        const top = goesUp(this, deed)!;
        up = mix(up, top[1], k);
        x = mix(x, top[0], over);
        z = mix(z, top[2], over);
      }
      if (deed.do === "take" && typeof deed.to === "string" && this.shot.cast[deed.to]) {
        // Away with it, out of reach.
        const c = contactsOf(deed)[0]!;
        const k = clamp((t - c - 0.08) / 0.45);
        const back = 1.25 * ease(k) * this.shot.cast[id]!.size;
        x -= Math.sin(yaw) * back;
        z -= Math.cos(yaw) * back;
        walked -= back;
        pace = Math.max(pace, 0.3 * Math.min(1, k * 5, (1 - k) * 5));
      }
      if (deed.do === "trip") {
        // Two steps, and then the length of a body.
        const far = 0.9 * ease((t - deed.at) / (deed.for * 0.62)) * this.shot.cast[id]!.size;
        x += Math.sin(yaw) * far;
        z += Math.cos(yaw) * far;
      }
      if (deed.do === "turn" && withFacing) {
        const to = deed.to ?? "camera";
        const target =
          typeof to === "number"
            ? radians(to)
            : this.facing(id, { facing: typeof to === "string" ? to : 0 }, x, z, deed.at);
        const point = Array.isArray(to) ? this.spot(to, t)! : undefined;
        yaw = towards(
          yaw,
          point ? Math.atan2(point[0] - x, point[2] - z) : target,
          ease((t - deed.at) / deed.for),
        );
      }
      if (home.bed && (deed.do === "sit" || deed.do === "stand")) {
        // Up from the pillow, or out past the foot of the bed.
        const k = ease((t - deed.at) / deed.for);
        const { bed, yaw: way } = home;
        const { size } = this.shot.cast[id]!;
        const along = deed.do === "sit" ? -0.8 * size : 2.4 * bed.size;
        x = mix(x, home.x + Math.sin(way) * along, k);
        z = mix(z, home.z + Math.cos(way) * along, k);
        up = mix(up, deed.do === "sit" ? bed.at[1] + 0.8 * bed.size - 0.5 * size : 0, k);
        free = deed.at + deed.for;
      }
      if (!isTravel(deed.do)) continue;
      // Whoever carries something takes it up first.
      const wait = deed.do === "carry" ? deed.for * 0.36 : 0;
      if (t <= deed.at + wait) continue;
      const goal = deed.to === id ? undefined : this.spot(deed.to, deed.at);
      if (!goal) continue;
      const [dx, dz] = [goal[0] - x, goal[2] - z];
      const far = Math.hypot(dx, dz);
      // Next to somebody, not inside them.
      // Two who go to each other meet in the middle.
      const both =
        typeof deed.to === "string" &&
        this.of(deed.to).some(
          (d) => d.to === id && isTravel(d.do) && Math.abs(d.at - deed.at) < 0.3,
        );
      const way = Math.max(0, far - (typeof deed.to === "string" ? 1.5 : 0)) / (both ? 2 : 1);
      if (way < 0.01) continue;
      const planned = this.shot.does.find((d) => d === deed)!.for;
      const fixed = deed.for !== undefined && planned < this.shot.seconds - deed.at - 0.01;
      const takes =
        deed.do === "walk" || deed.do === "run"
          ? fixed
            ? planned
            : way / SPEED[deed.do]
          : Math.max(0.3, deed.for - wait);
      const k = clamp((t - deed.at - wait) / takes);
      x += (dx / far) * way * soft(k);
      z += (dz / far) * way * soft(k);
      walked += way * soft(k);
      free = deed.at + wait + takes;
      yaw = turned(yaw, Math.atan2(dx, dz), t - deed.at - wait);
      pace =
        k < 1
          ? Math.min(ease(k * takes * 5), ease((1 - k) * takes * 5)) * (deed.do === "run" ? 1 : 0.6)
          : 0;
    }
    return { x, z, up, yaw, pace, walked, free };
  }

  private readonly goes = new Map<PlannedDeed, Goes>();
  /** Ways that nobody can go in the time they have, in plain words. */
  readonly rushed: string[] = [];
  /** When the steps before a deed begin, if there are any. */
  stepsFrom = (deed: PlannedDeed) => this.goes.get(deed)?.from;
  /**
   * The steps before a deed, so that the hands get to it. They end when the deed begins. `Things` asks for
   * them once for each deed, in the order of the contacts, so that nothing depends on who asks where
   * somebody is.
   */
  approach(deed: PlannedDeed) {
    // Two people who hug each other: the first one goes, and the second one waits.
    const comes = this.shot.does.some(
      (d) =>
        d.do === "hug" &&
        d.who === deed.to &&
        d.to === deed.who &&
        deed.at < d.at + d.for &&
        this.goes.has(d),
    );
    if (deed.do === "hug" && comes) return;
    const { x, z, free } = this.path(deed.who, AFTER_ALL, false, deed);
    const to = spotFor(this, deed, x, z);
    if (!to) return;
    const isPart = deed.do === "hide";
    const end = isPart ? deed.at + deed.for * 0.6 : deed.at + 0.12;
    const long = Math.hypot(to.x - x, to.z - z);
    const from = isPart ? deed.at : Math.max(free, end - Math.max(0.3, long / SPEED.walk));
    const takes = Math.max(0.1, end - from);
    // With no time to walk there they are on their way already when the shot begins.
    const far = free === 0 && !isPart ? Math.min(long, takes * 3.4) : long;
    const k = long ? 1 - far / long : 0;
    const most = SPEED.run * 1.3 * Math.max(1, this.shot.cast[deed.who]!.size);
    if (far > 0.5 && far / takes > most)
      this.rushed.push(
        `shot ${this.shot.id}: ${deed.who} has ${takes.toFixed(1)}s to go ${far.toFixed(1)} blocks and ${deed.do}. Let it begin later, or stand them closer.`,
      );
    this.goes.set(deed, {
      ...{ from, takes, far, to },
      ...{ x: x + (to.x - x) * k, z: z + (to.z - z) * k },
    });
  }

  /** Whoever gets something, or is hugged, turns to the other one, until they go or turn themselves. */
  private facesPartner(id: string, x: number, z: number, yaw: number, t: number) {
    for (const deed of this.shot.does) {
      if (deed.to !== id || deed.who === id || !["give", "take", "hug"].includes(deed.do)) continue;
      if (!this.shot.cast[deed.who] || t < deed.at - 0.1) continue;
      const other = this.stand(deed.who, Math.min(t, deed.at + deed.for), false);
      const next = this.of(id).find(
        (d) => d.at > deed.at && (d.do === "turn" || isTravel(d.do) || this.goes.has(d)),
      );
      const leaves = next ? ease((t - (this.stepsFrom(next) ?? next.at)) / 0.35) : 0;
      yaw = towards(
        yaw,
        Math.atan2(other.x - x, other.z - z),
        ease((t - deed.at + 0.1) / 0.35) * (1 - leaves),
      );
    }
    return yaw;
  }

  isSeated(id: string, t: number) {
    return this.posture(this.shot.people[id] ?? {}, this.of(id), t).seat > 0.5;
  }

  /** `eye` is where the camera is, for those who look into it. */
  pose(id: string, t: number, eye?: Way): Pose {
    const { shot } = this;
    const own = shot.people[id] ?? {};
    const figure = shot.cast[id]!;
    const deeds = this.of(id);
    const now = this.stand(id, t);
    const name = `${shot.id}/${id}`;
    const pose: Pose = {
      at: [now.x, now.up, now.z],
      ...{
        yaw: now.yaw,
        lean: 0,
        tilt: 0,
        size: 1,
        squash: 1 + Math.sin(t * 2.2 + (hashOf(id) % 7)) * 0.016,
      },
      ...{ armL: [...REST.L], armR: [...REST.R], legL: 0, legR: 0, head: [0, 0, 0], eyes: [0, 0] },
      face: { ...FEEL.calm },
      ...{
        glow: own.glow ? 1 : 0,
        glowColour: own.glow ?? "#ffc400",
        hidden: false,
        t,
        pace: now.pace,
      },
    };
    // Nobody stands like a stone.
    const { seat, flat, ...posture } = this.posture(own, deeds, t);
    // Hands that work near the ground kneel by themselves.
    const works = Math.max(
      0,
      ...deeds.filter(isHandDeed).map((d) => during(t, d.at, d.for + 0.2, 0.2)),
    );
    const low = posture.low * (1 - works);
    const stir = this.feel(pose, own, deeds, t);
    if (!seat && !flat) {
      heft(this, pose, id, t);
      idle(pose, t, name, stir, figure.size);
    }
    if (now.pace) stride(pose, now.walked, figure.size, isFourLegged(figure));
    if (seat) {
      pose.legL = mix(pose.legL, 1.42, seat);
      pose.legR = mix(pose.legR, 1.42, seat);
      pose.at[1] -= 0.02 * seat * figure.size;
      blend(pose, seat, [0.12, -0.62, 0.78], [-0.12, -0.62, 0.78]);
    }
    if (low) {
      pose.squash *= 1 - 0.2 * low;
      const [left, right] = isFourLegged(figure) ? [1.1, 0.5] : [1.35, -1.4];
      pose.legL = mix(pose.legL, left, low);
      pose.legR = mix(pose.legR, right, low);
      pose.at[1] -= 0.42 * low * figure.size;
      pose.lean += 0.12 * low;
      blend(pose, low, [0.15, -0.6, 0.7], [-0.15, -0.6, 0.7]);
    }
    if (flat) {
      pose.lean = mix(pose.lean, -Math.PI / 2, flat);
      pose.at[1] += 0.34 * figure.size * flat;
    }
    this.gestures(pose, id, deeds, t);
    this.speak(pose, id, t);
    handDeeds(this, pose, id, t);
    if (figure.kind === "person" && !deeds.some((d) => d.do === "hide" && d.at < t)) {
      // Nobody's shoes go into the floor. Whoever sits, lies, or falls is not on them.
      const isUp = (1 - seat) * (1 - ease((Math.abs(pose.lean) - 0.4) / 0.4));
      const room = roomBelow(figure, pose.legL, pose.legR) * figure.size * pose.size;
      pose.at[1] += Math.max(0, now.up - room - pose.at[1]) * isUp;
    }
    if (!flat) this.brace(pose, deeds, t);
    this.startle(pose, id, own, deeds, t);
    this.gaze(pose, id, own, deeds, t, eye, flat);
    return pose;
  }

  private posture(own: Standing, deeds: PlannedDeed[], t: number) {
    const last = {
      seat: Number(own.pose === "sit"),
      low: Number(own.pose === "crouch"),
      flat: Number(own.pose === "lie"),
    };
    for (const d of deeds) {
      if (d.at > t || !["sit", "stand", "crouch"].includes(d.do)) continue;
      const k = ease((t - d.at) / d.for);
      last.seat = mix(last.seat, Number(d.do === "sit"), k);
      last.low = mix(last.low, Number(d.do === "crouch"), k);
      last.flat = mix(last.flat, 0, k);
    }
    return last;
  }

  /** Before a move the body goes a little the other way, and after it, it settles. */
  private brace(pose: Pose, deeds: PlannedDeed[], t: number) {
    const moves = ["walk", "run", "jump", "point", "reach", "turn", "raise-arms", "crouch"];
    for (const d of deeds) {
      if (!moves.includes(d.do)) continue;
      pose.lean -= 0.09 * during(t, d.at - 0.2, 0.32, 0.14);
      const after = t - d.at - d.for;
      if (after > 0) pose.lean += 0.07 * Math.exp(-after * 5) * Math.sin(after * 13);
    }
  }

  /** A loud thing makes everybody jump, some a moment later than others. */
  private startle(pose: Pose, id: string, own: Standing, deeds: PlannedDeed[], t: number) {
    if (own.feeling === "evil") return;
    for (const hit of this.shot.hits) {
      // Whoever makes the noise knew it was coming.
      if (
        deeds.some(
          (d) => Math.abs(d.at - hit) < 0.5 && ["knock", "jump", "clap", "fall"].includes(d.do),
        )
      )
        continue;
      const l = t - hit - 0.05 - (hashOf(id) % 5) * 0.02;
      if (l < 0 || l > 1.6) continue;
      const k = ease(l / 0.09) * Math.exp(-Math.max(0, l - 0.25) * 3.2);
      const [size, sits] = [this.shot.cast[id]!.size, own.pose === "sit" ? 0.5 : 1];
      pose.at[1] += Math.sin(clamp(l / 0.26) * Math.PI) * 0.2 * size * sits;
      pose.lean -= 0.15 * k;
      pose.squash *= 1 + 0.05 * Math.sin(clamp(l / 0.4) * Math.PI * 2);
      pose.head[1] -= 0.12 * k;
      blend(pose, k * 0.85, [-0.35, -0.35, 0.85], [0.35, -0.35, 0.85]);
      pose.face.open = mix(pose.face.open, 1, k);
      pose.face.lift = mix(pose.face.lift, 0.8, k);
      pose.face.worry = mix(pose.face.worry, 0.8, k);
      pose.face.pupil = mix(pose.face.pupil, 0.6, k);
      pose.face.talk = Math.max(pose.face.talk, 0.5 * k);
    }
  }

  private feel(pose: Pose, own: Standing, deeds: PlannedDeed[], t: number): number {
    let face = { ...NONE, ...FEEL[own.feeling ?? "calm"] };
    let { lean, arms, stir, left, right } = BODY[own.feeling ?? "calm"];
    for (const d of deeds) {
      if (d.at > t) break;
      const next = d.feeling ?? (d.do === "laugh" ? "happy" : undefined);
      if (!next) continue;
      const k = ease((t - d.at) / (d.do === "feel" ? d.for : 0.25));
      const to = { ...NONE, ...FEEL[next] };
      const body = BODY[next];
      [lean, arms, stir] = [
        mix(lean, body.lean, k),
        mix(arms, body.arms, k),
        mix(stir, body.stir, k),
      ];
      [left, right] = [
        left.map((v, i) => mix(v, body.left[i]!, k)) as Way,
        right.map((v, i) => mix(v, body.right[i]!, k)) as Way,
      ];
      face = Object.fromEntries(
        Object.entries(face).map(([key, v]) => [key, mix(v, to[key as keyof typeof to], k)]),
      ) as typeof face;
    }
    const { nod, ...rest } = face;
    pose.face = rest;
    pose.head[1] += nod;
    // Fear trembles.
    if (rest.worry > 0.9 && rest.open > 0.95) pose.head[2] += Math.sin(t * 38) * 0.008;
    pose.lean += lean;
    blend(pose, arms * (1 - going(pose)), left, right);
    return stir;
  }

  private gestures(pose: Pose, id: string, deeds: PlannedDeed[], t: number) {
    for (const d of deeds) {
      const l = t - d.at;
      if (l < 0) break;
      const on = during(t, d.at, d.for);
      const k = clamp(l / d.for);
      switch (d.do) {
        case "wave":
          blend(pose, on, pose.armL, [0.45 + Math.sin(l * 11) * 0.35, 1, 0.15]);
          break;
        case "raise-arms":
          blend(
            pose,
            on,
            [-0.45 + Math.sin(l * 13) * 0.08, 1, 0.2],
            [0.45 - Math.sin(l * 13) * 0.08, 1, 0.2],
          );
          break;
        case "cover-face":
          blend(pose, on, [0.42, 0.45, 0.8], [-0.42, 0.45, 0.8]);
          pose.head[1] += 0.25 * on;
          break;
        case "clap":
          blend(
            pose,
            on,
            [0.45 + Math.sin(l * 16) * 0.3, -0.1, 0.9],
            [-0.45 - Math.sin(l * 16) * 0.3, -0.1, 0.9],
          );
          break;
        case "knock":
          blend(pose, on, pose.armL, [-0.05, 0.25, 0.8 + Math.max(0, Math.sin(l * 14)) * 0.5]);
          break;
        case "shrug":
          blend(pose, on, [-0.75, -0.35, 0.5], [0.75, -0.35, 0.5]);
          pose.head[2] += 0.16 * on;
          break;
        case "point":
        case "reach": {
          const target = this.spot(d.to, t);
          // At somebody's chest, so that the arm stays below one's own face.
          if (target && d.do === "point" && typeof d.to === "string" && this.shot.cast[d.to])
            target[1] -= 0.7 * this.shot.cast[d.to]!.size;
          const dir: Way = target ? this.seenFrom(pose, id, target) : [0, 0.05, 1];
          if (d.do === "reach") blend(pose, on, [dir[0] + 0.15, dir[1], dir[2]], dir);
          // Not across their own body.
          else if (dir[0] < -0.75) blend(pose, on, dir, pose.armR);
          else blend(pose, on, pose.armL, dir);
          break;
        }
        case "nod":
          pose.head[1] += Math.sin(l * 11) * 0.2 * on;
          break;
        case "shake-head":
          pose.head[0] += Math.sin(l * 12) * 0.35 * on;
          break;
        case "shiver":
          pose.at[0] += Math.sin(t * 62) * 0.018 * on;
          pose.head[2] += Math.sin(t * 55) * 0.025 * on;
          break;
        case "laugh":
          pose.head[1] -= 0.22 * on;
          pose.squash *= 1 + Math.sin(l * 19) * 0.03 * on;
          pose.face.talk = Math.max(pose.face.talk, on * (0.55 + 0.35 * Math.sin(l * 19)));
          break;
        case "dance":
          pose.tilt += Math.sin(l * 8) * 0.12 * on;
          pose.yaw += Math.sin(l * 4) * 0.4 * on;
          pose.at[1] += Math.abs(Math.sin(l * 8)) * 0.18 * on;
          blend(pose, on, [-0.6, Math.sin(l * 8), 0.4], [0.6, -Math.sin(l * 8), 0.4]);
          break;
        case "jump": {
          const rise = clamp((k - 0.22) / 0.6);
          if (k < 1) pose.at[1] += 4 * rise * (1 - rise) * 1.1;
          pose.squash *=
            1 -
            0.16 * during(k, 0, 0.26, 0.12) +
            0.08 * Math.sin(Math.PI * rise) -
            0.14 * during(k, 0.8, 0.24, 0.1);
          blend(pose, Math.sin(Math.PI * rise), [-0.7, 0.4, 0.2], [0.7, 0.4, 0.2]);
          break;
        }
        case "fall": {
          const down =
            k < 0.75 ? (k / 0.75) ** 2 : 1 - 0.07 * Math.sin(((k - 0.75) / 0.25) * Math.PI);
          pose.lean = mix(pose.lean, -Math.PI / 2, down);
          pose.at[1] += 0.34 * down;
          blend(pose, down, [-0.9, 0.5, 0.2], [0.9, 0.5, 0.2]);
          break;
        }
        case "spin":
          pose.yaw += Math.PI * 2 * ease(k);
          break;
        case "shake":
          pose.at[0] += Math.sin(l * 70) * 0.05 * (1 - k);
          break;
        case "grow":
          pose.size *= mix(1, d.times ?? 1.6, spring(k));
          break;
        case "appear":
          pose.size *= spring(k);
          break;
        case "vanish":
          pose.size *= 1 - ease(k);
          if (k >= 1) pose.hidden = true;
          break;
        case "glow":
          pose.glow = Math.max(pose.glow, ease(k));
          pose.glowColour = d.colour ?? pose.glowColour;
          break;
      }
    }
    // Not there yet.
    const first = deeds.find((d) => d.do === "appear");
    if (first && t < first.at) pose.hidden = true;
  }

  private speak(pose: Pose, id: string, t: number) {
    for (const line of this.shot.says) {
      if (line.who !== id || line.unseen) continue;
      const l = t - line.at;
      if (l < 0 || l > line.seconds) continue;
      const loud = line.loud ? loudAt(line.loud, l) : syllables(l, line.text);
      const lips = lipsAt(line.text, soundedAt(line.loud, l, line.seconds), loud);
      pose.face.talk = Math.max(pose.face.talk * 0.25, lips.open);
      pose.face.round = lips.round;
      pose.head[1] -= loud * 0.045;
      pose.head[2] += Math.sin(l * 2.6) * 0.035;
      pose.lean += 0.06 * during(l, 0, line.seconds, 0.3) + loud * 0.025;
      if (pose.pace > 0.1) continue;
      // Hands help to tell it, and rest between.
      const beat = 0.95;
      const i = Math.floor(l / beat);
      const hands = (n: number) => TALK[hashOf(`${line.text}${n}`) % TALK.length]!;
      const k = ease((l - i * beat) / 0.3);
      const [now, last] = [hands(i), hands(Math.max(0, i - 1))];
      const lift = loud * 0.16;
      const [left, right] = [0, 1].map(
        (side) =>
          last[side]!.map(
            (v, axis) => mix(v, now[side]![axis]!, k) + (axis === 1 ? lift : 0),
          ) as Way,
      );
      const on = during(l, 0.05, line.seconds, 0.3) * 0.8;
      blend(pose, on, left!, this.things.held(id, t) ? pose.armR : right!);
    }
  }

  private gaze(
    pose: Pose,
    id: string,
    own: Standing,
    deeds: PlannedDeed[],
    t: number,
    eye: Way | undefined,
    flat: number,
  ) {
    const headAt = (this.spot(id, t) ?? [0, 2, 0]) as Way;
    const angles = (what: PlannedDeed["to"]): [number, number] => {
      if (what === "away") return [1.1, 0];
      if (typeof what === "number") return [radians(what), 0];
      const target = what === "camera" ? eye : this.spot(what, t);
      if (!target) return [0, 0];
      const [dx, dy, dz] = [target[0] - headAt[0], target[1] - headAt[1], target[2] - headAt[2]];
      const yaw = Math.atan2(dx, dz) - pose.yaw;
      const [side, far] = [Math.atan2(Math.sin(yaw), Math.cos(yaw)), Math.hypot(dx, dz)];
      // Nobody turns their head all the way round, or after what is in their own arms.
      const can = (1 - ease((Math.abs(side) - 1.9) / 0.8)) * ease((far - 0.25) / 0.6);
      return [side * can, Math.atan2(dy, far) * mix(0.6, 1, can)];
    };
    let [yaw, up] = [0, 0];
    // In a talk, people look at who speaks.
    const speaker = this.shot.says.find(
      (l) =>
        l.who !== id && l.at <= t && l.at + l.seconds >= t && this.shot.cast[l.who] && !l.unseen,
    );
    if (own.facing === "camera") [yaw, up] = angles("camera");
    else if (speaker) {
      const [y, u] = angles(speaker.who);
      const k = ease((t - speaker.at) / 0.35);
      if (Math.abs(y) < 1.9) [yaw, up] = [y * k * 0.8, u * k];
    }
    for (const d of deeds) {
      if (d.at > t) break;
      if (isHandDeed(d)) {
        const on = eyesOn(this, d, t);
        // Before the hands get there, and a moment longer.
        const long = ["eat", "drink"].includes(d.do) ? d.for * 0.17 + 0.3 : d.for + 0.4;
        const k = on ? during(t, d.at, long, 0.25) : 0;
        const [y, u] = on ? angles(on) : [0, 0];
        [yaw, up] = [mix(yaw, y, k), mix(up, u + (pose.bend ?? 0), k)];
      }
      if (d.do !== "look" && d.do !== "point") continue;
      const [y, u] = angles(d.to ?? "camera");
      // Eyes go first, and the head follows.
      const k = ease((t - d.at) / (d.do === "look" ? d.for : 0.3));
      [yaw, up] = [mix(yaw, y, k), mix(up, u, k)];
    }
    // Before the body turns, the head does, and before the head the eyes.
    const ahead = (soon: number) => {
      const next = flat ? 0 : turnsSoon(this, id, t, soon);
      return yaw * next < 0 ? yaw + next : Math.abs(next) > Math.abs(yaw) ? next : yaw;
    };
    const [head, first] = [0.26, 0.4].map((s) => clamp(ahead(s), -1.25, 1.25) * (1 - flat));
    pose.head[0] += head! * 0.72;
    pose.head[1] -= clamp(up, -0.6, 0.7) * 0.6 * (1 - flat);
    const jump = glance(t, `${this.shot.id}/${id}`);
    pose.eyes = [clamp(first! * 0.75 + jump[0], -1, 1), clamp(up * 0.8 + jump[1], -1, 1)];
    // They look about a little, and longer when there is nothing to see.
    const about =
      settle(t, `${this.shot.id}/${id}/head`) * (0.05 + 0.1 * (1 - clamp(Math.abs(yaw) * 3)));
    pose.head[0] += about * (pose.pace ? 0.4 : 1);
    pose.face.open *= this.lids(id, deeds, t);
  }

  private lids(id: string, deeds: PlannedDeed[], t: number) {
    const shut = (at: number) => clamp(Math.abs(t - at) / 0.09);
    let open = 1;
    for (const d of deeds) if (d.do === "blink") open = Math.min(open, shut(d.at + 0.09));
    if (deeds.some((d) => d.do === "stare" && t >= d.at && t <= d.at + d.for)) return open;
    const random = seeded(`${this.shot.id}/${id}/blink`);
    for (let at = 0.7 + random() * 1.4; at < t + 0.2; at += 1.8 + random() * 2.4)
      open = Math.min(open, shut(at));
    return open;
  }

  /** The direction from their shoulders to a point, as their body sees it. */
  private seenFrom(pose: Pose, id: string, [x, y, z]: Way): Way {
    const [dx, dy, dz] = [
      x - pose.at[0],
      y - pose.at[1] - shoulderOf(this.shot.cast[id]!),
      z - pose.at[2],
    ];
    const far = Math.hypot(dx, dy, dz) || 1;
    const [s, c] = [Math.sin(pose.yaw), Math.cos(pose.yaw)];
    return [(dx * c - dz * s) / far, dy / far, (dx * s + dz * c) / far];
  }

  prop(id: string, t: number): PropNow & Partial<HeldNow> {
    const one = this.things.all.get(id);
    return one ? this.things.where(one, t) : this.still(id, t);
  }

  /** Without what hands do to it. */
  still(id: string, t: number): PropNow {
    const prop = this.shot.place.props.find((p) => p.id === id)!;
    const now: PropNow = {
      at: [...prop.at],
      yaw: radians(prop.turn),
      size: prop.size,
      open: 0,
      tip: this.shot.before?.things[id]?.tip ?? 0,
      light: 1,
      handle: 0,
      behind: this.of(id).find((d) => d.do === "open")?.colour,
    };
    for (const d of this.of(id)) {
      const l = t - d.at;
      const k = clamp(l / d.for);
      if (d.do === "appear") now.size *= l < 0 ? 0 : spring(k);
      if (l < 0) continue;
      if (d.do === "open") now.open = mix(now.open, d.times ?? 1, d.for > 1 ? ease(k) : spring(k));
      // Down, up a little, and down again, as somebody does who cannot get in.
      if (d.do === "try-handle")
        now.handle = Math.max(0, Math.sin(Math.min(k * 2.4, 2) * Math.PI)) * (1 - k * 0.2);
      if (d.do === "close") now.open = mix(now.open, 0, ease(k * 1.2));
      if (d.do === "tip" || d.do === "fall")
        now.tip = mix(
          now.tip,
          1,
          k < 0.8 ? (k / 0.8) ** 2 : 1 - 0.05 * Math.sin((k - 0.8) * 5 * Math.PI),
        );
      if (d.do === "spin") now.yaw += Math.PI * 2 * k;
      if (d.do === "grow") now.size *= mix(1, d.times ?? 1.6, spring(k));
      if (d.do === "vanish") now.size *= 1 - ease(k);
      if (d.do === "light") now.light = mix(now.light, 1, k);
      if (d.do === "dark") now.light = mix(now.light, 0, k);
      if (d.do === "flicker" && k < 1)
        now.light *= seeded(`${id}${Math.floor(t * 14)}`)() > 0.45 ? 1 : 0.12;
      if (d.do === "jump") now.at[1] += 4 * k * (1 - k) * 0.8;
      if (d.do === "shake" && k < 1) {
        now.at[0] += Math.sin(l * 90) * 0.045 * (1 - k);
        now.yaw += Math.sin(l * 70) * 0.02 * (1 - k);
      }
      if (d.do === "move" && Array.isArray(d.to)) {
        const goal = d.to.length === 2 ? [d.to[0], now.at[1], d.to[1]] : d.to;
        now.at = now.at.map((v, i) => mix(v, goal[i]!, ease(k))) as Way;
      }
    }
    return now;
  }
}

const MOST_KEPT = 20_000;
/** A moment at which every deed is over. */
const AFTER_ALL = 1e6;
const isTravel = (deed: PlannedDeed["do"]) => ["walk", "run", "sneak", "carry"].includes(deed);

interface Goes {
  /** When the steps begin, and how long they take. */
  from: number;
  takes: number;
  far: number;
  x: number;
  z: number;
  to: Spot;
}
/** Soft at both ends, steady between them. */
/** A quarter turn is quick, and half a turn takes twice as long. */
const turned = (from: number, to: number, since: number) => {
  const far = Math.abs(Math.atan2(Math.sin(to - from), Math.cos(to - from)));
  return towards(from, to, ease(since / clamp(far / 5.5, 0.22, 0.6)));
};

const soft = (k: number) => k - (Math.sin(2 * Math.PI * k) / (2 * Math.PI)) * 0.35;

export interface PropNow {
  at: Way;
  yaw: number;
  size: number;
  open: number;
  tip: number;
  light: number;
  /** How far the handle of a door is pressed down. */
  handle: number;
  /** The colour of what is behind an open door. */
  behind?: string;
}

function blend(pose: Pose, k: number, left: Way, right: Way) {
  arms(pose, k, left, right);
}

/** How loud a voice is at a moment, between two frames. */
function loudAt(loud: string, seconds: number) {
  const place = seconds * 24;
  const at = (i: number) => Number(loud[clamp(i, 0, loud.length - 1)] ?? 0) / 9;
  const i = Math.floor(place);
  return mix(at(i), at(i + 1), place - i);
}

/** Without a voice, the mouth goes with the words, and stops between sentences. */
function syllables(l: number, text: string) {
  const beat = Math.abs(Math.sin(l * 10.5)) * (0.55 + 0.45 * Math.sin(l * 4.3 + text.length));
  return clamp(0.12 + beat * 0.8);
}

/** Eyes jump a little every second or two, and rest between. */
function glance(t: number, name: string): [number, number] {
  const random = seeded(`${name}/eyes`);
  let [x, y, from] = [0, 0, 0];
  while (from <= t) {
    from += 0.7 + random() * 1.6;
    if (from > t) break;
    [x, y] = [(random() - 0.5) * 0.3, (random() - 0.5) * 0.16];
  }
  return [x, y];
}

/** Kept for each shot, because who asks about one moment of it asks about many. Only for shots that `planFilm` has finished. */
const actings = new WeakMap<PlannedShot, Acting>();
export function actingOf(shot: PlannedShot) {
  const acting = actings.get(shot) ?? new Acting(shot);
  actings.set(shot, acting);
  return acting;
}
