import * as THREE from "three";
import type { Acting } from "../act.ts";
import { isFourLegged } from "../animals.ts";
import { group, mesh, paint } from "../parts.ts";
import type { PlannedDeed } from "../plan.ts";
import type { Way } from "../pose.ts";
import { PROPS } from "../ready.ts";
import type { GROUNDS, Place, Prop } from "../schema.ts";
import { buildProp, type PropBody } from "../set.ts";
import { clamp, ease, mix, seeded } from "../sums.ts";
import { HOLES, light } from "../toy.ts";
import { pieceMesh } from "../worlds/build.ts";
import { aim, sheetAt } from "./aims.ts";
import { digAt, shovelAt, strokeAt } from "./dig.ts";
import { add, beside, between } from "./limbs.ts";
import { penAt } from "./moves.ts";
import { eatenParts } from "./props.ts";
import { contactsOf, thingOf } from "./table.ts";
import type { Ground } from "./things.ts";

/** Draws what deeds change: things from hand to hand, food that gets less, holes, heaps, and earth in the air. */

const EARTH: Partial<Record<(typeof GROUNDS)[number], string>> = {
  snow: "#dfe9ff",
  sand: "#d8b678",
};
export const earthOf = (place: Place) => EARTH[place.ground ?? "grass"] ?? "#6d4526";
const darker = (colour: string, by: number) =>
  `#${new THREE.Color(colour).multiplyScalar(by).getHexString()}`;

/** Clods that lie on each other, with their middle at 0. All of them together are one heap. */
function heapOf(colour: string, name: string) {
  const random = seeded(name);
  const tones = [colour, darker(colour, 0.8), darker(colour, 1.18)].map((c) => paint(c, "plaster"));
  const clods = Array.from({ length: 34 }, (_, i) => {
    const k = i / 34;
    // The first ones lie wide, the last ones on top.
    const [turn, far] = [i * 2.4 + random(), (1 - k) ** 0.6 * 0.62 * (0.55 + 0.45 * random())];
    const size = 0.16 + random() * 0.2;
    const it = mesh("box", [size, size * 0.8, size], [0, 0, 0], tones[i % 3]!, 0.05);
    it.position.set(Math.cos(turn) * far, k * 0.5 * (1 - far * 0.6), Math.sin(turn) * far);
    it.rotation.set(random() * 3, random() * 3, random() * 3);
    return it;
  });
  const core = mesh("sphere", [1.1, 0.75, 1.1], [0, 0, 0], tones[0]!);
  const root = group(core, ...clods);
  return {
    root,
    show(at: Way, high: number) {
      root.visible = high > 0.01;
      root.position.set(...at);
      core.scale.set(mix(0.3, 1, high), Math.max(0.01, high), mix(0.3, 1, high));
      for (const [i, it] of clods.entries()) {
        const k = clamp(high * 34 - i);
        it.visible = k > 0;
        it.scale.setScalar(Math.max(0.01, k));
      }
    },
  };
}

/** A real hole: the floor is left out there, and this is what is seen below it. */
function holeOf(colour: string, name: string) {
  const random = seeded(`${name}rim`);
  const at = (k: number) =>
    new THREE.Vector2(1.02 * Math.cos((k * Math.PI) / 2) ** 0.7, -Math.sin((k * Math.PI) / 2));
  const wall = new THREE.LatheGeometry(
    Array.from({ length: 9 }, (_, i) => at(i / 8)).reverse(),
    22,
  );
  const spots = wall.getAttribute("position")!;
  for (let i = 0; i < spots.count; i++)
    if (spots.getY(i) < -0.05)
      spots.setY(i, spots.getY(i) * (0.88 + 0.24 * seeded(`${i % 9}${Math.floor(i / 9) % 22}`)()));
  wall.computeVertexNormals();
  const bowl = new THREE.Mesh(wall, holePaint(colour));
  bowl.receiveShadow = false;
  const tones = [colour, darker(colour, 0.78)].map((c) => paint(c, "plaster"));
  const rim = Array.from({ length: 20 }, (_, i) => {
    const size = 0.2 + random() * 0.16;
    const it = mesh("box", [size * 1.3, size, size], [0, 0, 0], tones[i % 2]!, 0.05);
    const [turn, far] = [(i / 20) * Math.PI * 2 + random() * 0.2, 1.02 + random() * 0.14];
    it.position.set(Math.cos(turn) * far, -0.01, Math.sin(turn) * far);
    it.rotation.set(random(), -turn + random() * 0.6, random());
    return it;
  });
  const root = group(bowl, ...rim);
  return {
    root,
    show({ at: [x, y, z], size, deep, closed }: Ground) {
      root.visible = deep > 0.01 && closed < 0.98;
      const wide = size * mix(0.45, 1, ease(deep)) * (1 - 0.4 * closed);
      root.position.set(x, y, z);
      bowl.scale.set(wide, Math.max(0.05, 0.75 * deep * size * 1.5 * (1 - closed)), wide);
      for (const it of rim) it.scale.setScalar(1);
      root.scale.set(1, 1, 1);
      for (const it of rim) {
        const long = Math.hypot(it.position.x, it.position.z) || 1;
        const far = wide * 1.06;
        it.position.x *= far / long;
        it.position.z *= far / long;
      }
      return wide;
    },
  };
}
const holePaints = new Map<string, THREE.Material>();
function holePaint(colour: string) {
  let made = holePaints.get(colour);
  if (!made) {
    const [top, low] = [
      new THREE.Color(darker(colour, 0.62)),
      new THREE.Color(darker(colour, 0.1)),
    ];
    made = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { top: { value: top }, low: { value: low }, night: light.night },
      vertexShader:
        "varying float deep; void main() { deep = -position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader:
        "varying float deep; uniform vec3 top, low; uniform float night; void main() { gl_FragColor = vec4(mix(top, low, smoothstep(0.0, 0.85, deep)) * mix(1.0, 0.45, night), 1.0); }",
    });
    holePaints.set(colour, made);
  }
  return made;
}

/** Clods on their way from the hole to the heap. A few stay where they fall. */
function flyingOf(colour: string, name: string, count: number) {
  const tones = [colour, darker(colour, 0.75), darker(colour, 1.2)].map((c) => paint(c, "plaster"));
  const random = seeded(`${name}fly`);
  const all = Array.from({ length: count }, (_, i) => {
    const size = 0.09 + random() * 0.14;
    const it = mesh("box", [size, size, size], [0, 0, 0], tones[i % 3]!, 0.03);
    const own = {
      x: random() - 0.5,
      z: random() - 0.5,
      high: 0.45 + random() * 0.6,
      late: random(),
      side: i % 2 ? 1 : -1,
    };
    return { it, own };
  });
  return {
    root: group(...all.map(({ it }) => it)),
    /** `l` is the time since they left. */
    show(l: number, from: Way, to: Way, wide: number, past = 0) {
      for (const { it, own } of all) {
        const k = (l - own.late * 0.12) / (0.42 + own.high * 0.14);
        it.visible = k > 0 && k < 1;
        if (!it.visible) continue;
        const goal = add(to, [own.x * wide, 0.1, own.z * wide]);
        const [x, y, z] = between(add(from, [own.x * 0.4, 0, own.z * 0.4]), goal, k);
        // Paws throw it out left and right of the body.
        const [dx, dz] = [to[0] - from[0], to[2] - from[2]];
        const long = Math.hypot(dx, dz) || 1;
        const out = own.side * past * Math.sin(k * Math.PI);
        it.position.set(
          x + (dz / long) * out,
          y + 4 * own.high * k * (1 - k),
          z - (dx / long) * out,
        );
        it.rotation.set(l * 9 * own.x, l * 11, l * 8 * own.z);
      }
    },
  };
}

/** Crumbs that fall when somebody bites. */
function crumbsOf(colour: string, name: string) {
  const random = seeded(name);
  const all = Array.from({ length: 7 }, () => {
    const size = 0.025 + random() * 0.03;
    const it = mesh("box", [size, size, size], [0, 0, 0], paint(colour, "plaster"), 0.01);
    return { it, x: (random() - 0.5) * 0.7, z: random() * 0.5, up: random() * 0.6 };
  });
  return {
    root: group(...all.map(({ it }) => it)),
    show(l: number, [x, y, z]: Way, floor: number) {
      for (const one of all) {
        const high = y + one.up * l - 5.5 * l * l;
        one.it.visible = l > 0 && l < 1.2 && high > floor;
        one.it.position.set(x + one.x * l, high, z + one.z * l);
      }
    },
  };
}

/** Lines that grow behind the pen, on a sheet of their own unless it is a board. */
function writingOf(acting: Acting, d: PlannedDeed) {
  const { at, right, up } = sheetAt(acting, d);
  const contacts = contactsOf(d);
  const isBoard = up[1] > 0.5;
  const root = new THREE.Group();
  const [r, u] = [new THREE.Vector3(...right), new THREE.Vector3(...up)];
  root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, r.clone().cross(u)));
  root.position.set(...at);
  if (!isBoard)
    root.add(mesh("box", [0.66, 0.6, 0.03], [0, 0, 0], paint("#fffdf4", "cloth"), 0.01));
  const ink = paint(d.colour ?? (isBoard ? "#fffdf4" : "#26304a"));
  const bits = [0, 1, 2].flatMap((line) =>
    Array.from({ length: 12 }, (_, i) => {
      const it = mesh("box", [0.034, 0.05, 0.012], [0, 0, 0], ink, 0.005);
      it.position.set(-0.24 + (i / 11) * 0.48, 0.17 - line * 0.16 + (i % 2) * 0.035, 0.022);
      it.rotation.z = i % 2 ? 0.7 : -0.7;
      root.add(it);
      return { it, k: line + i / 12 };
    }),
  );
  return {
    root,
    show(t: number) {
      const { line, along } = penAt(contacts, t);
      for (const { it, k } of bits) it.visible = t > contacts[0]! && line + along >= k;
    },
  };
}

/** What runs from a jug into a cup, and what has come together there. */
function streamOf(acting: Acting, d: PlannedDeed) {
  const water = paint(d.colour ?? "#58b4ee", "plastic");
  const [c] = contactsOf(d) as [number];
  const end = d.at + d.for * 0.84;
  const goal = aim(acting, d, c);
  const isCup = typeof d.to === "string";
  const beam = mesh("cylinder", [0.09, 1, 0.09], [0, 0, 0], water, 0.02);
  const pool = mesh("cylinder", [1, 0.03, 1], [goal[0], goal[1] + 0.01, goal[2]], water);
  const drops = Array.from({ length: 6 }, () =>
    mesh("sphere", [0.06, 0.06, 0.06], [0, 0, 0], water),
  );
  return {
    root: group(beam, pool, ...drops),
    show(t: number) {
      const isOn = t > c && t < end + 0.12;
      const { yaw } = acting.stand(d.who, t);
      const lip = add(goal, beside([0, 0, 0], yaw, [0, 0.72, 0]));
      const top = lip[1] - ease((t - end) / 0.12) * (lip[1] - goal[1]);
      const low = mix(lip[1], goal[1], ease((t - c) / 0.14));
      beam.visible = isOn && top - low > 0.02;
      beam.position.set(goal[0], (top + low) / 2, goal[2]);
      const wobble = 1 + 0.15 * Math.sin(t * 40);
      beam.scale.set(wobble, Math.max(0.01, top - low), wobble);
      const full = clamp((t - c - 0.14) / (end - c));
      pool.visible = full > 0;
      const wide = isCup ? 0.2 : 0.2 + 1.1 * Math.sqrt(full);
      pool.scale.set(wide, 1, wide);
      for (const [i, it] of drops.entries()) {
        const l = (t * 3.1 + i / 6) % 1;
        it.visible = isOn && t > c + 0.14 && t < end;
        const far = 0.32 * l;
        it.position.set(
          goal[0] + Math.cos(i * 1.05) * far,
          goal[1] + 0.05 + 0.9 * l * (1 - l),
          goal[2] + Math.sin(i * 1.05) * far,
        );
      }
    },
  };
}

const partsOf = (prop: Prop) => {
  const ready = PROPS[prop.prop];
  return prop.parts ?? ready?.parts(prop.colour ?? ready.colour) ?? [];
};
const UP = new THREE.Vector3(0, 1, 0);

/** Everything that deeds bring to a shot. */
export function buildDeeds(acting: Acting, props: Map<string, PropBody>) {
  const { shot, things } = acting;
  const root = new THREE.Group();
  const lamps: NonNullable<PropBody["lamp"]>[] = [];
  const earth = earthOf(shot.place);
  const digs = shot.does.filter((d) => (d.do === "dig" || d.do === "bury") && shot.cast[d.who]);
  const count = (shot.before?.grounds.length ?? 0) + digs.length;
  const holes = Array.from({ length: count }, (_, i) => {
    const one = {
      hole: holeOf(earth, `${i}`),
      heap: heapOf(earth, `${i}`),
      mound: heapOf(earth, `m${i}`),
    };
    root.add(one.hole.root, one.heap.root, one.mound.root);
    return one;
  });
  const flying = digs.map((d, i) => {
    const contacts = contactsOf(d, isFourLegged(shot.cast[d.who]));
    const own = contacts.map((_, k) => flyingOf(earth, `${shot.id}${i}${k}`, 9));
    root.add(...own.map((one) => one.root));
    const load = heapOf(earth, `load${i}`);
    root.add(load.root);
    return { d, own, load };
  });
  const bites = shot.does.flatMap((d) => {
    const one =
      d.do === "eat" ? (things.all.get(thingOf(d) ?? "") ?? things.held(d.who, d.at)) : undefined;
    if (!one || !shot.cast[d.who]) return [];
    const colour = one.prop.colour ?? PROPS[one.prop.prop]?.colour ?? "#c9a070";
    const contacts = contactsOf(d);
    const own = contacts.map((_, k) => crumbsOf(colour, `${shot.id}${one.id}${k}`));
    root.add(...own.map((c) => c.root));
    return [{ one, own, contacts, who: d.who }];
  });
  const more = shot.does.flatMap((d) => {
    if (!shot.cast[d.who] || (d.do !== "write" && d.do !== "pour")) return [];
    const one = d.do === "write" ? writingOf(acting, d) : streamOf(acting, d);
    root.add(one.root);
    return [one];
  });
  const drawn = [...things.all.values()].map((one) => {
    // With an id among the props it is drawn there already, unless it changes its shape.
    const isEaten = one.states.some((s) => s.left < 1);
    const there = isEaten ? undefined : props.get(one.id);
    const body = there ?? buildProp({ ...one.prop, at: [0, 0, 0], turn: 0 });
    if (!there) {
      root.add(body.root);
      if (body.lamp) lamps.push(body.lamp);
    }
    const eaten = new Map<string, THREE.Group>();
    return { one, body, eaten, isEaten, whole: [...body.root.children] };
  });
  return {
    root,
    lamps,
    show(t: number) {
      for (const { one, body, eaten, isEaten, whole } of drawn) {
        const now = things.where(one, t);
        body.show(now);
        const { root: it } = body;
        if (now.tip === 0) {
          it.rotation.set(0, 0, 0);
          it.quaternion.setFromAxisAngle(UP, now.yaw);
          if (now.way) {
            const way = new THREE.Vector3(...now.way).normalize();
            it.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(UP, way));
          }
          if (now.roll) it.rotateX(now.roll);
        }
        if (!isEaten) continue;
        const old = props.get(one.id);
        if (old) old.root.visible = false;
        const key = now.left.toFixed(2);
        for (const child of whole) child.visible = now.left > 0.99;
        if (now.left <= 0.99 && !eaten.has(key)) {
          const rest = group(
            ...eatenParts(one.prop.prop, partsOf(one.prop), now.left).map((part) =>
              pieceMesh(part),
            ),
          );
          eaten.set(key, rest);
          it.add(rest);
        }
        for (const [k, rest] of eaten) rest.visible = k === key;
      }
      for (const { one, own, contacts, who } of bites) {
        // From between the mouth and the food.
        const { up } = acting.stand(who, t);
        for (const [k, crumbs] of own.entries()) {
          const { at } = things.where(one, contacts[k]! - 0.01);
          const face = acting.spot(who, contacts[k]!)!;
          crumbs.show(
            t - contacts[k]!,
            [mix(face[0], at[0], 0.8), at[1] + 0.12, mix(face[2], at[2], 0.9)],
            up,
          );
        }
      }
      for (const one of more) one.show(t);
      const grounds = things.grounds(t);
      for (const [i, spot] of light.holes.value.entries()) if (i < HOLES) spot.set(0, 0, 0, 0);
      for (const [i, { hole, heap, mound }] of holes.entries()) {
        const g = grounds[i];
        hole.root.visible = heap.root.visible = mound.root.visible = false;
        if (!g) continue;
        const wide = hole.show(g);
        if (hole.root.visible) light.holes.value[i]?.set(g.at[0], g.at[1], g.at[2], wide);
        heap.root.scale.setScalar(g.size * 1.5);
        heap.show(g.heap, g.high);
        mound.root.scale.set(g.size * 1.6, g.size * 0.75, g.size * 1.6);
        mound.show(g.at, g.closed);
      }
      for (const { d, own, load } of flying) {
        const { hole, heap, contacts, isAnimal, size } = digAt(acting, d);
        const shovel = !isAnimal && d.do === "dig" ? shovelAt(acting, d.who, t) : undefined;
        for (const [k, clods] of own.entries()) {
          const c = contacts[k]!;
          const { long } = strokeAt(contacts, c);
          if (d.do === "bury") {
            clods.show(t - c, add(heap, [0, 0.3, 0]), hole, size * 0.8);
            continue;
          }
          // Paws throw it at once, and a shovel at the end of its swing.
          const left = isAnimal ? c + 0.03 : c + long * 0.45;
          const from = isAnimal
            ? add(hole, [0, 0.05, 0])
            : (shovelAt(acting, d.who, left)?.at ?? hole);
          clods.show(t - left, from, heap, size * 1.3, isAnimal ? size * 1.3 : 0);
        }
        const { u } = strokeAt(contacts, t);
        const isFull = !!shovel && t > contacts[0]! && u > 0.1 && u < 0.47;
        load.root.visible = isFull;
        if (isFull) {
          const long = Math.hypot(...shovel.way);
          const s = shot.cast[d.who]!.size;
          const at = add(shovel.at, shovel.way.map((v) => (v / long) * 0.25 * s) as Way);
          load.root.scale.setScalar(0.42 * s);
          load.show(add(at, [0, 0.06, 0]), 1);
        }
      }
    },
  };
}
