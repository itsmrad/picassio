import type { Acting, PropNow } from "../act.ts";
import { faceOf, isFourLegged } from "../animals.ts";
import type { PlannedDeed } from "../plan.ts";
import type { Way } from "../pose.ts";
import { PROPS } from "../ready.ts";
import type { Prop } from "../schema.ts";
import { clamp, ease, mix, radians, towards } from "../sums.ts";
import { aim, sheetAt, slidesTo, tilts, topAt, wallOf } from "./aims.ts";
import { digAt, digsFrom, SHOVEL_GRIP, shovelAt } from "./dig.ts";
import { add, beside, between, far, handAt, less } from "./limbs.ts";
import { contactsOf, isHandDeed, thingOf } from "./table.ts";

/** Where a thing is when nobody has it, and how much of it is left. */
export interface Rest {
  at: Way;
  yaw: number;
  tip: number;
}
interface State {
  /** From this moment on, in seconds of the shot. */
  t: number;
  /** How long it takes to get from where it was. */
  soft: number;
  /** Who has it, or where it lies. */
  by?: string;
  rest?: Rest;
  /** On its way through the air or over the floor. */
  way?: { from: Way; to: Way; until: number; high: number; turns: number; yaw: number };
  /** 1 is whole, 0 is eaten. */
  left: number;
  /** Under the ground, or gone. */
  hidden?: boolean;
}
export interface Thing {
  id: string;
  prop: Prop;
  states: State[];
}
/** What earlier shots have left behind in this place. */
export interface Before {
  /** By id. Without `by` it lies at its place among the props. */
  things: Record<string, { prop: Prop; by?: string; left?: number; tip?: number }>;
  grounds: Ground[];
}
/** A hole with the earth that came out of it. */
export interface Ground {
  at: Way;
  size: number;
  /** 0 is untouched, 1 as deep as it gets. */
  deep: number;
  heap: Way;
  /** 0 is nothing, 1 all the earth. */
  high: number;
  /** Closed again: a small mound where the hole was. */
  closed: number;
}
export interface HeldNow extends PropNow {
  /** Which way its upper end points, for long things. */
  way?: Way;
  left: number;
  /** Turns over in the air. */
  roll?: number;
}

export function sizeOf(prop: Prop) {
  const ready = PROPS[prop.prop];
  const parts = prop.parts ?? ready?.parts(ready.colour) ?? [];
  const edge = (i: number, s: number) => parts.map((p) => p.at[i]! + (s * p.size[i]!) / 2);
  const [low, high] = [Math.min(0, ...edge(1, -1)), Math.max(0.1, ...edge(1, 1))];
  const wide = Math.max(...edge(0, 1)) - Math.min(...edge(0, -1));
  const deep = Math.max(...edge(2, 1)) - Math.min(...edge(2, -1));
  const s = prop.size;
  return { low: low * s, high: high * s, wide: wide * s, deep: deep * s };
}
/** Too large for one hand. */
export const isLarge = (prop: Prop) => {
  const { high, wide } = sizeOf(prop);
  return wide > 0.66 && high > 0.3 && !isLong(prop);
};
const isLong = (prop: Prop) => {
  const { low, high, wide } = sizeOf(prop);
  return high - low > 0.85 && (high - low > wide * 1.6 || prop.prop === "umbrella");
};
/** How far above its foot a hand takes it. */
export function gripOf(prop: Prop) {
  const { low, high } = sizeOf(prop);
  if (prop.prop === "shovel") return SHOVEL_GRIP * prop.size;
  return isLong(prop) ? 0 : isLarge(prop) ? high * 0.45 : (low + high) / 2;
}

const FLIES = 9;
const TAKES: PlannedDeed["do"][] = ["pick-up", "take", "carry"];

/** Follows all things of a shot from hand to hand, and answers where each is at a moment. */
export class Things {
  readonly all = new Map<string, Thing>();
  private readonly acting: Acting;

  constructor(acting: Acting) {
    this.acting = acting;
  }

  /** Separate from the constructor, because what happens later depends on where things are before. */
  follow() {
    const { shot } = this.acting;
    const { people, cast, place, before } = shot;
    for (const [id, was] of Object.entries(before?.things ?? {})) {
      const isMine = was.by && cast[was.by];
      if (isMine) this.start(id, was.prop, { by: was.by, left: was.left ?? 1 });
      else if (!was.by && (was.left ?? 1) < 1 && place.props.some((p) => p.id === id))
        this.start(id, was.prop, { left: was.left });
    }
    for (const [id, { holds }] of Object.entries(people))
      if (holds && cast[id] && !this.held(id, 0))
        this.start(`${id}/${holds}`, ready(holds), { by: id });
    const deeds = shot.does
      .filter((d) => isHandDeed(d) && cast[d.who])
      .map((d) => ({ d, at: contactsOf(d, isFourLegged(cast[d.who])) }))
      .sort((a, b) => a.at[0]! - b.at[0]!);
    // Whoever digs has the shovel from the start, or it would come out of nowhere. The one that lies
    // there is taken for it, unless they get it in this shot.
    for (const { d } of deeds) {
      if (d.do !== "dig" || !usesShovel(this.acting, d) || this.held(d.who, 0)) continue;
      const gets = deeds.some(({ d: e }) => {
        if (e.at >= d.at || !this.isShovel(thingOf(e) ?? people[e.who]?.holds)) return false;
        return e.do === "give" ? e.to === d.who : e.who === d.who && TAKES.includes(e.do);
      });
      if (gets) continue;
      const lying = place.props.find((p) => p.id && p.prop === "shovel" && !this.all.has(p.id));
      this.start(lying?.id ?? `${d.who}/shovel`, lying ?? ready("shovel"), { by: d.who });
    }
    for (const { d, at } of deeds) {
      this.acting.approach(d);
      this.change(d, at);
    }
  }

  private isShovel = (name?: string) =>
    name === "shovel" ||
    this.acting.shot.place.props.some((p) => p.id === name && p.prop === "shovel");

  private start(id: string, prop: Prop, state: Partial<State>) {
    const first: State = { t: 0, soft: 0, left: 1, ...state };
    if (!first.by && !first.rest) first.rest = this.lying(prop);
    this.all.set(id, { id, prop, states: [first] });
    return this.all.get(id)!;
  }
  private lying = (prop: Prop): Rest => ({
    at: [...prop.at],
    yaw: radians(prop.turn),
    tip: this.acting.shot.before?.things[prop.id ?? ""]?.tip ?? 0,
  });

  /** What is meant by a name: an id, or a kind of thing that somebody holds, or a new one. */
  private find(name: string | undefined, by: string, t: number, fresh?: Partial<State>) {
    if (!name) return this.held(by, t);
    const known = this.all.get(name) ?? this.all.get(`${by}/${name}`);
    if (known) return known;
    const prop = this.acting.shot.place.props.find((p) => p.id === name);
    if (prop) {
      const { at, yaw } = this.acting.still(name, t);
      return this.start(name, prop, { rest: { at, yaw, tip: this.lying(prop).tip } });
    }
    const same = [...this.all.values()].find((one) => one.prop.prop === name);
    if (same) return same;
    const lying = this.acting.shot.place.props.find((p) => p.prop === name && !p.id);
    if (!PROPS[name]) return;
    return this.start(name, { ...ready(name), ...(lying && { at: lying.at }) }, fresh ?? { by });
  }

  /** Not where it is, only who has what: this is asked for while poses are worked out. */
  held(who: string, t: number): Thing | undefined {
    for (const one of this.all.values()) {
      const state = stateAt(one, t);
      if (state.by === who && !state.hidden) return one;
    }
    return undefined;
  }
  /** Since when, so that arms take their time. */
  since(who: string, t: number) {
    const one = this.held(who, t);
    return one ? stateAt(one, t).t : 0;
  }
  has = (id: string) => this.all.has(id);

  private push(one: Thing, state: Partial<State> & { t: number }) {
    const last = one.states.at(-1)!;
    const { by, rest, way, hidden } = state;
    one.states.push({
      ...{ soft: 0.14, left: last.left },
      ...(!by && !rest && !way && hidden === undefined && { by: last.by, rest: last.rest }),
      ...state,
    });
    one.states.sort((a, b) => a.t - b.t);
  }

  /** Whatever was in this hand before is put away. */
  private empty(who: string, t: number, one: Thing) {
    const old = this.held(who, t);
    if (old && old !== one) this.push(old, { t: t - 0.05, hidden: true });
  }

  private change(d: PlannedDeed, contacts: number[]) {
    const { acting } = this;
    const { cast } = acting.shot;
    const [c, last] = [contacts[0]!, contacts.at(-1)!];
    const name = thingOf(d);
    const whom = typeof d.to === "string" && cast[d.to] ? d.to : undefined;
    const mine = () => this.find(name, d.who, d.at);
    const target = () =>
      this.find(name ?? (typeof d.to === "string" && !whom ? d.to : undefined), d.who, d.at);
    switch (d.do) {
      case "pick-up":
      case "carry":
      case "take": {
        const one =
          d.do === "take" && whom
            ? ((name && this.find(name, whom, d.at)) ?? this.held(whom, d.at))
            : this.find(name ?? (typeof d.to === "string" ? d.to : undefined), d.who, d.at, {
                rest: { at: ahead(acting, d), yaw: 0, tip: 0 },
              });
        if (!one || this.held(d.who, c) === one) break;
        this.empty(d.who, c, one);
        this.push(one, { t: c, by: d.who });
        break;
      }
      case "put-down": {
        const one = mine();
        if (one) this.push(one, { t: c, rest: this.resting(one, aim(acting, d, c), d.who, c) });
        break;
      }
      case "give": {
        const one = mine();
        if (!one || !whom) break;
        this.empty(whom, c, one);
        this.push(one, { t: c, by: whom, soft: 0.25 });
        break;
      }
      case "throw": {
        const one = mine();
        if (!one) break;
        const from = this.where(one, c).at;
        this.fly(one, c, from, d, 9);
        break;
      }
      case "kick":
      case "hit":
      case "push":
      case "pull": {
        if (whom) break;
        const one = target();
        const has = one && stateAt(one, c).by;
        // What somebody has in their arms does not slide over the floor.
        if (!one || (has && (d.do === "hit" || (d.do !== "kick" && has === d.who)))) break;
        const now = this.where(one, c);
        if (d.do === "kick" && isLight(one.prop)) this.fly(one, c, now.at, d, 10);
        else if (d.do === "push" || d.do === "pull" || d.do === "kick") {
          const to = slidesTo(acting, d, now.at);
          const until = d.do === "kick" ? c + 0.4 : d.at + d.for * 0.92;
          const way = { from: now.at, to, until, high: 0, turns: 0, yaw: now.yaw };
          this.push(one, { t: c, soft: 0, way });
          // Past the edge of a table it falls.
          const edge = Array.from({ length: 20 }, (_, i) => (i + 1) / 20).find((k) => {
            const [x, y, z] = between(now.at, to, slide(k));
            return topAt(acting, x, z) < y - 0.15;
          });
          if (edge === undefined)
            this.push(one, { t: until, soft: 0, rest: { at: to, yaw: now.yaw, tip: now.tip } });
          else {
            const floor: Way = [to[0], topAt(acting, to[0], to[2]), to[2]];
            const from = between(now.at, to, slide(edge));
            this.flyTo(one, mix(c, until, edge), from, floor, 0.35, 1);
          }
        }
        break;
      }
      case "eat":
      case "drink": {
        const one = target();
        if (!one) break;
        const isHeld = stateAt(one, d.at).by === d.who;
        if (!isHeld && !isFourLegged(cast[d.who]) && !isLarge(one.prop)) {
          const taken = d.at + d.for * 0.17;
          this.empty(d.who, taken, one);
          this.push(one, { t: taken, by: d.who });
        }
        const whole = stateAt(one, d.at).left;
        if (d.do === "drink") {
          this.push(one, { ...stateAt(one, last), t: last, soft: 0, left: 0 });
          break;
        }
        for (const [i, t] of contacts.entries()) {
          const state = stateAt(one, t);
          const left = whole * (1 - (i + 1) / contacts.length);
          this.push(one, { ...state, t, soft: 0, left });
        }
        break;
      }
      case "dig": {
        if (!name || this.isShovel(name)) break;
        const hole = aim(acting, d, d.at);
        const { size } = digAt(acting, d);
        const one = this.find(name, d.who, 0, { rest: { at: hole, yaw: 0, tip: 0 } });
        if (!one) break;
        // Until it comes out nobody knows that it is there.
        one.states = [{ t: 0, soft: 0, left: 1, hidden: true }];
        const { yaw } = acting.stand(d.who, last);
        const from = add(hole, [0, -0.4, 0]);
        const edge = beside(hole, yaw, [size * 0.95, 0, -size * 0.35]);
        this.flyTo(one, last + 0.06, from, this.resting(one, edge, d.who, last).at, 0.5, 1);
        break;
      }
      case "type":
      case "write": {
        // What they write with is in their hand, and what they type on before them.
        if (d.do === "write") {
          if (!this.held(d.who, d.at) && this.acting.shot.cast[d.who]!.kind === "person")
            this.start(`${d.who}/pencil`, ready("pencil"), { by: d.who });
          break;
        }
        const isThere = acting.shot.place.props.some(
          (p) => /laptop|tv|phone|keyboard/.test(p.prop) && (p.id === d.to || p.id === name),
        );
        if (isThere) break;
        const { at } = sheetAt(acting, d);
        this.start(`${d.who}/laptop`, ready("laptop"), {
          rest: { at: add(at, [0, -0.03, 0]), yaw: acting.stand(d.who, d.at + 0.13).yaw, tip: 0 },
        });
        break;
      }
      case "bury": {
        const one = this.find(name, d.who, d.at);
        if (!one) break;
        const hole = aim(acting, d, c);
        this.flyTo(one, c, this.where(one, c).at, add(hole, [0, -0.35, 0]), 0.3, 0);
        this.push(one, { t: last, hidden: true });
        break;
      }
    }
  }

  private fly(one: Thing, t: number, from: Way, d: PlannedDeed, speed: number) {
    const { shot } = this.acting;
    const whom = typeof d.to === "string" && shot.cast[d.to] ? d.to : undefined;
    if (!whom) {
      const { acting } = this;
      const floor = ([x, , z]: Way): Way => [x, topAt(acting, x, z), z];
      const wall = d.do === "throw" ? wallOf(acting, d.to, t) : undefined;
      const goal =
        d.do === "kick" ? floor(slidesTo(acting, d, from)) : (wall?.hit ?? aim(acting, d, t));
      const { at } = this.resting(one, goal, d.who, t);
      const takes = clamp(far(from, at) / speed, 0.3, 1.1);
      this.flyTo(one, t, from, at, takes, 1);
      // From a wall, or from a point in the air, it falls.
      const low = wall?.foot ?? (Array.isArray(d.to) ? floor(goal) : goal);
      if (low[1] < goal[1] - 0.15)
        this.flyTo(one, t + takes, at, this.resting(one, low, d.who, t).at, 0.4, 1);
      return;
    }
    const caught = shot.does
      .filter((e) => e.who === whom && e.do === "catch")
      .map((e) => contactsOf(e)[0]!)
      .find((at) => at > t + 0.1);
    const { x, z, up, yaw } = this.acting.stand(whom, caught ?? t + 0.4);
    const figure = shot.cast[whom]!;
    const chest = add([x, up, z], [0, faceOf(figure).high * 0.52 * figure.size, 0]);
    const until = caught ?? t + clamp(far(from, chest) / FLIES, 0.25, 1);
    if (caught) {
      const to = beside(chest, yaw, [0.2, 0, 0.8 * figure.size]);
      const way = { from, to, until, high: 0.5, turns: 1, yaw: 0 };
      this.push(one, { t, soft: 0, way });
      this.empty(whom, until, one);
      this.push(one, { t: until, by: whom });
      return;
    }
    // It bounces off them, back to where it came from, and lies there.
    const towardsMe = less(from, chest);
    const long = Math.hypot(towardsMe[0], towardsMe[2]) || 1;
    const edge = 0.35 * figure.size;
    const hit = add(chest, [(towardsMe[0] / long) * edge, 0, (towardsMe[2] / long) * edge]);
    const way = { from, to: hit, until, high: 0.35, turns: 1, yaw: 0 };
    this.push(one, { t, soft: 0, way });
    const back = Math.min(1.3, long * 0.5);
    const lies: Way = [x + (towardsMe[0] / long) * back, up, z + (towardsMe[2] / long) * back];
    this.flyTo(one, until, hit, this.resting(one, lies, whom, until).at, 0.4, 1);
  }

  private flyTo(one: Thing, t: number, from: Way, to: Way, takes: number, turns: number) {
    const high = Math.max(0.35, Math.hypot(to[0] - from[0], to[2] - from[2]) * 0.16);
    this.push(one, { t, soft: 0, way: { from, to, until: t + takes, high, turns, yaw: 0 } });
    this.push(one, { t: t + takes, soft: 0, rest: { at: to, yaw: 0.4, tip: 0 } });
  }

  /** On the floor, or on what stands there. */
  private resting(one: Thing, [x, y, z]: Way, who: string, t: number): Rest {
    const { low } = sizeOf(one.prop);
    return { at: [x, y - low, z], yaw: this.acting.stand(who, t).yaw, tip: 0 };
  }

  where(one: Thing, t: number): HeldNow {
    const i = one.states.findLastIndex((state) => state.t <= t);
    const state = one.states[Math.max(0, i)]!;
    const now = this.of(one, state, t);
    if (i < 1 || t >= state.t + state.soft) return now;
    const was = this.of(one, one.states[i - 1]!, t);
    const k = ease((t - state.t) / state.soft);
    return {
      ...now,
      at: between(was.at, now.at, k),
      yaw: towards(was.yaw, now.yaw, k),
      ...((was.way || now.way) && { way: between(was.way ?? [0, 1, 0], now.way ?? [0, 1, 0], k) }),
    };
  }

  /** Whose pose is being worked out to know where a thing is. */
  private readonly asked = new Set<string>();
  /** Nothing when it is asked for within itself: two people reach for what the other one has. */
  private poseOf(who: string, t: number) {
    if (this.asked.has(who)) return;
    this.asked.add(who);
    const pose = this.acting.pose(who, t);
    this.asked.delete(who);
    return pose;
  }

  private of({ prop, id }: Thing, state: State, t: number): HeldNow {
    const { acting } = this;
    const base = acting.shot.place.props.some((p) => p.id === id)
      ? acting.still(id, t)
      : { open: 0, light: 1, handle: 0, tip: 0 };
    const all = { ...base, size: state.hidden ? 0 : prop.size, left: state.left };
    if (state.by && acting.shot.cast[state.by]) {
      const who = state.by;
      const figure = acting.shot.cast[who]!;
      const pose = this.poseOf(who, t);
      if (!pose) {
        // About there is good enough.
        const { x, z, up, yaw } = acting.stand(who, t);
        const { size } = figure;
        return { ...all, at: beside([x, up, z], yaw, [0, 1.4 * size, 0.8 * size]), yaw, tip: 0 };
      }
      const out = Math.min(0.12, sizeOf(prop).wide / 3);
      const right = handAt(figure, pose, 1, out);
      const [grip, { yaw }] = [gripOf(prop), pose];
      const tool = prop.prop === "shovel" && shovelAt(acting, who, t);
      if (isLarge(prop) && !isFourLegged(figure)) {
        const middle = between(handAt(figure, pose, -1), right, 0.5);
        return { ...all, at: add(middle, [0, -grip, 0]), yaw, tip: 0 };
      }
      const up: Way = isLong(prop) ? beside([0, 0, 0], yaw, [0, 1, 0.25]) : [0, 1, 0];
      const pours = tilts(acting, who, t);
      const way = pours ? beside([0, 0, 0], yaw, [pours.side, pours.up, pours.ahead]) : up;
      const long = far(way) || 1;
      const at = less(right, [
        (way[0] / long) * grip,
        (way[1] / long) * grip,
        (way[2] / long) * grip,
      ]);
      if (pours?.near) at.splice(0, 3, ...add(at, beside([0, 0, 0], yaw, pours.near)));
      if (tool)
        return {
          ...{ ...all, yaw, tip: 0 },
          ...{ at: between(at, tool.at, tool.on), way: between(way, tool.way, tool.on) },
        };
      return { ...all, at, yaw, tip: 0, way };
    }
    if (state.way) {
      const { from, to, until, high, turns, yaw } = state.way;
      const k = clamp((t - state.t) / Math.max(0.05, until - state.t));
      const isSliding = !high;
      const at = between(from, to, isSliding ? slide(k) : k);
      at[1] += 4 * high * k * (1 - k);
      return { ...all, at, yaw: yaw + (isSliding ? 0 : k * 3), roll: k * turns * Math.PI * 2 };
    }
    const { at, yaw, tip } = state.rest ?? this.lying(prop);
    // What has just fallen springs up twice, lower each time.
    const since = t - state.t;
    const flew = state.t > 0 && !!state.rest && state.soft === 0 && since < 0.42;
    const hop = !flew
      ? 0
      : since < 0.27
        ? 0.17 * Math.sin((since / 0.27) * Math.PI)
        : 0.05 * Math.sin(((since - 0.27) / 0.15) * Math.PI);
    const isFlung = flew && this.cameThroughAir(id, state);
    return { ...all, at: isFlung ? add(at, [0, hop, 0]) : [...at], yaw, tip };
  }
  private cameThroughAir(id: string, state: State) {
    const { states } = this.all.get(id)!;
    return !!states[states.indexOf(state) - 1]?.way?.high;
  }

  /** The ground at a moment: what earlier shots left, and what is dug now. */
  grounds(t: number): Ground[] {
    return digsFrom(this.acting, t, this.acting.shot.before?.grounds);
  }

  /** What the next shot begins with. Whatever is still on its way has arrived by then. */
  after(t: number): { one: Thing; state: State; now: HeldNow }[] {
    return [...this.all.values()].map((one) => {
      const last = stateAt(one, t);
      const state = last.way
        ? (one.states.slice(one.states.indexOf(last)).find(({ way }) => !way) ?? last)
        : last;
      return { one, state, now: this.where(one, state === last ? t : state.t + 1) };
    });
  }
}

/** Quick at first, and heavy at the end. */
export const slide = (k: number) => mix(ease(k), k, 0.5);
const stateAt = (one: Thing, t: number) =>
  one.states[
    Math.max(
      0,
      one.states.findLastIndex((state) => state.t <= t),
    )
  ]!;
const isLight = (prop: Prop) => {
  const { high, wide } = sizeOf(prop);
  return high < 1 && wide < 1;
};
/** Something that nobody has put anywhere lies before them. */
function ahead(acting: Acting, d: PlannedDeed): Way {
  const { x, z, yaw } = acting.stand(d.who, Math.max(0, d.at - 0.01));
  const [px, , pz] = beside([x, 0, z], yaw, [0.42, 0, 0.95]);
  return [px, topAt(acting, px, pz), pz];
}
const ready = (name: string): Prop => ({ prop: name, at: [0, 0, 0], turn: 0, size: 1 });
export function usesShovel(acting: Acting, d: PlannedDeed) {
  return acting.shot.cast[d.who]?.kind === "person" && d.thing !== "hands";
}
