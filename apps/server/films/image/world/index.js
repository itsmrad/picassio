// 3D for a shot, as `film.space`. Loaded after film.js.
import * as THREE from "three";
import { bubbles } from "./bubbles.js";
import { makePost } from "./post.js";
import { puff } from "./puff.js";
import { noiseTexture, seeded, smooth } from "./seeded.js";
import { snow, WATER, waterBackground } from "./water.js";

const { film } = window;
window.THREE = THREE;
// Each figure is a file of its own that adds itself here, see build.js.
film.figures = {};
let spaces = 0;

/**
 * `start` builds the scene once, and gives back what moves it: a function of the second. One last pass
 * adds glow, softens edges, and grades. With `sea`, there is deep water around, with light from above.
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
  const uniforms = {
    uT: { value: 0 },
    uNoise: { value: noiseTexture() },
    uFog: { value: 6 },
    uRush: { value: 0 },
    uPx: { value: height / 1920 },
  };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(33, width / height, 0.1, 100);
  camera.position.set(0, 0, 9.4);
  if (sea) scene.add(waterBackground(uniforms), snow(uniforms));
  const add = (made, object = made) => {
    scene.add(object);
    return made;
  };
  const figure = (name, options) => {
    if (!film.figures[name]) throw new Error(whyMissing(name));
    const made = film.figures[name].make(uniforms, options);
    return add(made, made.group);
  };
  const begin = () => {
    const move = start({
      ...{ THREE, scene, camera, uniforms, WATER, seeded, smooth, figure },
      bubbles: (jets, each) => add(bubbles(uniforms, jets, each)),
      puff: (options) => add(puff(uniforms, options)),
    });
    const post = makePost(renderer, width, height, uniforms, { sea, bloom: glow });
    film.draw((t) => {
      uniforms.uT.value = t;
      move?.(t);
      camera.updateMatrixWorld();
      post.render(scene, camera, Math.round(t * 30));
    });
  };
  const files = Object.values(film.figures).flatMap(({ ready }) => ready ?? []);
  if (!files.length) return begin();
  // A figure from a model file is read first, and HyperFrames waits for all that is in `buildReady`.
  window.__hf ??= {};
  window.__hf.buildReady ??= {};
  window.__hf.buildReady[`space ${++spaces}`] = Promise.all(files).then(begin);
};

/** `FIGURES` is the list of their names, which build.js puts here. */
const whyMissing = (name) =>
  FIGURES.includes(name)
    ? `Write figure("${name}") with its name as it is, not in a variable, so that it is loaded.`
    : `There is no figure "${name}". There are: ${FIGURES.join(", ")}.`;
