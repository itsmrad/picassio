import * as THREE from "three";
import { Acting } from "./act.ts";
import { posed, viewAt } from "./camera.ts";
import { buildDeeds } from "./deeds/show.ts";
import { buildEffects } from "./effects/draw.ts";
import { type Body, buildFigure } from "./figure.ts";
import { isInProp, project, propBetween } from "./fit.ts";
import { buildLens } from "./lens.ts";
import type { FaceBox } from "./light.ts";
import { MOOD } from "./moods.ts";
import type { PlannedShot } from "./plan.ts";
import type { Way } from "./pose.ts";
import { buildCourse } from "./run/set.ts";
import type { Camera, Film } from "./schema.ts";
import { buildSet, buildSky, buildWeather, forget, type Lamp, type StageSet } from "./set.ts";
import { wander } from "./sums.ts";
import { FEET, LAMPS, light, SHADOWS } from "./toy.ts";
import { buildBoard } from "./two/board.ts";

/** Draws shots in a browser without a window. Each picture depends only on its shot and its time. */

/** What the powers of the moods are measured against. */
const FULL = { key: 40, rim: 46, lamp: 1.7, sun: 2.4 };
/** Only near a face is the rest soft. A picture of a place is sharp to its end. */
const SOFT: Partial<Record<Camera["size"], number>> = { eyes: 0.55, close: 0.45, medium: 0.25 };
/** In a room by day one large window gives the light, and it comes from one side. */
const WINDOW = 2.2;
const SHADE = 1024;
const WHITE = new THREE.Color("#ffffff");
const vector = ([x, y, z]: Way) => new THREE.Vector3(x, y, z);

export function openStage(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  shape: Film["shape"],
) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    preserveDrawingBuffer: true,
    alpha: false,
    stencil: false,
    depth: false,
  });
  renderer.setSize(width, height, false);
  const shade = new THREE.WebGLRenderTarget(SHADE, SHADE, { depthBuffer: true });
  shade.depthTexture = new THREE.DepthTexture(SHADE, SHADE, THREE.UnsignedIntType);
  shade.depthTexture.compareFunction = THREE.LessEqualCompare;
  shade.depthTexture.minFilter = shade.depthTexture.magFilter = THREE.LinearFilter;
  const onlyDepth = new THREE.MeshBasicMaterial({ colorWrite: false });
  const fromKey = new THREE.PerspectiveCamera(74, 1, 0.6, 30);
  const fromSun = new THREE.OrthographicCamera(-8, 8, 8, -8, 1, 45);
  for (const it of [fromKey, fromSun]) it.layers.set(SHADOWS);
  const lens = buildLens(renderer, width, height);
  const camera = new THREE.PerspectiveCamera(40, width / height, 0.12, 150);
  /** Looks at what is drawn on the finished picture. */
  const flat = new THREE.OrthographicCamera(0, width / height, 1, 0, -1, 1);

  function build(shot: PlannedShot) {
    const mood = MOOD[shot.mood];
    const scene = new THREE.Scene();
    const set: StageSet = shot.course ? buildCourse(shot) : buildSet(shot.place, shot.placeId);
    scene.add(set.root);
    const fog = shot.weather === "fog" ? 0.55 : 1;
    const away = new THREE.Color(mood.sky[1]);
    if (shot.place.inside) away.multiplyScalar(0.4);
    scene.background = away.clone();
    scene.fog = new THREE.Fog(away, mood.far[0] * fog, mood.far[1] * fog);
    if (!shot.place.inside) scene.add(buildSky(shot.mood));
    const drops = buildWeather(shot.weather);
    if (drops) scene.add(drops.root);

    const bodies = new Map<string, Body>();
    const acting = new Acting(shot);
    const deeds = buildDeeds(acting, set.props);
    scene.add(deeds.root);
    const lamps: Lamp[] = [...set.lamps, ...deeds.lamps];
    for (const [id, figure] of Object.entries(shot.cast)) {
      const body = buildFigure(figure);
      bodies.set(id, body);
      scene.add(body.root);
    }

    scene.traverse((it) => {
      if (it instanceof THREE.Mesh && it.castShadow) it.layers.enable(SHADOWS);
    });
    clearWay(acting, set, shape);
    scene.userData.isHeadless = headless(acting);
    const effects = buildEffects(acting, shape, width / height);
    scene.add(effects.root);
    const board = shot.board && buildBoard(shot.board, acting);
    if (board) scene.add(board.root);
    return { scene, set, bodies, lamps, drops, mood, acting, deeds, effects, board };
  }

  /** Of others who stand close behind small people, the picture would show a body without a head. */
  function headless(acting: Acting) {
    // The middle of the shot decides, so that nobody comes or goes.
    const view = viewAt(acting, acting.shot.seconds / 2, shape);
    return (x: number, z: number, high: number) => {
      const top = project(view, width / height, [x, high, z]);
      return top.away > 0 && top.away < view.focus * 2.5 && top.y < 0.02;
    };
  }

  let now: { shot: PlannedShot; built: ReturnType<typeof build> } | undefined;

  /** Draws one moment, and answers with the faces in it that look this way. */
  function draw(shot: PlannedShot, t: number): FaceBox[] {
    if (now?.shot !== shot) {
      if (now) for (const it of [now.built.scene, now.built.effects.over]) forget(it);
      now = { shot, built: build(shot) };
    }
    const { scene, set, bodies, lamps, drops, mood, acting, deeds, effects, board } = now.built;
    const view = viewAt(acting, t, shape);
    const [eye, look] = [vector(view.eye), vector(view.look)];
    camera.position.copy(eye);
    camera.fov = view.fov;
    camera.up.set(Math.sin(view.lean), Math.cos(view.lean), 0);
    camera.lookAt(look);
    camera.updateProjectionMatrix();
    for (const [id, body] of bodies) {
      body.show(posed(acting, id, t, view.eye));
      if (view.gone.includes(id)) body.root.visible = false;
    }
    for (const [id, prop] of set.props) prop.show(acting.prop(id, t));
    deeds.show(t);
    effects.show(t, view);
    board?.show(t);
    drops?.show(t + shot.from / 24, eye, look);

    // Walls between the lens and the people step aside.
    for (const { mesh, out, at, isGone } of set.walls)
      mesh.visible = !isGone && eye.clone().sub(at).dot(out) < -0.05;
    // So does a lamp that hangs nearer to the lens than the face. Its light stays.
    for (const { root, id } of set.hanging)
      root.visible = id === view.on || root.position.distanceTo(eye) > view.focus * 0.9;

    scene.updateMatrixWorld();
    scene.matrixWorldAutoUpdate = false;
    const shades = shine();
    const { background } = scene;
    scene.background = null;
    scene.overrideMaterial = onlyDepth;
    renderer.setRenderTarget(shade);
    renderer.render(scene, shades);
    scene.overrideMaterial = null;
    scene.background = background;
    lens(scene, camera, {
      focus: view.focus,
      softness: shot.camera.blur ?? SOFT[view.size] ?? 0,
      ...{ glow: mood.glow, corners: mood.corners, light: mood.brightness * shot.brightness },
    });
    if (shot.effects) {
      renderer.autoClear = false;
      renderer.render(effects.over, flat);
      renderer.autoClear = true;
    }
    return facesIn(acting, t, camera, view.gone, view.eye);

    /** Sets all lights for this picture. Answers with where the shadows are seen from. */
    function shine(): THREE.Camera {
      const { around, sun } = mood;
      const { inside } = shot.place;
      const tone = (to: { value: THREE.Color }, colour: string, power: number) =>
        to.value.set(colour).lerp(WHITE, 0.3).multiplyScalar(power);
      const side = eye.clone().sub(look).setY(0).normalize();
      const right = new THREE.Vector3(side.z, 0, -side.x);
      // From the side that the nearest lamp is on, so that light has a reason.
      const near = nearest(look);
      const lampAt = near.map(({ spot }) =>
        new THREE.Vector3().setFromMatrixPosition(spot.matrixWorld),
      );
      const from = lampAt[0] ? lampAt[0].clone().sub(look).dot(right) : wander(3, shot.placeId);
      const hand = from >= 0 ? 1 : -1;
      const reach = Math.min(7, Math.max(3.4, eye.distanceTo(look) * 0.8));
      tone(light.above, around[0], around[2]);
      tone(light.below, around[1], around[2]);
      const withSun = !inside && sun.power > 1;
      light.sunShade.value = withSun ? 1 : 0;
      tone(light.sun, sun.colour, inside ? 0 : sun.power / FULL.sun);
      light.night.value = withSun || mood.sun.power > 1 ? 0 : 1;
      light.sunWay.value.set(...sun.from).normalize();
      light.middle.value.copy(look);
      light.keyAt.value
        .copy(look)
        .addScaledVector(side, reach * 0.76)
        .addScaledVector(right, hand * reach * 0.65);
      light.keyAt.value.y = look.y + reach * 0.5;
      // A thing has the light of its room, and people one of their own at night. Neither is ever black.
      const { on } = view;
      const isThing = light.night.value > 0 && typeof on === "string" && !shot.cast[on];
      if (isThing) light.night.value = 0.35;
      const window = inside && sun.power > 1 ? WINDOW : 1;
      const front = (isThing ? 0.7 : 1) * window * (mood.key.power / FULL.key);
      tone(light.key, shot.key ?? mood.key.colour, front);
      light.rimWay.value
        .copy(side)
        .multiplyScalar(-3.6)
        .addScaledVector(right, -hand * 2.8)
        .setY(2.4)
        .normalize();
      tone(light.rim, shot.rim ?? mood.rim.colour, mood.rim.power / FULL.rim);
      light.farColour.value.copy((scene.fog as THREE.Fog).color);
      light.far.value.set((scene.fog as THREE.Fog).near, (scene.fog as THREE.Fog).far);
      for (let i = 0; i < LAMPS; i++) {
        const lamp = near[i];
        const colour = light.lamp.value[i]!;
        if (!lamp) {
          colour.setScalar(0);
          continue;
        }
        const flicker = lamp.flame
          ? 1 + 0.07 * Math.sin(t * 13 + i) + 0.05 * Math.sin(t * 23.7 + i * 2)
          : 1;
        light.lampAt.value[i]!.copy(lampAt[i]!);
        light.lampReach.value[i] = lamp.reach;
        colour
          .set(lamp.colour)
          .lerp(WHITE, lamp.flame ? 0.06 : 0.02)
          .multiplyScalar((lamp.power / FULL.lamp) * mood.lamps * lamp.on * flicker);
      }
      const stands = [...bodies.values()].filter(({ root }) => root.visible);
      for (let i = 0; i < FEET; i++) {
        const body = stands[i];
        if (body)
          light.feet.value[i]!.set(
            body.root.position.x,
            body.root.position.y,
            body.root.position.z,
            body.reach * 1.15 * body.root.scale.x,
          );
        else light.feet.value[i]!.set(0, 0, 0, 0);
      }
      const shades = withSun ? fromSun : fromKey;
      if (withSun) shades.position.copy(look).addScaledVector(light.sunWay.value, 22);
      else shades.position.copy(light.keyAt.value);
      shades.lookAt(look);
      shades.updateMatrixWorld();
      light.shade.value = shade.depthTexture;
      light.shadeDot.value = 1 / SHADE;
      light.shadeFrom.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
      light.shadeFrom.value.multiply(shades.projectionMatrix).multiply(shades.matrixWorldInverse);
      return shades;
    }
    function nearest(to: THREE.Vector3) {
      const at = new THREE.Vector3();
      return [...lamps].sort(
        (a, b) =>
          at.setFromMatrixPosition(a.spot.matrixWorld).distanceTo(to) -
          at.setFromMatrixPosition(b.spot.matrixWorld).distanceTo(to),
      );
    }
  }
  return { draw, renderer };
}

/** How near to an oven or a shelf the lens may come before it would see its inside. */
const ROOM = 0.3;
/**
 * What is ever in the way of the lens is not there for the whole shot, so that nothing comes or
 * goes: trees and the like, and what stands along a wall.
 */
export function clearWay(
  acting: Acting,
  { loose, walls }: Pick<StageSet, "loose" | "walls">,
  shape: Film["shape"],
) {
  const near = new THREE.Vector3();
  const { seconds, cast } = acting.shot;
  const steps = Math.ceil(seconds * 6);
  const views = Array.from({ length: steps + 1 }, (_, i) => {
    const t = (i / steps) * seconds;
    const { eye, look, gone } = viewAt(acting, t, shape);
    const seen = Object.keys(cast).filter((id) => !gone.includes(id));
    return { eye, look, faces: seen.map((id) => acting.face(id, t)) };
  });
  const lines = views.map(({ eye, look }) => new THREE.Line3(vector(eye), vector(look)));
  for (const { root, half } of loose)
    root.visible = lines.every((line) => {
      line.closestPointToPoint(near.copy(root.position).setY(line.end.y), true, near);
      return Math.hypot(near.x - root.position.x, near.z - root.position.z) > half + 0.7;
    });
  for (const wall of walls) {
    const { solid } = wall;
    wall.isGone =
      !!solid &&
      views.some(
        ({ eye, faces }) =>
          isInProp(solid, eye, ROOM) || faces.some((face) => propBetween(solid, eye, face)),
      );
  }
}

function facesIn(
  acting: Acting,
  t: number,
  camera: THREE.PerspectiveCamera,
  gone: string[],
  eye: Way,
): FaceBox[] {
  const across = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  return Object.entries(acting.shot.cast).flatMap(([who, figure]) => {
    const pose = posed(acting, who, t, eye);
    const face = acting.face(who, t);
    const yaw = Math.atan2(eye[0] - face[0], eye[2] - face[2]) - pose.yaw - pose.head[0];
    if (pose.hidden || gone.includes(who) || Math.cos(yaw) < 0.4) return [];
    const middle = new THREE.Vector3(...face).project(camera);
    const side = new THREE.Vector3(...face)
      .addScaledVector(across, 0.42 * figure.size)
      .project(camera);
    const half = Math.abs(side.x - middle.x) / 2;
    const isIn = middle.z < 1 && Math.abs(middle.x) < 0.95 && Math.abs(middle.y) < 0.95;
    return isIn && half > 0.03 ? [{ who, x: middle.x / 2 + 0.5, y: 0.5 - middle.y / 2, half }] : [];
  });
}
