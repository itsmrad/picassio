import { Acting } from "../act.ts";
import type { PlannedShot } from "../plan.ts";
import { PROPS } from "../ready.ts";
import type { Prop, Standing } from "../schema.ts";
import { tried } from "../tried.ts";
import { isHandDeed, thingOf } from "./table.ts";
import type { Before, Ground } from "./things.ts";

/**
 * What one shot changes is still so in the next: whoever took the key has it, the chair lies where it
 * fell, and the hole is there. Goes through the shots in order, and answers with what does not fit.
 */
export function carryOn(
  shots: PlannedShot[],
  /** What each shot itself says about people, and not the place. */
  own: Record<string, Standing>[] = [],
): string[] {
  const problems: string[] = [];
  /** Of each place: props that are somewhere else now, or gone. */
  const moved = new Map<string, Map<string, { prop?: Prop; left?: number; tip?: number }>>();
  const grounds = new Map<string, Ground[]>();
  /** Things in hands go with people to other places. */
  const hands = new Map<string, { id: string; prop: Prop; left: number }>();
  const placeOf = new Map<string, string>();
  /** Things that somebody held by the words of the scene, and has no more. */
  const given = new Set<string>();
  /** Whoever grew or shrank stays so, everywhere. */
  const sizes = new Map<string, number>();
  /** What the first place that says it makes of somebody. They are so before they come there too. */
  const firstSizes = new Map<string, number>();
  for (const [i, { people }] of shots.entries())
    for (const [who, { size }] of Object.entries(people))
      if (size && !own[i]?.[who]?.size && !firstSizes.has(who)) firstSizes.set(who, size);

  const goOn = (shot: PlannedShot, i: number) => {
    for (const who of Object.keys(shot.cast)) {
      const times = own[i]?.[who]?.size ?? sizes.get(who) ?? firstSizes.get(who);
      if (times === undefined) continue;
      sizes.set(who, times);
      const figure = shot.cast[who]!;
      shot.cast = { ...shot.cast, [who]: { ...figure, size: figure.size * times } };
    }
    for (const { do: deed, who, times = 1.6 } of shot.does)
      if (deed === "grow" && shot.cast[who]) sizes.set(who, (sizes.get(who) ?? 1) * times);
    const here = moved.get(shot.placeId) ?? new Map();
    moved.set(shot.placeId, here);
    for (const [who, { holds }] of Object.entries(own[i] ?? {})) {
      if (!holds) continue;
      // They have it again, because the shot says so.
      given.delete(`${who}/${holds}`);
      for (const one of moved.values()) one.delete(`${who}/${holds}`);
    }
    const things: Before["things"] = {};
    const props = shot.place.props.flatMap((prop): Prop[] => {
      const now = prop.id ? here.get(prop.id) : undefined;
      if (!now) return [prop];
      if (now.prop) things[prop.id!] = { prop: now.prop, left: now.left, tip: now.tip };
      return now.prop ? [now.prop] : [];
    });
    for (const [id, now] of here)
      if (now.prop && !props.some((p) => p.id === id)) {
        props.push({ ...now.prop, id });
        things[id] = { prop: { ...now.prop, id }, left: now.left, tip: now.tip };
      }
    for (const [who, { holds, ...rest }] of Object.entries(shot.people))
      if (holds && given.has(`${who}/${holds}`)) shot.people = { ...shot.people, [who]: rest };
    for (const [who, { id, prop, left }] of hands) {
      if (!shot.cast[who]) continue;
      // A shovel that nobody spoke of does not go along to another place.
      if (id === `${who}/shovel` && shot.placeId !== placeOf.get(id)) continue;
      // Whoever has written puts the pencil away.
      if (id === `${who}/pencil`) continue;
      // What the shot itself says about their hands is right.
      const { holds } = shot.people[who] ?? {};
      if (holds && holds !== prop.prop) hands.delete(who);
      else {
        things[id] = { prop, by: who, left };
        looksOn(shot, who, id);
      }
    }
    shot.place = { ...shot.place, props };
    const holes = grounds.get(shot.placeId) ?? [];
    if (Object.keys(things).length || holes.length) shot.before = { things, grounds: holes };

    const changes =
      shot.does.some((d) => isHandDeed(d) || ["move", "tip", "fall", "vanish"].includes(d.do)) ||
      Object.values(things).some(({ by }) => by);
    if (!changes) return;
    problems.push(...missing(shot));
    const acting = new Acting(shot);
    problems.push(...acting.rushed, ...goesToOwn(shot, acting));
    const end = shot.seconds;
    for (const prop of shot.place.props) {
      if (!prop.id || acting.things.has(prop.id)) continue;
      if (
        !shot.does.some(
          (d) => d.who === prop.id && ["move", "tip", "fall", "vanish"].includes(d.do),
        )
      )
        continue;
      const now = acting.still(prop.id, end);
      here.set(
        prop.id,
        now.size < 0.01 ? {} : { prop: { ...prop, at: now.at }, ...(now.tip && { tip: 1 }) },
      );
    }
    for (const who of Object.keys(shot.cast)) hands.delete(who);
    for (const { one, state, now } of acting.things.after(end)) {
      if (one.id.includes("/") && state.by !== one.id.split("/")[0]) given.add(one.id);
      const isEmpty = state.left < 0.01 && !/bowl|cup/.test(one.prop.prop);
      if (state.hidden || isEmpty) here.set(one.id, {});
      else if (state.by) {
        here.set(one.id, {});
        placeOf.set(one.id, shot.placeId);
        hands.set(state.by, { id: one.id, prop: one.prop, left: state.left });
      } else
        here.set(one.id, {
          prop: { ...one.prop, at: now.at, turn: (now.yaw * 180) / Math.PI },
          left: state.left,
          tip: now.tip,
        });
    }
    grounds.set(shot.placeId, acting.things.grounds(end));
  };
  const say = (what: string) => problems.push(what);
  for (const [i, shot] of shots.entries()) tried(shot, say, () => goOn(shot, i), undefined);
  return problems;
}

/** Whoever looked at a thing before they took it looks to where it was, and not after their own hand. */
function looksOn(shot: PlannedShot, who: string, id: string) {
  const { facing, ...rest } = shot.people[who] ?? {};
  if (facing !== id) return;
  const was = shot.place.props.find((prop) => prop.id === id)?.at;
  const [x, z] = rest.at ?? [0, 0];
  const turned = was && { facing: (Math.atan2(was[0] - x, was[2] - z) * 180) / Math.PI };
  shot.people = { ...shot.people, [who]: { ...rest, ...turned } };
}

/** Whoever turns or goes to what is in their own hand, which goes along with them. */
function goesToOwn({ id, does, cast }: PlannedShot, acting: Acting): string[] {
  return does
    .filter(
      (d) =>
        ["turn", "walk", "run", "sneak"].includes(d.do) &&
        !!cast[d.who] &&
        typeof d.to === "string" &&
        acting.things.held(d.who, d.at)?.id === d.to,
    )
    .map(
      (d) =>
        `shot ${id}: ${d.who} does ${d.do} to "${d.to}", which is in their own hand. Use somebody, another thing, or a point.`,
    );
}

/** Deeds that speak of things that are nowhere. */
function missing(shot: PlannedShot): string[] {
  const has = (name: string) =>
    !!shot.cast[name] ||
    Object.hasOwn(PROPS, name) ||
    !!shot.before?.things[name] ||
    shot.place.props.some((p) => p.id === name || p.prop === name) ||
    shot.does.some((d) => d.thing === name && d.do === "dig");
  return shot.does.flatMap((d) => {
    if (!isHandDeed(d) || !shot.cast[d.who]) return [];
    const where = `shot ${shot.id}: ${d.who} does ${d.do}`;
    const found: string[] = [];
    for (const name of [thingOf(d), d.to])
      if (typeof name === "string" && !has(name))
        found.push(
          `${where} with "${name}", which is not there. Use the id of a prop, somebody's name, or a ready prop.`,
        );
    if (
      ["pick-up", "take", "push", "pull", "kick", "hit", "carry"].includes(d.do) &&
      !thingOf(d) &&
      typeof d.to !== "string"
    )
      found.push(`${where}, but not with what. Give "thing": the id of a prop.`);
    if (d.do === "give" && !(typeof d.to === "string" && shot.cast[d.to]))
      found.push(`${where}, but not to whom. Give "to": somebody who is there.`);
    return found;
  });
}
