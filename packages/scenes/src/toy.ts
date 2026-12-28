import * as THREE from "three";

/**
 * How painted blocks take light. The server draws without a graphics card, so this asks only for
 * what a toy needs: one light with a shadow, one from the front, three lamps, and a cold edge. That
 * is several times faster than a material that follows physics.
 */

export const LAMPS = 3;
/** People whose feet darken the floor under them. */
export const FEET = 6;
/** Places where the ground is dug open, and so is not drawn. */
export const HOLES = 4;
/** Objects that stop light are also in this layer. */
export const SHADOWS = 1;

const vec3 = () => ({ value: new THREE.Vector3() });
const colour = () => ({ value: new THREE.Color() });

/** Shared by all paints, and set once for each picture. */
export const light = {
  above: colour(),
  below: colour(),
  sunWay: vec3(),
  sun: colour(),
  keyAt: vec3(),
  key: colour(),
  /** Where the light from the front ends to all sides, as a cosine. */
  keyEdge: { value: 0.8 },
  /** 1 where lamps make the picture, and 0 where the sun does. */
  night: { value: 0 },
  rimWay: vec3(),
  rim: colour(),
  lampAt: { value: Array.from({ length: LAMPS }, () => new THREE.Vector3()) },
  lamp: { value: Array.from({ length: LAMPS }, () => new THREE.Color()) },
  lampReach: { value: Array.from({ length: LAMPS }, () => 1) },
  feet: { value: Array.from({ length: FEET }, () => new THREE.Vector4()) },
  /** The middle of each hole, and how wide it is. */
  holes: { value: Array.from({ length: HOLES }, () => new THREE.Vector4()) },
  far: { value: new THREE.Vector2(10, 40) },
  farColour: colour(),
  middle: vec3(),
  shade: { value: null as THREE.Texture | null },
  shadeFrom: { value: new THREE.Matrix4() },
  /** The shadow belongs to the sun, and not to the light from the front. */
  sunShade: { value: 0 },
  shadeDot: { value: 1 / 1024 },
};

const vertex = /* glsl */ `
  varying vec3 at; varying vec3 normalOf; varying vec2 uvOf;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    at = w.xyz; uvOf = uv;
    normalOf = mat3(modelMatrix) * normal;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const fragment = /* glsl */ `
  varying vec3 at; varying vec3 normalOf; varying vec2 uvOf;
  uniform vec3 paint; uniform vec3 shines; uniform float opacity; uniform float gloss; uniform float shine; uniform float edge;
  uniform vec3 above, below, sunWay, sun, keyAt, key, rimWay, rim, farColour, middle;
  uniform vec3 lampAt[${LAMPS}]; uniform vec3 lamp[${LAMPS}]; uniform float lampReach[${LAMPS}];
  uniform vec4 feet[${FEET}]; uniform vec4 holes[${HOLES}];
  uniform vec2 far; uniform float keyEdge; uniform float night; uniform float sunShade; uniform float shadeDot;
  uniform mat4 shadeFrom; uniform highp sampler2DShadow shade;
  #ifdef PICTURE
  uniform sampler2D picture;
  #endif

  float shadow(vec3 n) {
    vec4 p = shadeFrom * vec4(at + n * 0.05, 1.0);
    vec3 s = p.xyz / p.w;
    if (p.w <= 0.0 || s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0 || s.z > 1.0) return 1.0;
    s.z -= 0.0006;
    float d = shadeDot * 1.3;
    return 0.25 * (texture(shade, s + vec3(-d, -d * 0.4, 0.0)) + texture(shade, s + vec3(d * 0.4, -d, 0.0)) + texture(shade, s + vec3(d, d * 0.4, 0.0)) + texture(shade, s + vec3(-d * 0.4, d, 0.0)));
  }

  void main() {
    if (normalOf.y > 0.9) {
      for (int i = 0; i < ${HOLES}; i++) {
        vec3 d = at - holes[i].xyz;
        if (holes[i].w > 0.0 && abs(d.y) < 0.07 && dot(d.xz, d.xz) < holes[i].w * holes[i].w) discard;
      }
    }
    vec4 base = vec4(paint, opacity);
    #ifdef PICTURE
    base *= texture2D(picture, uvOf);
    #endif
    vec3 n = normalize(normalOf);
    #ifdef BOTH_SIDES
    if (!gl_FrontFacing) n = -n;
    #endif
    vec3 toEye = cameraPosition - at;
    float away = length(toEye);
    vec3 v = toEye / away;
    float nv = clamp(dot(n, v), 0.0, 1.0);
    float up = n.y * 0.5 + 0.5;
    vec3 sky = mix(below, above, up);

    // Close to the floor less of the sky is seen, and least under feet.
    float open = 1.0;
    if (n.y > 0.85) {
      for (int i = 0; i < ${FEET}; i++) {
        vec3 d = at - feet[i].xyz;
        float r = feet[i].w;
        if (r > 0.0 && d.y < 0.4) open *= 1.0 - 0.62 * exp(-dot(d.xz, d.xz) / (r * r)) * clamp(1.0 + d.y * 0.8, 0.0, 1.0);
      }
    } else open = mix(0.62, 1.0, clamp(at.y * 1.1 + 0.15, 0.0, 1.0));
    float dark = shadow(n);
    vec3 got = sky * open;
    got += sun * max(dot(n, sunWay), 0.0) * mix(1.0, dark, sunShade);

    vec3 toKey = keyAt - at;
    float keyFar = length(toKey);
    vec3 l = toKey / keyFar;
    float cone = smoothstep(keyEdge, keyEdge + 0.22, dot(l, normalize(keyAt - middle)));
    float lit = mix(dark, 1.0, sunShade) * cone;
    // At night it belongs to the people. The room behind them is left to its lamps.
    lit *= 1.0 - night * 0.72 * smoothstep(2.2, 5.5, distance(at, middle));
    // It goes round the edge a little, as light from a large soft lamp does.
    got += key * lit * max((dot(n, l) + 0.18) / 1.18, 0.0) * open;

    vec3 glow = vec3(0.0);
    for (int i = 0; i < ${LAMPS}; i++) {
      vec3 d = lampAt[i] - at;
      float r = length(d);
      float fall = clamp(1.0 - r / lampReach[i], 0.0, 1.0);
      glow += lamp[i] * (fall * fall / (1.0 + r * r * 0.35)) * max((dot(n, d / max(r, 0.001)) + 0.25) / 1.25, 0.0);
    }
    // Strong enough to be seen on a dark wall, and yet it never burns a face that is close.
    float most = max(glow.r, max(glow.g, glow.b));
    glow *= most > 0.0 ? 1.35 * (1.0 - exp(-most)) / most : 0.0;
    // Nothing burns out: what is over full light comes closer and closer to twice of it.
    got = min(got, 1.0) + (1.0 - exp(-max(got - 1.0, 0.0) * 0.8)) * 0.75;
    // A warm lamp also shows on blue paint, as it does to the eye.
    vec3 c = base.rgb * got + mix(base.rgb, vec3(dot(base.rgb, vec3(0.3, 0.55, 0.15))) * 1.5, 0.6) * glow;

    // The edge that stands out from the dark behind.
    float side = 1.0 - nv;
    c += rim * edge * side * side * side * max(dot(n, rimWay) + 0.25, 0.0) * (0.35 + 0.65 * base.rgb);

    // A soft window in the paint, and a small hard one from the front.
    if (shine > 0.0) {
      vec3 h = normalize(l + v);
      float spot = pow(max(dot(n, h), 0.0), gloss);
      vec3 seen = reflect(-v, n);
      float window = smoothstep(0.35, 0.95, seen.y) * 0.5 + 0.12;
      float glance = 0.05 + 0.55 * side * side * side * side;
      c += (min(key, 1.6) * spot * lit * 0.55 + (above * 1.3 + sun * 0.25) * window * glance) * shine;
    }
    c += shines;
    float gone = clamp((away - far.x) / (far.y - far.x), 0.0, 1.0);
    gl_FragColor = vec4(mix(c, farColour, gone * gone * (3.0 - 2.0 * gone)), base.a);
  }`;

export interface Toy {
  colour: THREE.ColorRepresentation;
  /** How small the bright spot is: 8 is dull, 200 is glass. */
  gloss?: number;
  /** How bright the spot and the sky in it are. */
  shine?: number;
  /** How much of the cold edge it takes. */
  edge?: number;
  picture?: THREE.Texture | null;
  opacity?: number;
  bothSides?: boolean;
}

export function toy({
  colour,
  gloss = 40,
  shine = 0.5,
  edge = 1,
  picture,
  opacity = 1,
  bothSides,
}: Toy) {
  const own = {
    paint: { value: new THREE.Color(colour) },
    shines: { value: new THREE.Color(0) },
    ...{
      gloss: { value: gloss },
      shine: { value: shine },
      edge: { value: edge },
      opacity: { value: opacity },
    },
    ...(picture && { picture: { value: picture } }),
  };
  const made = new THREE.ShaderMaterial({
    ...{ vertexShader: vertex, fragmentShader: fragment, uniforms: { ...light, ...own } },
    defines: { ...(picture && { PICTURE: "" }), ...(bothSides && { BOTH_SIDES: "" }) },
    side: bothSides ? THREE.DoubleSide : THREE.FrontSide,
  });
  return Object.assign(made, { own });
}
export type ToyPaint = ReturnType<typeof toy>;
