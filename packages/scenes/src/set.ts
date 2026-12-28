import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { PropNow } from "./act.ts";
import { buildCrowd, inRanks } from "./crowd.ts";
import { MOOD } from "./moods.ts";
import { group, mesh, paint } from "./parts.ts";
import { PROPS } from "./ready.ts";
import type { GROUNDS, Part, Place, Prop, WEATHER } from "./schema.ts";
import { radians, seeded } from "./sums.ts";
import { toy } from "./toy.ts";
import { WORLDS } from "./worlds/all.ts";
import type { Passing, Piece, Surface, World } from "./worlds/blocks.ts";
import { pieceMesh } from "./worlds/build.ts";
import { farAway, paintedFar } from "./worlds/far.ts";
import { paintOf } from "./worlds/paints.ts";
import { paintedSky } from "./worlds/sky.ts";

export interface Lamp {
  /** Where it shines from, in the world. */
  spot: THREE.Object3D;
  colour: string;
  power: number;
  reach: number;
  flame: boolean;
  /** What an action has made of it: 0 is off. */
  on: number;
}
export interface PropBody {
  root: THREE.Group;
  prop: Prop;
  lamp?: Lamp;
  show(now: PropNow): void;
}
export interface StageSet {
  root: THREE.Group;
  props: Map<string, PropBody>;
  /** Everything that a person can walk into. */
  solids: { name: string; root: THREE.Object3D }[];
  lamps: Lamp[];
  /** `solid` is what stands along it, such as an oven. `isGone` is for a whole shot. */
  walls: {
    mesh: THREE.Object3D;
    out: THREE.Vector3;
    at: THREE.Vector3;
    solid?: Prop;
    isGone?: boolean;
  }[];
  loose: { root: THREE.Object3D; half: number }[];
  /** What hangs above people, by its id. */
  hanging: { root: THREE.Object3D; id?: string }[];
}

/** One mesh for each material, because many small ones are slow to draw. */
export function joined(root: THREE.Object3D): THREE.Group {
  root.updateMatrixWorld(true);
  const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const back = root.matrixWorld.clone().invert();
  root.traverse((it) => {
    if (!(it instanceof THREE.Mesh)) return;
    const own = it.geometry.index ? it.geometry.toNonIndexed() : it.geometry.clone();
    own.applyMatrix4(it.matrixWorld.clone().premultiply(back));
    own.clearGroups();
    const list = by.get(it.material) ?? [];
    list.push(own);
    by.set(it.material, list);
  });
  const made = group();
  for (const [material, list] of by) {
    const one = new THREE.Mesh(mergeGeometries(list), material);
    const shines = material instanceof THREE.MeshBasicMaterial;
    one.castShadow = !shines && !material.transparent;
    one.receiveShadow = !shines;
    made.add(one);
  }
  return made;
}

/** `high` is the most that one line may take, in blocks. */
function words(text: string, width: number, colour: string, high = width * 0.215) {
  if (typeof document === "undefined") return group();
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const pen = canvas.getContext("2d")!;
  const lines = text.length > 14 ? halves(text) : [text];
  let size = Math.min(440, (high / width) * 1024) / Math.sqrt(lines.length);
  const font = () => {
    pen.font = `900 ${size}px "Scene Sans", sans-serif`;
  };
  font();
  while (size > 40 && Math.max(...lines.map((l) => pen.measureText(l).width)) > 980) {
    size -= 6;
    font();
  }
  pen.fillStyle = colour;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  for (const [i, line] of lines.entries())
    pen.fillText(line, 512, 256 + (i - (lines.length - 1) / 2) * size * 1.12);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const ink = Object.assign(toy({ colour: "#ffffff", picture: map, shine: 0, edge: 0 }), {
    transparent: true,
    depthWrite: false,
  });
  const made = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 2), ink);
  return group(made);
}
function halves(text: string) {
  const all = text.split(" ");
  let best = [text];
  for (let i = 1; i < all.length; i++) {
    const two = [all.slice(0, i).join(" "), all.slice(i).join(" ")];
    if (Math.max(...two.map((l) => l.length)) < Math.max(...best.map((l) => l.length))) best = two;
  }
  return best;
}

export function buildProp(prop: Prop): PropBody {
  const ready = PROPS[prop.prop];
  const colour = prop.colour ?? ready?.colour ?? "#888888";
  const parts = prop.parts ?? ready?.parts(colour) ?? [];
  // What is seen through an open door can be another in each shot.
  const beyond = prop.prop === "door" ? parts.find((part) => part.material === "glow") : undefined;
  const view = beyond && pieceMesh(beyond as Piece);
  const still = joined(
    group(...parts.filter((part) => part !== beyond).map((part) => pieceMesh(part as Piece))),
  );
  const inner = group(still, ...(view ? [view] : []));
  let leaf: THREE.Group | undefined;
  let grip: THREE.Group | undefined;
  if (ready?.door) {
    const { hinge, parts: moving, handle } = ready.door;
    const it = joined(group(...moving(colour).map((part) => pieceMesh(part))));
    it.position.set(-hinge[0], -hinge[1], -hinge[2]);
    leaf = group(it);
    if (handle) {
      grip = joined(group(...handle.parts.map((part) => pieceMesh(part))));
      grip.position.set(...(handle.at.map((v, i) => v - hinge[i]!) as [number, number, number]));
      leaf.add(grip);
    }
    leaf.position.set(...hinge);
    inner.add(leaf);
  }
  if (prop.text && ready?.text) {
    const { at, width, colour: ink } = ready.text;
    const it = words(prop.text, width, ink);
    it.position.set(...at);
    if (prop.prop === "book") it.rotation.x = -Math.PI / 2;
    inner.add(it);
  }
  const root = group(inner);
  let lamp: Lamp | undefined;
  if (ready?.light) {
    const { at, colour: tone, power, reach, flame = false } = ready.light;
    const spot = new THREE.Object3D();
    spot.position.set(...at);
    inner.add(spot);
    lamp = { spot, colour: tone, power, reach, flame, on: 1 };
  }
  // Its own light must not be stopped by itself.
  if (lamp?.flame) still.traverse((m) => (m.castShadow = false));
  const shines: THREE.Mesh[] = [];
  inner.traverse((m) => {
    if (m instanceof THREE.Mesh && m.material instanceof THREE.MeshBasicMaterial) shines.push(m);
  });
  const lit = shines.map((m) => m.material as THREE.MeshBasicMaterial);
  const out = paint("#2a2622");
  return {
    ...{ root, prop, lamp },
    show({ at, yaw, size, open, tip, light, handle, behind }) {
      if (grip) grip.rotation.z = handle * 0.75;
      root.position.set(...at);
      root.rotation.y = yaw;
      root.scale.setScalar(Math.max(0.001, size));
      root.visible = size > 0.002;
      inner.rotation.x = -tip * Math.PI * 0.5;
      if (leaf) {
        const { degrees } = ready!.door!;
        // A chest opens upwards, a door to the side.
        if (degrees < 0 && prop.prop === "chest") leaf.rotation.x = radians(degrees) * open;
        else leaf.rotation.y = radians(-degrees) * open;
      }
      if (lamp) lamp.on = light;
      for (const [i, m] of shines.entries()) m.material = light > 0.3 || !lamp ? lit[i]! : out;
      if (view) view.material = paint(behind ?? beyond!.colour, "glow");
    },
  };
}

const GROUND: Record<
  (typeof GROUNDS)[number],
  { colour: string; material: Surface; bumps: number }
> = {
  grass: { colour: "#5f9a45", material: "grass", bumps: 26 },
  snow: { colour: "#cfe0ff", material: "snow", bumps: 40 },
  sand: { colour: "#e2c48c", material: "plaster", bumps: 18 },
  dirt: { colour: "#8a6a48", material: "plaster", bumps: 14 },
  road: { colour: "#3c4048", material: "plaster", bumps: 0 },
  stone: { colour: "#77797e", material: "stone", bumps: 0 },
  wood: { colour: "#7a4a2a", material: "wood", bumps: 0 },
  tiles: { colour: "#d8cdb8", material: "tiles", bumps: 0 },
  water: { colour: "#2f7fa8", material: "glass", bumps: 0 },
  paving: { colour: "#efdcb8", material: "paving", bumps: 0 },
  cobbles: { colour: "#a8a39a", material: "cobbles", bumps: 0 },
};

type Live = (
  t: number,
  eye: THREE.Vector3,
  look: THREE.Vector3,
  scene: THREE.Object3D | null,
) => void;
interface Around extends Pick<StageSet, "walls" | "loose" | "lamps"> {
  things: THREE.Object3D[];
  live: Live;
}
const forward = new THREE.Vector3(0, 0, 1);

/**
 * Gives back the memory of what is not drawn any more. three.js would hold it until the end of the
 * film. A place that is kept for later stays. What others use too is only loaded again.
 */
export function forget(root: THREE.Object3D) {
  if (root instanceof THREE.Mesh) {
    root.geometry.dispose();
    const { map, uniforms } = root.material;
    for (const picture of [map, uniforms?.picture?.value]) picture?.dispose();
  }
  if (root instanceof THREE.InstancedMesh) root.dispose();
  for (const it of root.children) if (!it.userData.isKept) forget(it);
}

const known = new Map<string, Around>();
/** A town takes a second to build, and most stories come back to it. Only one shot is drawn at a time. */
function surround(world: World, place: Place, name: string): Around {
  const key = JSON.stringify([name, place.from, place.crowd, place.words, place.mood]);
  let made = known.get(key);
  if (!made) {
    // Two places are what a story goes to and fro between. More would fill the memory.
    if (known.size > 2) {
      const [oldest, gone] = known.entries().next().value!;
      known.delete(oldest);
      for (const it of gone.things) forget(it);
    }
    made = around(world, place, name);
    for (const it of made.things) it.userData.isKept = true;
    known.set(key, made);
  }
  return made;
}

const plainOf = (pieces: Piece[]) => pieces.filter((p) => p.shape !== "words");
/** Further from the middle than this, a thing takes the cheap paint, but keeps its shadow. */
const FAR_OFF = 7;
/** Everything around the people: houses on all sides, what stands between them, cars, birds, and a crowd. */
function around(world: World, place: Place, name: string): Around {
  const [walls, loose, things]: [Around["walls"], Around["loose"], THREE.Object3D[]] = [[], [], []];
  const said = place.words ?? {};
  const all = world.around(!!place.mood && MOOD[place.mood].sun.power < 1);
  const made = (pieces: Piece[], isFar = false) => {
    const [plain, written] = [plainOf(pieces), pieces.filter((p) => p.shape === "words")];
    const signs = written.map((p) => {
      const sign = words((p.name && said[p.name]) ?? p.text ?? "", p.size[0], p.colour, p.size[1]);
      sign.position.set(...p.at);
      if (p.turn) sign.rotation.set(...(p.turn.map(radians) as [number, number, number]));
      return sign;
    });
    const things = isFar
      ? farAway(plain)
      : [joined(group(...plain.map((part) => pieceMesh(part))))];
    return group(...things, ...signs);
  };
  for (const { pieces, at, turn } of all.sides ?? []) {
    const side = made(pieces, true);
    side.position.set(...at);
    side.rotation.y = radians(turn);
    // Too far away for a shadow that anybody sees.
    side.traverse((m) => (m.castShadow = false));
    things.push(side);
    const out = forward
      .clone()
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), radians(turn))
      .negate();
    // The camera knows how to look past a thing that is built of parts.
    const parts = plainOf(pieces) as Part[];
    const solid: Prop = { prop: "built", parts, at, turn, size: 1 };
    walls.push({ mesh: side, out, at: new THREE.Vector3(...at), solid });
  }
  if (all.floor) {
    const floor = made(all.floor);
    floor.traverse((m) => (m.castShadow = false));
    floor.userData.isFloor = true;
    things.push(floor);
  }
  if (all.litter) things.push(made(all.litter, true));
  for (const { pieces, at, turn = 0, half } of all.loose ?? []) {
    const one = made(pieces);
    one.position.set(...at);
    one.rotation.y = radians(turn);
    if (Math.hypot(at[0], at[2]) > FAR_OFF) {
      paintedFar(one);
      one.traverse((m) => (m.castShadow = true));
    }
    things.push(one);
    loose.push({ root: one, half });
  }
  const crowd = buildCrowd(
    world.spots,
    place.crowd ?? world.crowd,
    name,
    (prop) => buildProp({ prop, at: [0, 0, 0], turn: 0, size: 1 }).root,
    loose,
  );
  const lamps = (all.lights ?? []).map(({ at, flame = false, ...it }): Lamp => {
    const spot = new THREE.Object3D();
    spot.position.set(...at);
    things.push(spot);
    return { ...it, spot, flame, on: 1 };
  });
  const cars = (all.passing ?? []).map((way) => passes(way));
  const birds = all.birds ? flock(all.birds, name) : undefined;
  things.push(crowd.root, ...cars.map((c) => c.root), ...(birds ? [birds.root] : []));
  return {
    ...{ walls, loose, things, lamps },
    live(t, eye, look, scene) {
      crowd.show(t, eye, look, scene);
      for (const it of cars) it.show(t);
      birds?.show(t);
    },
  };
}

/**
 * What is drawn first hides what comes later, and hidden things cost no time. People come first,
 * then what is near, the houses, the ground, and the sky at last.
 */
function nearestFirst({ root, loose }: StageSet) {
  const near = loose.map((it) => it.root);
  for (const it of root.children) if (it.userData.isCrowd) near.push(...it.children);
  inOrder(root, LAST);
  for (const it of root.children) if (it.userData.isFloor) inOrder(it, LAST + 1);
  return (eye: THREE.Vector3) => {
    const far = near.map((it) => [it.position.distanceTo(eye), it] as const);
    far.sort((a, b) => a[0] - b[0]);
    for (const [i, [, it]] of far.entries()) inOrder(it, 1 + i);
  };
}
/** Rooms have no sun, so what comes in through the windows is a lamp before the people. */
function daylight({ room = [8.4, 5, 10], mood }: Place, root: THREE.Object3D): Lamp {
  const spot = new THREE.Object3D();
  spot.position.set(room[0] * 0.4, room[1] * 0.8, 6);
  root.add(spot);
  const colour = mood === "day" ? "#fff2dc" : MOOD[mood!].key.colour;
  return { spot, colour, power: 4.5, reach: 15, flame: false, on: 1 };
}

const LAST = 200;
const inOrder = (it: THREE.Object3D, n: number) => it.traverse((m) => (m.renderOrder = n));

/** Drives from one side to the other, and comes again after a while. */
function passes({ prop, colour, from, to, speed, every, after }: Passing) {
  const { root } = buildProp({ prop, colour, at: [0, 0, 0], turn: 0, size: 1 });
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const takes = a.distanceTo(b) / speed;
  root.rotation.y = Math.atan2(a.z - b.z, b.x - a.x);
  return {
    root,
    show(t: number) {
      // As if it had been driving before the film began.
      const now = (t + after) % Math.max(every, takes);
      root.visible = now < takes;
      root.position.lerpVectors(a, b, now / takes);
      root.position.y += Math.sin(t * 17) * 0.012;
    },
  };
}

/** Birds that circle high over the houses. */
function flock(count: number, name: string) {
  const random = seeded(`${name}birds`);
  const wing = new THREE.BufferGeometry();
  wing.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([0, 0, 0.1, 0, 0, -0.1, 0.46, 0, -0.08], 3),
  );
  const many = new THREE.InstancedMesh(
    wing,
    new THREE.MeshBasicMaterial({ color: "#5a6a88", side: THREE.DoubleSide, fog: false }),
    count * 2,
  );
  many.frustumCulled = false;
  const each = Array.from({ length: count }, () => ({
    ...{ far: 16 + random() * 12, up: 15 + random() * 8, from: random() * 6.3 },
    ...{ pace: 0.16 + random() * 0.08, beat: 7 + random() * 3 },
  }));
  const [m, one] = [new THREE.Matrix4(), new THREE.Object3D()];
  one.rotation.order = "YXZ";
  return {
    root: many,
    show(t: number) {
      for (const [i, b] of each.entries()) {
        const a = b.from + t * b.pace;
        one.position.set(
          Math.sin(a) * b.far,
          b.up + Math.sin(t + i) * 0.5,
          Math.cos(a) * b.far - 6,
        );
        for (const s of [0, 1]) {
          one.rotation.set(0, a + Math.PI / 2, 0);
          one.scale.set(s ? 1 : -1, 1, 1);
          one.rotation.z = (s ? 1 : -1) * Math.sin(t * b.beat + i) * 0.6;
          one.updateMatrix();
          many.setMatrixAt(i * 2 + s, m.copy(one.matrix));
        }
      }
      many.instanceMatrix.needsUpdate = true;
    },
  };
}

export function buildSet(place: Place, name: string): StageSet {
  const root = new THREE.Group();
  const set: StageSet = {
    root,
    props: new Map(),
    solids: [],
    lamps: [],
    walls: [],
    loose: [],
    hanging: [],
  };
  const still = new THREE.Group();
  const ground = GROUND[place.ground ?? (place.inside ? "wood" : "grass")];
  const tone = place.groundColour ?? ground.colour;
  const random = seeded(name);
  if (place.inside) room(place, set, paintOf(tone, ground.material));
  else {
    const floor = pieceMesh({
      ...{ shape: "box", size: [80, 0.4, 80], at: [0, -0.2, 0] },
      ...{ colour: tone, material: ground.material },
    });
    floor.castShadow = false;
    floor.userData.isFloor = true;
    root.add(floor);
    for (let i = 0; i < ground.bumps; i++) {
      const w = 1 + random() * 2.6;
      const [x, z] = [(random() - 0.5) * 34, (random() - 0.5) * 30 - 3];
      const high = 0.16 + random() * 0.3;
      // Where people act the ground is flat.
      if (Math.hypot(x, z - 1) < 6) continue;
      const bump = mesh(
        "box",
        [w, high * 2, w * 0.8],
        [x, 0, z],
        paintOf(tone, ground.material),
        0.1,
      );
      bump.castShadow = false;
      still.add(bump);
    }
    if (place.ground === "road") {
      for (let x = -30; x <= 30; x += 3)
        still.add(mesh("box", [1.4, 0.02, 0.16], [x, 0.012, 2.6], paint("#d8d2b8")));
      still.add(mesh("box", [80, 0.24, 2.6], [0, 0.1, -3.4], paint("#777c86", "stone"), 0.05));
    }
  }
  for (const prop of place.props) {
    const body = buildProp(prop);
    body.show({
      at: prop.at,
      yaw: radians(prop.turn),
      size: prop.size,
      open: 0,
      tip: 0,
      light: 1,
      handle: 0,
    });
    if (body.lamp) set.lamps.push(body.lamp);
    if (body.lamp && prop.at[1] > 1.5) set.hanging.push({ root: body.root, id: prop.id });
    if (!PROPS[prop.prop]?.soft) set.solids.push({ name: prop.id ?? prop.prop, root: body.root });
    if (prop.id || body.lamp) root.add(body.root);
    else still.add(body.root);
    if (prop.id) set.props.set(prop.id, body);
  }
  root.add(joined(still));
  const world = place.from ? WORLDS[place.from] : undefined;
  const others = world && surround(world, place, name);
  if (others) {
    root.add(...others.things);
    set.walls.push(...others.walls);
    set.loose.push(...others.loose);
    set.lamps.push(...others.lamps);
  }
  for (const { prop, count, nearest, farthest, size, colour } of place.scatter) {
    const model = buildProp({ prop, colour, at: [0, 0, 0], turn: 0, size: 1 }).root;
    for (let i = 0; i < count; i++) {
      const around = random() * Math.PI * 2;
      const far = nearest + (farthest - nearest) * Math.sqrt(random());
      const [x, z] = [Math.sin(around) * far, Math.cos(around) * far];
      const scale = size * (0.75 + random() * 0.55);
      const turn = Math.floor(random() * 4) * (Math.PI / 2) + (random() - 0.5) * 0.5;
      // Nothing grows through a house.
      const inWay = place.props.some(
        (p) =>
          Math.hypot(p.at[0] - x, p.at[2] - z) <
          1.4 + p.size * (/hut|house|tower/.test(p.prop) ? 3.4 : 0.8),
      );
      if (inWay) continue;
      const one = model.clone();
      one.position.set(x, 0, z);
      one.rotation.y = turn;
      one.scale.setScalar(scale);
      root.add(one);
      set.loose.push({ root: one, half: 1.2 * scale });
    }
  }
  if (place.inside && place.mood && MOOD[place.mood].sun.power > 1)
    set.lamps.push(daylight(place, root));
  const rows = place.ranks.map((of, i) => {
    const spots = inRanks(of);
    return buildCrowd(spots, spots.length, `${name}/rows${i}`, () => group(), set.loose);
  });
  for (const it of rows) root.add(it.root);
  const order = nearestFirst(set);
  root.userData.live = ((t, eye, look, scene) => {
    order(eye);
    others?.live(t, eye, look, scene);
    for (const it of rows) it.show(t, eye, look, scene);
  }) satisfies Live;
  return set;
}

function room(
  { room = [8.4, 5, 10], wall = "plaster", wallColour = "#8a5733", mood }: Place,
  set: StageSet,
  floor: THREE.Material,
) {
  const [w, h, d] = room;
  const side = paint(wallColour, wall);
  const beam = paint("#4d2c18", "wood");
  // On the side of the viewer it goes on, because the camera often stands further back than the room.
  const long = d + 24;
  const z = -3 + long / 2;
  const base = mesh("box", [w + 24, 0.3, long + 1], [0, -0.15, z], floor, 0.02);
  base.castShadow = false;
  base.userData.isFloor = true;
  set.root.add(base);
  const add = (
    made: THREE.Object3D,
    out: [number, number, number],
    at: [number, number, number],
  ) => {
    // The light of the lamps stays inside, but the key light comes from wherever it is needed.
    made.traverse((m) => (m.castShadow = false));
    set.root.add(made);
    set.walls.push({ mesh: made, out: new THREE.Vector3(...out), at: new THREE.Vector3(...at) });
  };
  const posts =
    wall === "wood"
      ? [-1, 1].map((s) => mesh("box", [0.32, h, 0.32], [s * w * 0.31, h / 2, -2.85], beam))
      : [];
  const isPale = wall === "plaster" || wall === "tiles";
  const above = isPale ? paint(pale(wallColour), "plaster") : side;
  const isDay = mood === "day" || mood === "warm";
  const skirting = paint(isDay ? "#efe7d6" : "#3c2a20", "wood");
  // Boards on so long a beam would be drawn as grey lines.
  const rafter = isDay && isPale ? paint(pale(wallColour), "plastic") : beam;
  add(
    joined(
      group(
        mesh("box", [w + 0.6, h, 0.3], [0, h / 2, -3.05], side, 0.02),
        mesh("box", [w, 0.3, 0.12], [0, h - 0.3, -2.86], rafter, 0.03),
        mesh("box", [w, 0.26, 0.1], [0, 0.13, -2.87], skirting, 0.03),
        ...posts,
      ),
    ),
    [0, 0, -1],
    [0, 0, -3.05],
  );
  for (const s of [-1, 1])
    add(
      joined(
        group(
          mesh("box", [0.3, h, long], [(s * (w + 0.3)) / 2, h / 2, z], side, 0.02),
          mesh("box", [0.1, 0.26, long], [s * (w / 2 - 0.03), 0.13, z], skirting, 0.03),
        ),
      ),
      [s, 0, 0],
      [(s * w) / 2, 0, 0],
    );
  const beams = Array.from({ length: Math.floor(long / 2.4) }, (_, i) =>
    mesh("box", [w, 0.26, 0.26], [0, h - 0.13, -1.6 + i * 2.4], rafter, 0.04),
  );
  add(
    joined(group(mesh("box", [w + 0.6, 0.3, long], [0, h + 0.15, z], above, 0.02), ...beams)),
    [0, 1, 0],
    [0, h, 0],
  );
  // The side behind the camera, seen when somebody looks the other way.
  add(
    mesh("box", [w + 0.6, h, 0.3], [0, h / 2, -3 + d + 0.15], side, 0.02),
    [0, 0, 1],
    [0, 0, -3 + d],
  );
}

const pale = (colour: string) =>
  `#${new THREE.Color(colour).lerp(new THREE.Color("#fff3dc"), 0.6).getHexString()}`;

/** A sky that is light at its foot, with what belongs to the hour. */
export function buildSky(mood: keyof typeof MOOD) {
  const { stars, moon } = MOOD[mood];
  // Its middle is a little lower than the ground, so that the foot of the sky is never a line.
  const shape = new THREE.SphereGeometry(70, 32, 20).rotateY(-Math.PI / 2);
  const root = group(
    new THREE.Mesh(
      shape,
      new THREE.MeshBasicMaterial({
        map: paintedSky(mood),
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
      }),
    ),
  );
  root.userData.isAir = true;
  inOrder(root, LAST + 2);
  const random = seeded(mood);
  const add = (
    shapeOf: THREE.BufferGeometry,
    colour: THREE.Color,
    place: (i: number) => THREE.Matrix4,
    count: number,
  ) => {
    const many = new THREE.InstancedMesh(
      shapeOf,
      new THREE.MeshBasicMaterial({ color: colour, fog: false }),
      count,
    );
    for (let i = 0; i < count; i++) many.setMatrixAt(i, place(i));
    root.add(many);
  };
  const on = (yaw: number, up: number, far: number, size: THREE.Vector3) => {
    const p = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(up),
      Math.sin(up),
      Math.cos(yaw) * Math.cos(up),
    ).multiplyScalar(far);
    return new THREE.Matrix4().compose(
      p,
      new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().lookAt(new THREE.Vector3(), p, new THREE.Vector3(0, 1, 0)),
      ),
      size,
    );
  };
  const cube = new THREE.BoxGeometry(1, 1, 1);
  if (stars)
    add(
      cube,
      new THREE.Color("#dfe8ff").multiplyScalar(1.3),
      () =>
        on(
          random() * 6.3,
          0.15 + random() * 1.2,
          66,
          new THREE.Vector3().setScalar(0.12 + random() * 0.24),
        ),
      160,
    );
  if (moon)
    add(
      new THREE.CylinderGeometry(1, 1, 0.2, 28).rotateX(Math.PI / 2),
      mood === "blood-sky"
        ? new THREE.Color("#d3121c")
        : new THREE.Color(mood === "red" ? "#ff5a3a" : "#e8f0ff").multiplyScalar(1.5),
      () =>
        mood === "blood-sky"
          ? on(Math.PI, 0.3, 60, new THREE.Vector3(17, 17, 1))
          : on(Math.PI + 0.42, 0.5, 60, new THREE.Vector3(4, 4, 1)),
      1,
    );
  return root;
}

interface Drops {
  root: THREE.Object3D;
  show(t: number, eye: THREE.Vector3, look: THREE.Vector3): void;
}
/**
 * What moves by itself: things that fall or float in the air, and those who belong to the place.
 * shortcut: the stage knows only the first, so the others are found through the scene that both are
 * in. When stage.ts keeps what `buildSet` answers in `live`, it can show them itself.
 */
export function buildWeather(kind: (typeof WEATHER)[number]): Drops {
  const air = buildAir(kind);
  const root = group(...(air ? [air.root] : []));
  root.userData.isAir = true;
  return {
    root,
    show(t, eye, look) {
      air?.show(t, eye, look);
      for (const other of root.parent?.children ?? [])
        (other.userData.live as Live | undefined)?.(t, eye, look, root.parent);
    },
  };
}
/** None comes so near to the lens that it covers a face. */
function buildAir(kind: (typeof WEATHER)[number]) {
  const looks = {
    snow: { count: 360, size: [0.05, 0.05, 0.05], colour: "#e6efff", fall: 1.1, drift: 0.35 },
    rain: { count: 520, size: [0.012, 0.42, 0.012], colour: "#a9c4e6", fall: 13, drift: 0 },
    leaves: { count: 70, size: [0.16, 0.02, 0.12], colour: "#d9822b", fall: 0.9, drift: 0.9 },
    embers: { count: 110, size: [0.035, 0.035, 0.035], colour: "#ff8a2a", fall: -0.7, drift: 0.5 },
    dust: { count: 120, size: [0.018, 0.018, 0.018], colour: "#ffe6bd", fall: 0.06, drift: 0.5 },
  } as const;
  if (kind === "none" || kind === "fog") return null;
  const { count, size, colour, fall, drift } = looks[kind];
  const tone = new THREE.Color(colour).multiplyScalar(
    kind === "embers" ? 3 : kind === "rain" ? 0.7 : 1,
  );
  const root = new THREE.InstancedMesh(
    new THREE.BoxGeometry(...size),
    new THREE.MeshBasicMaterial({
      color: tone,
      transparent: kind === "rain",
      opacity: kind === "rain" ? 0.4 : 1,
    }),
    count,
  );
  root.frustumCulled = false;
  const random = seeded(kind);
  const each = Array.from({ length: count }, () => ({
    x: random(),
    y: random(),
    z: random(),
    v: 0.7 + random() * 0.6,
    p: random() * 6.3,
  }));
  const [w, h] = [16, 9];
  const [m, q, one, none, at] = [
    new THREE.Matrix4(),
    new THREE.Quaternion(),
    new THREE.Vector3(1, 1, 1),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(),
  ];
  const turn = new THREE.Euler();
  const around = (v: number, middle: number) => middle - w / 2 + ((((v * w - middle) % w) + w) % w);
  return {
    root,
    show(t: number, eye: THREE.Vector3, look: THREE.Vector3) {
      const clear = Math.min(4.5, eye.distanceTo(look) * 0.62);
      for (const [i, d] of each.entries()) {
        const y = ((((d.y * h - t * fall * d.v) % h) + h) % h) - 0.1;
        at.set(
          around(d.x, look.x) + Math.sin(t * 1.1 + d.p) * drift,
          y,
          around(d.z, look.z) + Math.cos(t * 0.9 + d.p) * drift,
        );
        if (kind !== "rain") q.setFromEuler(turn.set(t * d.v + d.p, t * 1.3 * d.v, 0));
        root.setMatrixAt(i, m.compose(at, q, at.distanceTo(eye) < clear ? none : one));
      }
      root.instanceMatrix.needsUpdate = true;
    },
  };
}
