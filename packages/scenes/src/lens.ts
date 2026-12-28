import * as THREE from "three";

/**
 * What the lens and the film do to a drawn picture: what is far behind the subject is soft, bright
 * things glow, corners are darker. One small blurred copy serves the first two, to save time.
 */

const FULL = /* glsl */ `varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const SMALL = 4;

const shrink = /* glsl */ `
  varying vec2 at; uniform sampler2D picture; uniform vec2 dot; uniform float glowFrom;
  vec3 tamed(vec2 p) { vec3 c = texture2D(picture, p).rgb; return min(c, vec3(8.0)); }
  void main() {
    vec3 c = (tamed(at + dot * vec2(-1.0, -1.0)) + tamed(at + dot * vec2(1.0, -1.0)) + tamed(at + dot * vec2(-1.0, 1.0)) + tamed(at + dot * vec2(1.0, 1.0))) * 0.25;
    gl_FragColor = vec4(c, max(0.0, max(c.r, max(c.g, c.b)) - glowFrom));
  }`;
const blur = /* glsl */ `
  varying vec2 at; uniform sampler2D picture; uniform vec2 way;
  void main() {
    vec4 c = texture2D(picture, at) * 0.196;
    c += (texture2D(picture, at + way * 1.41) + texture2D(picture, at - way * 1.41)) * 0.297;
    c += (texture2D(picture, at + way * 3.29) + texture2D(picture, at - way * 3.29)) * 0.0945;
    c += (texture2D(picture, at + way * 5.18) + texture2D(picture, at - way * 5.18)) * 0.0104;
    gl_FragColor = c;
  }`;
const develop = /* glsl */ `
  varying vec2 at; uniform sampler2D picture; uniform sampler2D soft; uniform sampler2D wide; uniform sampler2D depth;
  uniform float near; uniform float far; uniform float focus; uniform float softness; uniform float glow; uniform float corners; uniform float light; uniform float aspect; uniform vec2 dot;
  float awayAt(vec2 p) { float d = texture2D(depth, p).x * 2.0 - 1.0; return 2.0 * near * far / (far + near - d * (far - near)); }
  vec3 film(vec3 c) {
    const mat3 a = mat3(0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
    const mat3 b = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
    c = a * (c / 0.6);
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
    return clamp(b * c, 0.0, 1.0);
  }
  vec3 smoothed(vec2 p) {
    vec3 m = texture2D(picture, p).rgb;
    vec3 grey = vec3(0.299, 0.587, 0.114);
    #define TONE(v) (dot3(v) / (1.0 + dot3(v)))
    #define dot3(v) (v.r * 0.299 + v.g * 0.587 + v.b * 0.114)
    vec3 n = texture2D(picture, p + vec2(0.0, dot.y)).rgb, s = texture2D(picture, p - vec2(0.0, dot.y)).rgb;
    vec3 e = texture2D(picture, p + vec2(dot.x, 0.0)).rgb, w = texture2D(picture, p - vec2(dot.x, 0.0)).rgb;
    float ln = TONE(n), ls = TONE(s), le = TONE(e), lw = TONE(w), lm = TONE(m);
    float low = min(lm, min(min(ln, ls), min(le, lw))), high = max(lm, max(max(ln, ls), max(le, lw)));
    if (high - low < max(0.03, high * 0.12)) return m;
    vec2 along = vec2(-(ln - ls), le - lw);
    float len = max(abs(along.x), abs(along.y));
    if (len < 0.0001) return (m * 2.0 + n + s + e + w) / 6.0;
    along = along / len * dot;
    return (texture2D(picture, p + along * 0.5).rgb + texture2D(picture, p - along * 0.5).rgb + texture2D(picture, p + along * 1.2).rgb * 0.5 + texture2D(picture, p - along * 1.2).rgb * 0.5 + m) / 4.0;
  }
  void main() {
    vec3 c = smoothed(at);
    vec4 s = texture2D(soft, at);
    float away = awayAt(at);
    float out_of = clamp((away - focus * 1.12) / (focus * 1.3) * softness, 0.0, 1.0);
    c = mix(c, s.rgb, out_of);
    vec4 g = texture2D(wide, at);
    c += (s.rgb * s.a * 0.5 + g.rgb * g.a * 0.9) * glow;
    vec2 p = (at - 0.5) * vec2(min(1.0, aspect) , min(1.0, 1.0 / aspect));
    c *= 1.0 - corners * smoothstep(0.2, 0.62, length(p) );
    c = film(c * light);
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.32);
    c = mix(vec3(dot3(c)), c, 1.1);
    gl_FragColor = vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
  }`;

export interface Develop {
  focus: number;
  softness: number;
  glow: number;
  corners: number;
  light: number;
}

export function buildLens(renderer: THREE.WebGLRenderer, width: number, height: number) {
  const kind = {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  } as const;
  const sharp = new THREE.WebGLRenderTarget(width, height, kind);
  sharp.depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
  const small = [0, 1, 2, 3].map((i) => {
    const by = SMALL * (i < 2 ? 1 : 3);
    return new THREE.WebGLRenderTarget(Math.round(width / by), Math.round(height / by), {
      ...kind,
      depthBuffer: false,
    });
  });
  const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
    new THREE.ShaderMaterial({
      vertexShader: FULL,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
  const none = { value: null as THREE.Texture | null };
  const down = pass(shrink, {
    picture: { ...none },
    dot: { value: new THREE.Vector2() },
    glowFrom: { value: 1.1 },
  });
  const soften = pass(blur, { picture: { ...none }, way: { value: new THREE.Vector2() } });
  const last = pass(develop, {
    ...{
      picture: { value: sharp.texture },
      depth: { value: sharp.depthTexture },
      soft: { value: small[0]!.texture },
      wide: { value: small[2]!.texture },
    },
    ...{
      near: { value: 0.1 },
      far: { value: 100 },
      focus: { value: 5 },
      softness: { value: 1 },
      glow: { value: 0.5 },
    },
    ...{
      corners: { value: 0.5 },
      light: { value: 1 },
      aspect: { value: width / height },
      dot: { value: new THREE.Vector2(1 / width, 1 / height) },
    },
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), last);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const flat = new THREE.Camera();
  const run = (material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) => {
    quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(scene, flat);
  };
  const copy = (from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) => {
    down.uniforms.picture!.value = from.texture;
    down.uniforms.dot!.value.set(1 / from.width, 1 / from.height);
    run(down, to);
  };
  const smear = (a: THREE.WebGLRenderTarget, b: THREE.WebGLRenderTarget) => {
    soften.uniforms.picture!.value = a.texture;
    soften.uniforms.way!.value.set(1 / a.width, 0);
    run(soften, b);
    soften.uniforms.picture!.value = b.texture;
    soften.uniforms.way!.value.set(0, 1 / a.height);
    run(soften, a);
  };
  return (stage: THREE.Scene, camera: THREE.PerspectiveCamera, how: Develop) => {
    renderer.setRenderTarget(sharp);
    renderer.render(stage, camera);
    copy(sharp, small[0]!);
    smear(small[0]!, small[1]!);
    copy(small[0]!, small[2]!);
    smear(small[2]!, small[3]!);
    const { uniforms } = last;
    uniforms.near!.value = camera.near;
    uniforms.far!.value = camera.far;
    for (const [key, value] of Object.entries(how)) uniforms[key]!.value = value;
    run(last, null);
  };
}
