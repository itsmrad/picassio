import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { LAMPS, light } from "../toy.ts";
import type { Piece, Surface } from "./blocks.ts";
import { pieceMesh } from "./build.ts";
import { paintOf } from "./paints.ts";

/**
 * Paint for what stands far behind the people. It takes the same light as `toy.ts`, but only at
 * the corners of each block, and the colour lies in the corners too. So a whole street is a few
 * things to draw, and costs a fifth of the time.
 */

const vertex = /* glsl */ `
  #ifdef OF_ONE
  uniform vec3 paint;
  #define tone paint
  #else
  attribute vec3 tone;
  #endif
  varying vec3 lit; varying vec2 uvOf; varying float gone;
  uniform vec3 above, below, sunWay, sun, keyAt, key, middle; uniform float night;
  uniform vec3 lampAt[${LAMPS}]; uniform vec3 lamp[${LAMPS}]; uniform float lampReach[${LAMPS}];
  uniform vec2 far;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vec3 n = normalize(mat3(modelMatrix) * normal);
    uvOf = uv;
    #ifdef SHINES
    lit = tone * 2.2;
    #else
    vec3 got = mix(below, above, n.y * 0.5 + 0.5) * mix(0.66, 1.0, clamp(w.y * 0.16, 0.0, 1.0));
    got += sun * max(dot(n, sunWay), 0.0);
    got += key * 0.55 * (1.0 - night * 0.72) * max(dot(n, normalize(keyAt - middle)), 0.0);
    for (int i = 0; i < ${LAMPS}; i++) {
      vec3 d = lampAt[i] - w.xyz;
      float r = length(d);
      float fall = clamp(1.0 - r / (lampReach[i] * 1.6), 0.0, 1.0);
      got += lamp[i] * fall * fall * 0.5 * max((dot(n, d / max(r, 0.001)) + 0.25) / 1.25, 0.0);
    }
    lit = tone * (min(got, 1.0) + (1.0 - exp(-max(got - 1.0, 0.0) * 0.8)) * 0.75);
    #endif
    gone = clamp((distance(cameraPosition, w.xyz) - far.x) / (far.y - far.x), 0.0, 1.0);
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const fragment = /* glsl */ `
  varying vec3 lit; varying vec2 uvOf; varying float gone;
  uniform vec3 farColour;
  #ifdef PICTURE
  uniform sampler2D picture;
  #endif
  void main() {
    vec4 c = vec4(lit, 1.0);
    #ifdef PICTURE
    c *= texture2D(picture, uvOf);
    #endif
    gl_FragColor = vec4(mix(c.rgb, farColour, gone * gone * (3.0 - 2.0 * gone)), c.a);
  }`;

const paints = new Map<Surface, THREE.Material>();
function farPaint(of: Surface) {
  let made = paints.get(of);
  if (!made) {
    const near = paintOf("#ffffff", of);
    const map = near instanceof THREE.ShaderMaterial && near.uniforms.picture?.value;
    made = new THREE.ShaderMaterial({
      ...{ vertexShader: vertex, fragmentShader: fragment },
      uniforms: { ...light, ...(map && { picture: { value: map } }) },
      defines: { ...(map && { PICTURE: "" }), ...(of === "glow" && { SHINES: "" }) },
    });
    paints.set(of, made);
  }
  return made;
}

const cheap = new WeakMap<THREE.Material, THREE.Material>();
/** Gives a figure that stands far behind the same paint, in the light of its corners. */
export function paintedFar(root: THREE.Object3D) {
  root.traverse((it) => {
    if (!(it instanceof THREE.Mesh)) return;
    it.castShadow = false;
    const near = it.material;
    if (!(near instanceof THREE.ShaderMaterial)) return;
    let made = cheap.get(near);
    if (!made) {
      const { paint, picture } = near.uniforms;
      made = new THREE.ShaderMaterial({
        ...{ vertexShader: vertex, fragmentShader: fragment },
        uniforms: { ...light, paint: paint!, ...(picture && { picture }) },
        defines: { OF_ONE: "", ...(picture && { PICTURE: "" }) },
        ...{ transparent: near.transparent, depthWrite: near.depthWrite, side: near.side },
      });
      cheap.set(near, made);
    }
    it.material = made;
  });
}

const PLAIN: Surface[] = ["plastic", "metal", "glass"];
/** One thing to draw for each surface. */
export function farAway(pieces: Piece[]): THREE.Mesh[] {
  const by = new Map<Surface, THREE.BufferGeometry[]>();
  const colour = new THREE.Color();
  for (const piece of pieces) {
    const block = pieceMesh(piece, true);
    block.updateMatrix();
    const shape = block.geometry.index ? block.geometry.toNonIndexed() : block.geometry.clone();
    shape.applyMatrix4(block.matrix);
    colour.set(piece.colour);
    const tone = new Float32Array(shape.getAttribute("position")!.count * 3);
    for (let i = 0; i < tone.length; i += 3) colour.toArray(tone, i);
    shape.setAttribute("tone", new THREE.BufferAttribute(tone, 3));
    const of = PLAIN.includes(piece.material) ? "plastic" : piece.material;
    by.set(of, [...(by.get(of) ?? []), shape]);
  }
  return [...by].map(([of, shapes]) => new THREE.Mesh(mergeGeometries(shapes), farPaint(of)));
}
