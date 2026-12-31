// 3D for a shot, as `film.space`. Loaded after film.js.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { bubbles } from "./bubbles.js";
import { eye, flesh, limb, soft } from "./creature.js";
import { light, shadows } from "./light.js";
import { makePost } from "./post.js";
import { print } from "./print.js";
import { puff } from "./puff.js";
import { noiseTexture, seeded, smooth } from "./seeded.js";
import { surface } from "./surface.js";
import { snow, WATER, waterBackground } from "./water.js";

const { film } = window;
window.THREE = THREE;
const TEAL = "#1d6f7a";

/** What a look says when a scene is heavy: all its triangles, and the things that have the most. */
function weightOf(scene) {
  const parts = [];
  scene.traverseVisible((thing) => {
    const { geometry: shape, count = 1, name, material } = thing;
    if (!thing.isMesh || !shape) return;
    const corners = shape.index?.count ?? shape.attributes.position.count;
    const about = `${count > 1 ? `${count} times ` : ""}${name || `${shape.type} ${[material].flat()[0].color?.getHexString?.() ?? ""}`}`;
    parts.push([(corners / 3) * count, about]);
  });
  parts.sort((a, b) => b[0] - a[0]);
  const thousands = (n) => `${Math.round(n / 1000)},000`;
  const all = parts.reduce((sum, [n]) => sum + n, 0);
  const most = parts.slice(0, 4).map(([n, about]) => `${about}: ${thousands(n)}`);
  return `film.js: ${thousands(all)} triangles in ${parts.length} things. The most: ${most.join("; ")}`;
}

/**
 * `start` builds the scene once, and gives back what moves it: a function of the second. One last pass
 * adds glow, softens edges, and grades. With `sea`, there is deep water around, with light from above:
 * `true`, or its colour and whether there are rock walls.
 * Drawn at 0.7 of the size, which nobody sees in the film, a shot is ready in little more than half the time.
 */
film.space = (place, start, { sea = false, glow = 1, sharp = 0.7 } = {}) => {
  const canvas = film.canvasIn(place, sharp);
  const { width, height } = canvas;
  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  // The last pass turns light into colours.
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.autoClear = false;
  // The water is drawn in teal, and another colour changes it by as much as it differs.
  const water = new THREE.Color(sea?.colour ?? TEAL);
  const teal = new THREE.Color(TEAL);
  const uniforms = {
    uWater: { value: new THREE.Vector3(water.r / teal.r, water.g / teal.g, water.b / teal.b) },
    uWalls: { value: sea?.walls === false ? 0 : 1 },
    uNet: { value: sea ? 1 : 0 },
    uT: { value: 0 },
    uNoise: { value: noiseTexture() },
    uFog: { value: 6 },
    uRush: { value: 0 },
    uPx: { value: height / 1920 },
  };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(33, width / height, 0.1, 100);
  camera.position.set(0, 0, 9.4);
  if (sea) {
    scene.add(waterBackground(uniforms), snow(uniforms));
    scene.fog = new THREE.FogExp2(water.clone().multiplyScalar(0.25), 0.045);
  }
  const add = (made) => {
    scene.add(made);
    return made;
  };
  const lens = { corner: 0, focus: 0, blur: 0 };
  const prints = [];
  const move = start({
    ...{ lens, print: (wide, high, draw) => print(prints, wide, high, draw) },
    ...{ THREE, scene, camera, uniforms, WATER, seeded, smooth },
    flesh: (options) => flesh(uniforms, options),
    limb: (...made) => add(limb(...made)),
    soft: (...made) => add(soft(...made)),
    eye: (options) => add(eye(options)),
    bubbles: (jets, each) => add(bubbles(uniforms, jets, each)),
    puff: (options) => add(puff(uniforms, options)),
    light: (options) => light({ scene, renderer, lens }, options),
    surface: (options) => surface(uniforms, options),
    box(wide, high, deep, round = Math.min(wide, high, deep) * 0.06) {
      // A thin edge needs no more than one step, and there may be hundreds of bricks.
      const steps = round > Math.max(wide, high, deep) * 0.05 ? 4 : 1;
      return new RoundedBoxGeometry(wide, high, deep, steps, round);
    },
  });
  shadows(scene);
  const post = makePost(renderer, width, height, uniforms, { sea, bloom: glow });
  let isTold = !window.__isLook;
  film.draw((t) => {
    uniforms.uT.value = t;
    move?.(t);
    for (const renew of prints) renew(t);
    camera.updateMatrixWorld();
    post.render(scene, camera, Math.round(t * 30), lens);
    if (!isTold) console.error(weightOf(scene));
    isTold = true;
  });
};
