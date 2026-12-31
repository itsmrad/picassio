// 3D for a shot, as `film.space`. Loaded after film.js.
import * as THREE from "three";
import { body, elbow, mouth, outline, step, talk, through } from "./body.js";
import { bubbles } from "./bubbles.js";
import { eye, flesh, limb, soft } from "./creature.js";
import { makePost } from "./post.js";
import { puff } from "./puff.js";
import { noiseTexture, seeded, smooth } from "./seeded.js";
import { snow, WATER, waterBackground } from "./water.js";

const { film } = window;
window.THREE = THREE;
Object.assign(film, { elbow, outline, step, talk, through });
const TEAL = "#1d6f7a";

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
  const bodies = [];
  const move = start({
    ...{ THREE, scene, camera, uniforms, WATER, seeded, smooth },
    flesh: (options) => flesh(uniforms, options),
    limb: (...made) => add(limb(...made)),
    soft: (...made) => add(soft(...made)),
    eye: (options) => add(eye(options)),
    body: (options) => {
      const made = body(uniforms, scene, options);
      bodies.push(made);
      return made;
    },
    mouth,
    bubbles: (jets, each) => add(bubbles(uniforms, jets, each)),
    puff: (options) => add(puff(uniforms, options)),
  });
  const post = makePost(renderer, width, height, uniforms, { sea, bloom: glow });
  film.draw((t) => {
    uniforms.uT.value = t;
    for (const one of bodies) one.rest();
    move?.(t);
    for (const one of bodies) one.settle();
    camera.updateMatrixWorld();
    post.render(scene, camera, Math.round(t * 30));
  });
};
