import * as THREE from "three";
import { buildFigure } from "./figure.ts";
import { group } from "./parts.ts";
import type { Pose, Way } from "./pose.ts";
import type { Person, Place } from "./schema.ts";
import { ease, mix, radians, seeded, towards, wander } from "./sums.ts";
import { toy } from "./toy.ts";
import type { Spot } from "./worlds/blocks.ts";
import { paintedFar } from "./worlds/far.ts";

type Ranks = Place["ranks"][number];

/** The people who belong to a place. They do what one does there, and never get in the way of the story. */

const SKINS = ["#ffd9b8", "#f3bd93", "#e0a070", "#b8774a", "#8d5a3b", "#6b4229"];
const HAIRS = [
  "#2a1a14",
  "#4a2a18",
  "#7a4524",
  "#b5682c",
  "#d9a441",
  "#8a2f1c",
  "#5b5f68",
  "#efe6d6",
];
/** Top, trim, and trousers that go together. */
const DRESS = [
  ["#d8402c", "#ffe2b0", "#33456f"],
  ["#1f7f6f", "#f6e6bd", "#5a3b26"],
  ["#f0b02c", "#7a3b1c", "#2f4a7a"],
  ["#7a4fb0", "#f3d9ff", "#3a3350"],
  ["#2f7fd0", "#fff3dc", "#6b4a34"],
  ["#4f9a3f", "#fff0b8", "#3d3f4a"],
  ["#e0688a", "#fff0f0", "#43527f"],
  ["#c9602a", "#ffe9c9", "#2f5a55"],
  ["#f3ead6", "#c0392c", "#3d4f7a"],
  ["#2f4a86", "#ffd27a", "#4a3626"],
] as const;
const CUTS = ["short", "fringe", "long", "bun", "curls", "braids", "short", "sides"] as const;
const OUTFITS = ["coat", "shirt", "shirt", "coat", "dress", "suit", "shawl", "robe"] as const;

/** Dressed by the name of the place and the number of the spot, so the same in every shot. */
export function dressed(spot: Spot, name: string): Person {
  const random = seeded(name);
  const of = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const [top, trim, legs] = of(DRESS);
  const hair = of(CUTS);
  const isMan = hair === "short" || hair === "sides";
  return {
    ...{ kind: "person", head: "human", look: "classic", eyes: "#6b3d1c" },
    size: spot.child ? 0.7 + random() * 0.08 : 0.94 + random() * 0.12,
    ...{
      skin: of(SKINS),
      hair,
      hairColour: of(HAIRS),
      outfit: of(OUTFITS.slice(0, isMan ? 4 : 7)),
    },
    ...{ top, trim, legs, hatColour: of(DRESS)[0] },
    shoes: of(["#2a211d", "#5a3a22", "#3a3f4a"]),
    beard: isMan && !spot.child ? of(["none", "none", "full", "moustache"]) : "none",
    hat: random() > 0.8 ? of(["cap", "beanie", "straw"]) : "none",
    extras: spot.child && random() > 0.4 ? ["backpack"] : [],
    ...spot.wears,
  };
}

/** Where each of a group in rows stands. The first row is the one in front. */
export function inRanks({ count, at: [x, z], across, gap, facing, doing, like }: Ranks): Spot[] {
  const [s, c] = [Math.sin(radians(facing)), Math.cos(radians(facing))];
  return Array.from({ length: count }, (_, i) => {
    const [row, k] = [Math.floor(i / across), i % across];
    const inRow = Math.min(across, count - row * across);
    // Every second row stands in the gaps of the one before it.
    const side = (k - (inRow - 1) / 2 + (row % 2 ? 0.5 : 0)) * gap;
    const back = row * gap * 1.1;
    return {
      ...{ at: [x + side * c - back * s, z - side * s - back * c], facing, doing },
      wears: { ...like },
    };
  });
}

const SPEED = 1.35;
/** What somebody does at a moment. It repeats for ever, and each does it at a time of their own. */
export function doingAt(spot: Spot, name: string, t: number): Pose {
  const random = seeded(`${name}time`);
  const at = t + random() * 20;
  const slow = wander(t * 0.7, name);
  const pose: Pose = {
    ...{ at: [spot.at[0], spot.up ?? 0, spot.at[1]], yaw: radians(spot.facing) },
    ...{ lean: 0, tilt: slow * 0.025, size: 1, squash: 1 + Math.sin(at * 2.1) * 0.012 },
    ...{ armL: [-0.07, -1, 0.05 + slow * 0.08], armR: [0.07, -1, 0.05 - slow * 0.08] },
    ...{ legL: 0, legR: 0, head: [slow * 0.3, 0, 0], eyes: [0, 0] },
    // One face for each, because every change of it is drawn anew.
    face: {
      ...{ open: 0.84, worry: 0.05, lift: 0.1, pupil: 1, doubt: 0 },
      smile: random() > 0.35 ? 0.8 : 0.2,
      talk: spot.doing === "talk" ? 0.3 : 0,
    },
    ...{ glow: 0, glowColour: "#ffffff", hidden: false, t: at, pace: 0 },
  };
  /** 1 for a while, now and again. */
  const now = (every: number, long: number) => {
    const k = (at % every) / long;
    return k < 1 ? ease(Math.min(k, 1 - k) * 5) : 0;
  };
  const arms = (k: number, left: Way, right: Way) => {
    pose.armL = pose.armL.map((v, i) => mix(v, left[i]!, k)) as Way;
    pose.armR = pose.armR.map((v, i) => mix(v, right[i]!, k)) as Way;
  };
  const sits = () => {
    pose.legL = pose.legR = 1.42;
    arms(1, [0.12, -0.7, 0.7], [-0.12, -0.7, 0.7]);
  };
  switch (spot.doing) {
    case "walk": {
      const to = spot.to ?? spot.at;
      const [dx, dz] = [to[0] - spot.at[0], to[1] - spot.at[1]];
      const long = Math.max(0.1, Math.hypot(dx, dz));
      const takes = long / SPEED;
      const round = (t + random() * takes * 2) % (takes * 2);
      const isBack = round > takes;
      const k = isBack ? 2 - round / takes : round / takes;
      pose.at = [spot.at[0] + dx * k, spot.up ?? 0, spot.at[1] + dz * k];
      const there = Math.atan2(dx, dz);
      // They turn round where the way ends, not at once.
      const since = (isBack ? round - takes : round) / 0.5;
      pose.yaw = towards(
        there + (isBack ? 0 : Math.PI),
        there + (isBack ? Math.PI : 0),
        ease(since),
      );
      const step = k * long * 2.6;
      const swing = Math.sin(step) * 0.62;
      [pose.legL, pose.legR, pose.pace] = [swing, -swing, 0.6];
      arms(
        1,
        [-0.08, -1, -swing * 0.8],
        spot.holds ? [0.16, -0.62, 0.72] : [0.08, -1, swing * 0.8],
      );
      pose.at[1] += Math.abs(Math.cos(step)) * 0.05;
      pose.lean = 0.05;
      break;
    }
    case "talk": {
      const [k, side] = [now(3.1, 2), Math.sin(at * 0.7) > 0];
      const hand: Way = [0.25, -0.35 + Math.sin(at * 5) * 0.12, 0.9];
      arms(k, side ? hand : pose.armL, side ? pose.armR : [-hand[0], hand[1], hand[2]]);
      pose.head[1] = Math.sin(at * 2.6) * 0.06;
      break;
    }
    case "listen":
      pose.head[1] = 0.05 + Math.max(0, Math.sin(at * 1.7)) * now(4, 1.6) * 0.18;
      break;
    case "queue":
      pose.head[0] = now(6, 2.2) * 0.8 * Math.sign(slow || 1);
      pose.tilt = Math.sin(at * 0.8) * 0.04;
      break;
    case "watch":
      pose.head = [slow * 0.5, -0.12, 0];
      arms(0.5, [0.4, -0.6, 0.7], [-0.4, -0.6, 0.7]);
      break;
    case "sit":
      sits();
      pose.head[0] = slow * 0.7;
      break;
    case "read":
    case "eat":
    case "write":
    case "type": {
      sits();
      const quick = spot.doing === "type" ? 13 : spot.doing === "write" ? 7 : 0;
      const lifts = spot.doing === "eat" ? now(3.4, 1.5) : 0;
      arms(1, [0.14, -0.5, 0.86], [-0.1 + Math.sin(at * quick) * 0.05, -0.48 + lifts * 0.55, 0.88]);
      if (quick > 10) pose.armL[1] += Math.sin(at * 11) * 0.05;
      pose.head = [slow * 0.12, 0.26 - lifts * 0.2, 0];
      break;
    }
    case "serve": {
      const k = now(4.2, 2.4);
      arms(1, [0.1, -0.55, 0.85], [0.1 + k * 0.4, -0.5 + k * 0.3, 0.9]);
      pose.head = [k * 0.4, 0.12, 0];
      pose.lean = 0.06 + k * 0.06;
      break;
    }
    case "sweep": {
      const k = Math.sin(at * 2.6);
      arms(1, [0.5, -0.45, 0.75 + k * 0.12], [-0.12 + k * 0.3, -0.72, 0.66]);
      pose.yaw += k * 0.16;
      pose.lean = 0.12;
      pose.head[1] = 0.26;
      break;
    }
    case "carry":
      arms(1, [0.22, -0.42, 0.9], [-0.22, -0.42, 0.9]);
      break;
    case "play":
      pose.at[1] += Math.abs(Math.sin(at * 4.4)) * 0.24 * now(4, 2.6);
      arms(now(4, 2.6), [-0.6, 0.4, 0.4], [0.6, 0.4, 0.4]);
      break;
    case "march": {
      // All in step, on the spot: the camera goes along with them.
      const swing = Math.sin(t * 5.6) * 0.6;
      [pose.legL, pose.legR, pose.pace] = [swing, -swing, 0.5];
      arms(1, [-0.08, -1, -swing * 0.8], [0.08, -1, swing * 0.8]);
      pose.at[1] += Math.abs(Math.cos(t * 5.6)) * 0.05;
      break;
    }
    default:
      pose.head[0] = slow * 0.6;
  }
  return pose;
}

/** Nearer to somebody of the story than this, an extra leaves the picture. */
const ROOM = 1.35;
/** Whether somebody at a point stands between the lens and what it looks at, or right before the lens. */
function isInTheWay(x: number, z: number, eye: THREE.Vector3, look: THREE.Vector3) {
  const [dx, dz] = [look.x - eye.x, look.z - eye.z];
  const long = Math.hypot(dx, dz) || 1;
  const along = ((x - eye.x) * dx + (z - eye.z) * dz) / long;
  if (along < -0.8 || along > long + 0.4) return false;
  const beside = Math.abs((x - eye.x) * dz - (z - eye.z) * dx) / long;
  // They may stand at the edge of the picture, but not before the faces, and not right at the lens.
  const before = 0.7 + Math.min(1.7, long * 0.3) * Math.max(0, along / long);
  return (
    beside < before || (along < Math.max(3, long * 0.6) && beside < 0.8 + 0.42 * Math.max(0, along))
  );
}

/** Of a grown person, in blocks. */
const HIGH = 3;
const [line, near] = [new THREE.Line3(), new THREE.Vector3()];
/** Whether the stage takes a thing out of the picture, as it does with all that stands before the lens. */
function stepsAside(
  { root: { position }, half }: { root: THREE.Object3D; half: number },
  eye: THREE.Vector3,
  look: THREE.Vector3,
) {
  line.set(eye, look).closestPointToPoint(near.copy(position).setY(look.y), true, near);
  return Math.hypot(near.x - position.x, near.z - position.z) <= half + 0.7;
}

let blot: THREE.Material | undefined;
/** The dark under somebody, which the light of the stage makes only for people of the story. */
function under() {
  if (!blot && typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const pen = canvas.getContext("2d")!;
    const soft = pen.createRadialGradient(32, 32, 4, 32, 32, 32);
    soft.addColorStop(0, "rgba(255,255,255,.62)");
    soft.addColorStop(1, "rgba(255,255,255,0)");
    pen.fillStyle = soft;
    pen.fillRect(0, 0, 64, 64);
    const picture = new THREE.CanvasTexture(canvas);
    blot = Object.assign(toy({ colour: "#0a0d1c", picture, shine: 0, edge: 0 }), {
      ...{ transparent: true, depthWrite: false },
    });
  }
  const made = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 2.1).rotateX(-Math.PI / 2), blot);
  made.position.y = 0.035;
  return made;
}

export function buildCrowd(
  spots: Spot[],
  count: number,
  name: string,
  propOf: (name: string) => THREE.Object3D,
  loose: { root: THREE.Object3D; half: number }[],
) {
  const root = group();
  root.userData.isCrowd = true;
  const all = spots.slice(0, count).map((spot, i) => {
    const own = `${name}/${i}`;
    const body = buildFigure(dressed(spot, own));
    if (spot.holds) {
      const held = propOf(spot.holds);
      held.position.set(0, -0.06, 0.1);
      body.hand.add(held);
    }
    paintedFar(body.root);
    const shade = under();
    root.add(body.root, shade);
    const seat = loose.find(
      ({ root: it }) => Math.hypot(it.position.x - spot.at[0], it.position.z - spot.at[1]) < 0.7,
    );
    return { spot, own, body, shade, seat };
  });
  return {
    root,
    /** `scene` has the people of the story in it, who have the right of way. */
    show(t: number, eye: THREE.Vector3, look: THREE.Vector3, scene: THREE.Object3D | null) {
      const others = (scene?.children ?? []).filter(
        ({ userData }) => !userData.live && !userData.isAir,
      );
      for (const { spot, own, body, shade, seat } of all) {
        const pose = doingAt(spot, own, t);
        const [x, , z] = pose.at;
        pose.hidden =
          isInTheWay(x, z, eye, look) ||
          (seat && stepsAside(seat, eye, look)) ||
          scene?.userData.isHeadless?.(x, z, HIGH * (spot.child ? 0.75 : 1)) ||
          others.some((o) => o.visible && Math.hypot(o.position.x - x, o.position.z - z) < ROOM);
        body.show(pose);
        shade.visible = !pose.hidden;
        shade.position.set(x, 0.035, z);
      }
    },
  };
}
