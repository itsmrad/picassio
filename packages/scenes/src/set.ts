import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { PropNow } from "./act.ts";
import { MOOD } from "./moods.ts";
import { group, type Material, mesh, paint, partMesh } from "./parts.ts";
import { PROPS } from "./ready.ts";
import type { GROUNDS, Place, Prop, WEATHER } from "./schema.ts";
import { clamp, radians, seeded } from "./sums.ts";
import { toy } from "./toy.ts";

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
  walls: { mesh: THREE.Object3D; out: THREE.Vector3; at: THREE.Vector3 }[];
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

function words(text: string, width: number, colour: string) {
  if (typeof document === "undefined") return group();
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const pen = canvas.getContext("2d")!;
  const lines = text.length > 14 ? halves(text) : [text];
  let size = 220 / Math.sqrt(lines.length);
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
  const view = beyond && partMesh(beyond);
  const still = joined(group(...parts.filter((part) => part !== beyond).map(partMesh)));
  const inner = group(still, ...(view ? [view] : []));
  let leaf: THREE.Group | undefined;
  let grip: THREE.Group | undefined;
  if (ready?.door) {
    const { hinge, parts: moving, handle } = ready.door;
    const it = joined(group(...moving(colour).map(partMesh)));
    it.position.set(-hinge[0], -hinge[1], -hinge[2]);
    leaf = group(it);
    if (handle) {
      grip = joined(group(...handle.parts.map(partMesh)));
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
  { colour: string; material: Material; bumps: number }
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
};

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
  if (place.inside) room(place, set, paint(tone, ground.material));
  else {
    const floor = mesh("box", [80, 0.4, 80], [0, -0.2, 0], paint(tone, ground.material), 0.01);
    floor.castShadow = false;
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
        paint(tone, ground.material),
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
  const skirting = paint(mood === "day" ? "#efe7d6" : "#3c2a20", "wood");
  add(
    joined(
      group(
        mesh("box", [w + 0.6, h, 0.3], [0, h / 2, -3.05], side, 0.02),
        mesh("box", [w, 0.3, 0.12], [0, h - 0.3, -2.86], beam, 0.03),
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
    mesh("box", [w, 0.26, 0.26], [0, h - 0.13, -1.6 + i * 2.4], beam, 0.04),
  );
  add(
    joined(
      group(
        mesh("box", [w + 0.6, 0.3, long], [0, h + 0.15, z], side, 0.02),
        ...(wall === "wood" || wall === "stone" ? beams : []),
      ),
    ),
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

/** A sky that is light at its foot, with what belongs to the hour. */
export function buildSky(mood: keyof typeof MOOD) {
  const { sky, stars, moon, sun } = MOOD[mood];
  const shape = new THREE.SphereGeometry(70, 24, 16);
  const [top, low] = sky.map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color];
  const colours: number[] = [];
  const at = shape.getAttribute("position")!;
  for (let i = 0; i < at.count; i++) {
    const c = low.clone().lerp(top, clamp((at.getY(i) / 70) * 1.7) ** 0.7);
    colours.push(c.r, c.g, c.b);
  }
  shape.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  const root = group(
    new THREE.Mesh(
      shape,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
      }),
    ),
  );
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
      new THREE.Color(mood === "red" ? "#ff5a3a" : "#e8f0ff").multiplyScalar(1.5),
      () => on(Math.PI + 0.42, 0.5, 60, new THREE.Vector3(4, 4, 1)),
      1,
    );
  if (mood === "day" || mood === "grey" || mood === "golden") {
    const tone = new THREE.Color(
      mood === "day" ? "#ffffff" : mood === "grey" ? "#c2c9d0" : "#ffd9b8",
    );
    const clouds = Array.from(
      { length: 9 },
      (_, i) => [i * 0.7 + random() * 0.4, 0.2 + random() * 0.4] as const,
    );
    add(
      cube,
      tone,
      (i) => {
        const [yaw, up] = clouds[Math.floor(i / 3)]!;
        return on(
          yaw + ((i % 3) - 1) * 0.07,
          up + (i % 3 === 1 ? 0.02 : 0),
          62,
          new THREE.Vector3(6 - (i % 3), i % 3 === 1 ? 3 : 1.8, 2),
        );
      },
      27,
    );
  }
  void sun;
  return root;
}

interface Drops {
  root: THREE.InstancedMesh;
  show(t: number, eye: THREE.Vector3, look: THREE.Vector3): void;
}
/** Things that fall or float in the air. None comes so near to the lens that it covers a face. */
export function buildWeather(kind: (typeof WEATHER)[number]): Drops | null {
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
    show(t, eye, look) {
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
