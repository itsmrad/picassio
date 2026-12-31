import * as THREE from "three";
import { clamp01, mix, seeded, smooth } from "./seeded.js";

// One skin around bones, for whatever has joints: a person, a dog, a dragon, a hand. No figure lies in here.
// You say where the joints are and how thick the flesh is. The skin grows around it, closed at every joint,
// and bends with the bones.

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** The same on the other side: "handL" is "handR", and x is -x. */
const isLeft = (name) => /L\d*$/.test(name);
const other = (name) => name.replace(/L(\d*)$/, "R$1");
const across = ([x, y, z]) => [-x, y, z];

/** Round cones that melt into those before them. The answer is how far a place is from the skin, below 0 inside. */
function fieldOf(list) {
  const one = (o, x, y, z) => {
    const px = (x - o.a[0]) / o.flat[0];
    const py = (y - o.a[1]) / o.flat[1];
    const pz = (z - o.a[2]) / o.flat[2];
    const h = clamp01((px * o.dx + py * o.dy + pz * o.dz) / o.length2);
    const far = Math.hypot(px - o.dx * h, py - o.dy * h, pz - o.dz * h);
    return (far - o.ra - (o.rb - o.ra) * h) * o.thin;
  };
  const field = (x, y, z) => {
    let d = 1e3;
    for (const o of list) {
      const { low, high, melt } = o;
      const gap = Math.max(
        low[0] - x,
        x - high[0],
        low[1] - y,
        y - high[1],
        low[2] - z,
        z - high[2],
      );
      if (gap > (o.cut ? melt : d + melt)) continue; // too far away to change anything
      const e = one(o, x, y, z);
      const h = Math.max(melt - Math.abs(o.cut ? d + e : d - e), 0) / melt;
      d = o.cut ? Math.max(d, -e) + h * h * melt * 0.25 : Math.min(d, e) - h * h * melt * 0.25;
    }
    return d;
  };
  return { one, field };
}

/** Places along one axis, closer together where something thin is. */
function axis(list, n, detail) {
  const low = Math.min(...list.map((o) => o.low[n])) - detail;
  const high = Math.max(...list.map((o) => o.high[n])) + detail;
  const at = [low];
  while (at.at(-1) < high) {
    const x = at.at(-1);
    let step = detail;
    for (const o of list)
      if (x > o.low[n] - detail && x < o.high[n])
        step = Math.min(step, Math.max(o.small * 0.42, detail / 5));
    at.push(x + step);
  }
  return Float32Array.from([...at, at.at(-1) + detail]);
}

const EDGES = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((a) =>
  [1, 2, 4].filter((bit) => !(a & bit)).map((bit) => [a, a | bit]),
);

/** The net around all shapes. Each point is tied to the bone it lies on, and to that bone's neighbours. */
function grow(list, detail, isNear) {
  const { one, field } = fieldOf(list);
  let axes = [0, 1, 2].map((n) => axis(list, n, detail));
  for (let wide = detail; axes[0].length * axes[1].length * axes[2].length > 2.2e6; ) {
    wide *= 1.2;
    axes = [0, 1, 2].map((n) => axis(list, n, wide));
  }
  const [X, Y, Z] = axes;
  const [nx, ny, nz] = axes.map((a) => a.length);
  const value = new Float32Array(nx * ny * nz);
  for (let k = 0, n = 0; k < nz; k++)
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) value[n++] = field(X[i], Y[j], Z[k]);
  const id = (i, j, k) => (k * ny + j) * nx + i;
  const own = new Int32Array(value.length).fill(-1);
  const net = { position: [], normal: [], open: [], skinIndex: [], skinWeight: [], index: [] };
  const e = detail * 0.06;
  const corner = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let inside = 0;
        for (let q = 0; q < 8; q++) {
          corner[q] = value[id(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))];
          if (corner[q] < 0) inside++;
        }
        if (!inside || inside === 8) continue;
        let [x, y, z, n] = [0, 0, 0, 0];
        for (const [a, b] of EDGES) {
          if (corner[a] < 0 === corner[b] < 0) continue;
          const f = corner[a] / (corner[a] - corner[b]);
          const on = (at, i, bit) => mix(at[i + ((a & bit) > 0)], at[i + ((b & bit) > 0)], f);
          x += on(X, i, 1);
          y += on(Y, j, 2);
          z += on(Z, k, 4);
          n++;
        }
        [x, y, z] = [x / n, y / n, z / n];
        let g;
        // Twice onto the real skin, so that no steps of the grid are seen.
        for (let again = 0; again < 2; again++) {
          const d = field(x, y, z);
          g = [field(x + e, y, z) - d, field(x, y + e, z) - d, field(x, y, z + e) - d];
          const l = Math.hypot(...g) || 1;
          g = g.map((v) => v / l);
          const go = Math.max(-detail / 3, Math.min(detail / 3, d));
          [x, y, z] = [x - g[0] * go, y - g[1] * go, z - g[2] * go];
        }
        own[id(i, j, k)] = net.position.length / 3;
        net.position.push(x, y, z);
        net.normal.push(...g);
        // Less light where it is narrow: between the legs, under the chin, between fingers.
        let open = 0;
        for (const far of [2, 5, 10]) {
          const r = far * detail;
          open += clamp01(field(x + g[0] * r, y + g[1] * r, z + g[2] * r) / r) / 3;
        }
        net.open.push(open);
        const near = new Map();
        for (const o of list) {
          if (o.cut) continue;
          const w = Math.exp(-Math.max(0, one(o, x, y, z)) / (o.small * 0.3 + detail * 0.3));
          near.set(o.bone, Math.max(near.get(o.bone) ?? 0, w));
        }
        let best = [...near].sort((p, q) => q[1] - p[1]);
        best = best.filter(([bone]) => isNear(best[0][0], bone)).slice(0, 4);
        while (best.length < 4) best.push([0, 0]);
        const sum = best.reduce((s, [, w]) => s + w, 0) || 1;
        for (const [bone, w] of best) {
          net.skinIndex.push(bone);
          net.skinWeight.push(w / sum);
        }
      }
  const quad = (a, b, c, d, turn) =>
    net.index.push(...(turn ? [a, c, b, b, c, d] : [a, b, c, b, d, c]));
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const v = value[id(i, j, k)] < 0;
        const at = (x, y, z) => own[id(i - x, j - y, k - z)];
        if (v !== value[id(i + 1, j, k)] < 0)
          quad(at(0, 1, 1), at(0, 0, 1), at(0, 1, 0), at(0, 0, 0), !v);
        if (v !== value[id(i, j + 1, k)] < 0)
          quad(at(1, 0, 1), at(0, 0, 1), at(1, 0, 0), at(0, 0, 0), v);
        if (v !== value[id(i, j, k + 1)] < 0)
          quad(at(1, 1, 0), at(0, 1, 0), at(1, 0, 0), at(0, 0, 0), !v);
      }
  return net;
}

/** `noise` and `clouds` for places on a body, which have three numbers. */
const NOISE_3D = `
float noise(vec3 p){ vec3 i=floor(p), f=p-i; f=f*f*(3.-2.*f); vec2 a=i.xy+i.z*vec2(37.,17.), b=a+vec2(37.,17.);
  return mix(mix(mix(hash(a),hash(a+vec2(1,0)),f.x),mix(hash(a+vec2(0,1)),hash(a+vec2(1,1)),f.x),f.y),
    mix(mix(hash(b),hash(b+vec2(1,0)),f.x),mix(hash(b+vec2(0,1)),hash(b+vec2(1,1)),f.x),f.y),f.z); }
float clouds(vec3 p){ return noise(p)*.55+noise(p*2.1+7.)*.3+noise(p*4.3+3.)*.15; }`;

/** How a surface answers light: [roughness, bumps, size of the grain, soft light, rim, long grain]. */
const KINDS = {
  skin: { rough: 0.55, bumps: 0.12, grain: 5, soft: [0.42, 0.2, 0.14], rim: 0.35 },
  hide: { rough: 0.8, bumps: 0.9, grain: 2.2, soft: [0.25, 0.18, 0.15], rim: 0.35 },
  cloth: { rough: 0.95, bumps: 0.35, grain: 7, soft: [0.2, 0.2, 0.2], rim: 0.3, folds: 0.5 },
  hair: { rough: 0.68, bumps: 1.1, grain: 7, soft: [0.3, 0.25, 0.2], rim: 0.5, long: 0.88 },
  fur: { rough: 0.85, bumps: 0.6, grain: 9, soft: [0.4, 0.34, 0.28], rim: 0.6, long: 0.8 },
  scales: { rough: 0.42, bumps: 1.3, grain: 6, soft: [0.2, 0.18, 0.15], rim: 0.45, cells: 1 },
  smooth: { rough: 0.3, bumps: 0, grain: 3, soft: [0.15, 0.15, 0.15], rim: 0.3 },
};

/**
 * The light of the scene on it, soft where day turns into shade, with a rim, and coloured at each point by
 * `paint`: glsl, `vec3 paint(vec3 p, vec3 n, vec3 c)`, where p is the place on the body at rest.
 */
function cover(uniforms, { colour, kind = "skin", paint = "", rim, long, thin, ...more }, fur) {
  const as = KINDS[kind];
  if (!as) throw new Error(`There is no kind "${kind}". Use ${Object.keys(KINDS)}.`);
  const { rough, bumps, grain, soft, folds = 0, cells = 0 } = { ...as, ...more };
  const material = new THREE.MeshStandardMaterial({
    color: colour,
    roughness: rough,
    side: thin ? THREE.DoubleSide : THREE.FrontSide,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNoise = uniforms.uNoise;
    shader.uniforms.uT = uniforms.uT;
    shader.uniforms.uSoft = { value: V(...soft) };
    shader.vertexShader = shader.vertexShader
      .replace(
        "void main() {",
        `attribute float open; attribute vec4 lie; varying vec3 vRest,vOut; varying float vOpen; varying vec4 vLie; varying float vShell;
        ${fur ? "attribute float shell;" : "const float shell=0.;"} uniform float uT;
        void main() { vRest=position; vOut=normal; vOpen=open; vLie=lie; vShell=shell;`,
      )
      .replace(
        "#include <begin_vertex>",
        `vec3 transformed=position+normal*lie.w*shell*(1.-.3*shell)+lie.xyz*lie.w*shell*shell*1.1;
        transformed+=lie.w*shell*shell*.18*sin(uT*2.3+position.yzx*3.);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "void main() {",
        `varying vec3 vRest,vOut; varying float vOpen,vShell; varying vec4 vLie; uniform sampler2D uNoise; uniform float uT;
        ${paint ? window.film.noise + NOISE_3D : ""}
        // The noise from three sides, so no seam is ever seen.
        vec4 around(vec3 p){ vec3 w=pow(abs(normalize(vOut)),vec3(4.)); w/=w.x+w.y+w.z;
          return texture2D(uNoise,p.zy)*w.x+texture2D(uNoise,p.xz+.37)*w.y+texture2D(uNoise,p.xy+.71)*w.z; }
        ${paint}
        void main() {
          vec3 q=vRest*${(grain * 0.25).toFixed(4)}; q-=vLie.xyz*dot(q,vLie.xyz)*${(long ?? as.long ?? 0).toFixed(3)};
          vec4 fine=around(q), big=around(vRest*.35);
          float strand=fine.g*.65+fine.r*.35;
          ${fur ? "if(vShell>0. && (vLie.w<.004 || fine.g*.8+fine.a*.35<mix(.38,.72,vShell))) discard;" : ""}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        ${paint ? "diffuseColor.rgb=paint(vRest,normalize(vOut),diffuseColor.rgb);" : ""}
        diffuseColor.rgb*=(.86+.28*big.r)*(${kind === "hair" || kind === "fur" ? ".55+.9*strand" : ".92+.16*fine.g"});
        ${cells ? "diffuseColor.rgb*=1.-.55*fine.b;" : ""}
        ${fur ? "diffuseColor.rgb*=mix(.62,1.12,vShell);" : ""}
        diffuseColor.rgb*=mix(vec3(.34,.27,.25),vec3(1.),vOpen);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        { vec3 px=dFdx(-vViewPosition), py=dFdy(-vViewPosition), a=cross(py,normal), b=cross(normal,px);
          float far=length(fwidth(q)), h=${cells ? "-fine.b" : "fine.g*.6+fine.r*.4"}, size=dot(px,a);
          h=h*clamp(1.-far*14.,0.,1.)*${bumps.toFixed(3)}*${(0.05 / grain).toFixed(5)}${folds ? `+(big.r+around(vRest*1.1).r)*${(folds * 0.05).toFixed(4)}` : ""};
          normal=normalize(abs(size)*normal-sign(size)*(dFdx(h)*a+dFdy(h)*b)); }`,
      )
      .replace(
        "#include <lights_physical_pars_fragment>",
        `uniform vec3 uSoft; ${THREE.ShaderChunk.lights_physical_pars_fragment}`
          // What shines keeps its own sum, or edges sparkle.
          .replace(
            "directSpecular += irradiance *",
            "directSpecular += dotNL * directLight.color *",
          )
          .replace(
            "vec3 irradiance = dotNL * directLight.color;",
            `vec3 wrap=clamp((dot(geometryNormal,directLight.direction)+uSoft)/(1.+uSoft),0.,1.);
          vec3 irradiance = wrap*wrap*(1.3-.3*wrap)*directLight.color;`,
          ),
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        { float thin=1.-abs(dot(normal,normalize(vViewPosition))); vec3 up=inverseTransformDirection(normal,viewMatrix);
          totalEmissiveRadiance+=(diffuseColor.rgb+.12)*${(rim ?? as.rim).toFixed(3)}*thin*thin*thin*clamp(up.y*.7+.5,0.,1.)*vOpen*2.; }`,
      );
  };
  // Two parts with other text must not share one program.
  material.customProgramCacheKey = () => JSON.stringify([kind, paint, more, long, rim, !!fur]);
  return material;
}

/** What it stands on is darker below it: each limb throws its own soft shadow, along the light. */
function shadowOf(casts, floor) {
  const from = { value: casts.map(() => new THREE.Vector4()) };
  const to = { value: casts.map(() => new THREE.Vector4()) };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { uFrom: from, uTo: to, uDark: { value: 0.72 } },
      ...{ transparent: true, depthWrite: false },
      vertexShader:
        "varying vec3 vAt; void main(){ vec4 w=modelMatrix*vec4(position,1.); vAt=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }",
      fragmentShader: `varying vec3 vAt; uniform vec4 uFrom[${casts.length}],uTo[${casts.length}]; uniform float uDark;
      void main(){ float light=1.;
        for(int i=0;i<${casts.length};i++){ vec4 a=uFrom[i], b=uTo[i]; vec2 d=b.xy-a.xy, p=vAt.xz-a.xy;
          float h=clamp(dot(p,d)/(dot(d,d)+1e-6),0.,1.), r=abs(mix(a.z,b.z,h)), up=max(0.,mix(a.w,b.w,h)), soft=r*.5+up*.22+.01;
          light*=1.-.85*smoothstep(r+soft,r-soft,length(p-d*h))*r/(r+up*.1); }
        gl_FragColor=vec4(.02,.015,.03,(1.-light)*uDark); }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.position.y = floor + 0.004;
  return { mesh, from: from.value, to: to.value };
}

/**
 * bones: { name: [parent, x, y, z] }, the joints at rest. parts: { name: { colour, kind, paint, fur, shapes } }.
 * A shape is { on, from, to, r: [from, to], melt, flat, cut }; a name instead of a place is the joint of that bone.
 * What ends in L is made on the other side too, with R.
 */
export function body(
  uniforms,
  scene,
  { bones: given, parts, detail = 0.035, floor = 0, sun = [0.4, 1, 0.5] },
) {
  const joints = {};
  for (const [name, [parent, ...at]] of Object.entries(given)) {
    if (parent && !given[parent])
      throw new Error(`body: the bone ${name} hangs on ${parent}, which is not there.`);
    joints[name] = { parent, at };
  }
  for (const [name, { parent, at }] of Object.entries(joints))
    if (isLeft(name))
      joints[other(name)] ??= {
        parent: parent && (isLeft(parent) ? other(parent) : parent),
        at: across(at),
      };
  // A bone comes after its parent.
  const names = [];
  const put = (name) => {
    if (names.includes(name)) return;
    if (joints[name].parent) put(joints[name].parent);
    names.push(name);
  };
  Object.keys(joints).forEach(put);
  const number = Object.fromEntries(names.map((name, i) => [name, i]));
  const parentOf = names.map((name) => number[joints[name].parent] ?? -1);
  const isNear = (a, b) => a === b || parentOf[a] === b || parentOf[b] === a;

  const group = new THREE.Group();
  const bones = names.map(() => new THREE.Bone());
  const bone = Object.fromEntries(names.map((name, i) => [name, bones[i]]));
  const rest = Object.fromEntries(names.map((name) => [name, V(...joints[name].at)]));
  names.forEach((name, i) => {
    const { parent } = joints[name];
    bones[i].rotation.order = "YXZ";
    bones[i].userData.rest = parent ? rest[name].clone().sub(rest[parent]) : rest[name].clone();
    bones[i].position.copy(bones[i].userData.rest);
    (parent ? bone[parent] : group).add(bones[i]);
  });
  group.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);

  const place = (what, shape) => {
    if (Array.isArray(what)) return what;
    if (!joints[what])
      throw new Error(
        `body: a shape names the bone ${what}, which is not there: ${JSON.stringify(shape)}`,
      );
    return joints[what].at;
  };
  const casts = [];
  const meshes = {};
  const fields = [];
  for (const [name, { shapes, fur, lie, detail: fine, ...look }] of Object.entries(parts)) {
    const list = [];
    for (const shape of shapes) {
      const { on, from = on, to = from, r, melt, flat = [1, 1, 1], cut = false, both } = shape;
      if (number[on] === undefined)
        throw new Error(`body: a shape hangs on ${on}, which is no bone.`);
      const [ra, rb = ra] = [r].flat();
      const add = (on, a, b) => {
        const d = b.map((v, i) => (v - a[i]) / flat[i]);
        const far = Math.max(ra, rb) * Math.max(...flat);
        const small = Math.min(ra, rb) * Math.min(...flat);
        list.push({
          ...{ bone: number[on], a, b, ra, rb, flat, cut, small, thin: Math.min(...flat) },
          ...{ dx: d[0], dy: d[1], dz: d[2], length2: d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1 },
          melt: melt ?? Math.max(ra, rb) * 0.6,
          low: a.map((v, i) => Math.min(v, b[i]) - far),
          high: a.map((v, i) => Math.max(v, b[i]) + far),
        });
      };
      const [a, b] = [place(from, shape), place(to, shape)];
      add(on, a, b);
      if (isLeft(on) || both) add(isLeft(on) ? other(on) : on, across(a), across(b));
    }
    fields.push(fieldOf(list).field);
    const net = grow(list, fine ?? detail, isNear);
    const count = net.open.length;
    const geometry = fur ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
    const hairs = new Float32Array(count * 4);
    const [n, way] = [V(), V()];
    for (let i = 0; i < count; i++) {
      const p = net.position.slice(i * 3, i * 3 + 3);
      n.fromArray(net.normal, i * 3);
      way.set(...(lie?.(p) ?? [0, -1, -0.4])).addScaledVector(n, -way.dot(n));
      if (way.lengthSq() > 1e-6) way.normalize();
      hairs.set([way.x, way.y, way.z, typeof fur === "function" ? fur(p) : (fur ?? 0)], i * 4);
    }
    const attribute = (key, array, size) =>
      geometry.setAttribute(key, new THREE.BufferAttribute(Float32Array.from(array), size));
    attribute("position", net.position, 3);
    attribute("normal", net.normal, 3);
    attribute("open", net.open, 1);
    attribute("lie", hairs, 4);
    attribute("skinWeight", net.skinWeight, 4);
    geometry.setAttribute(
      "skinIndex",
      new THREE.BufferAttribute(Uint16Array.from(net.skinIndex), 4),
    );
    geometry.setIndex(net.index);
    if (fur) {
      const LAYERS = 5; // the outer hairs first, then the skin: what they hide is not worked out again
      const shells = Float32Array.from({ length: LAYERS + 1 }, (_, i) => 1 - i / LAYERS);
      geometry.setAttribute("shell", new THREE.InstancedBufferAttribute(shells, 1));
      geometry.instanceCount = LAYERS + 1;
    }
    const mesh = new THREE.SkinnedMesh(geometry, cover(uniforms, look, !!fur));
    mesh.frustumCulled = false;
    mesh.bind(skeleton, new THREE.Matrix4());
    group.add(mesh);
    meshes[name] = mesh;
    casts.push(...list.filter((o) => !o.cut));
  }
  scene.add(group);

  // The thickest shapes throw the shadow. More would make the ground slow.
  casts.sort(
    (p, q) =>
      Math.hypot(q.dx, q.dy, q.dz) * q.rb +
      q.ra ** 2 -
      Math.hypot(p.dx, p.dy, p.dz) * p.rb -
      p.ra ** 2,
  );
  casts.splice(26);
  const shadow = shadowOf(casts, floor);
  if (floor !== null) scene.add(shadow.mesh);
  const light = V(...sun).normalize();

  const [A, B, C, X] = [V(), V(), V(), V()];
  const turned = new THREE.Quaternion();
  const world = (name) => {
    const b = bone[name];
    if (!b) throw new Error(`body: there is no bone ${name}. There are: ${names.join(", ")}`);
    b.updateWorldMatrix(true, false);
    return b;
  };
  /** Which way a bone lies, as a turn: along it, and the side to which its joint bends. */
  const frame = (along, bend) => {
    const y = along.clone().normalize();
    const x = V().crossVectors(y, bend).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(x, y, V().crossVectors(x, y)),
    );
  };
  /** A place of the body at rest, on this bone, as it is now. */
  const at = (name, p = joints[name]?.at) =>
    V(...p)
      .sub(rest[name] ?? V())
      .applyMatrix4(world(name).matrixWorld);

  const webs = [];
  const woven = new Set();
  /**
   * Skin stretched between fingers of bones: a wing, a fin, a webbed foot, a cape. Each chain is a list of bones from the
   * root to the tip; [bone, x, y, z] is a place on a bone at rest. `sag` lets it hang, `edge` cuts its rim in between.
   */
  const oneWeb = (chains, { sag = 0.12, edge = 0.25, ...look }) => {
    const [N, M] = [16, 8];
    const count = (chains.length - 1) * (N + 1) * (M + 1);
    const geometry = new THREE.BufferGeometry();
    const attribute = (key, size, value) =>
      geometry.setAttribute(
        key,
        new THREE.BufferAttribute(new Float32Array(count * size).fill(value), size),
      );
    const [position] = [
      attribute("position", 3, 0),
      attribute("open", 1, 1),
      attribute("lie", 4, 0),
      attribute("normal", 3, 0),
    ].map((g) => g.attributes.position);
    const index = [];
    for (let c = 0; c < chains.length - 1; c++)
      for (let j = 0; j < N; j++)
        for (let k = 0; k < M; k++) {
          const a = (c * (N + 1) + j) * (M + 1) + k;
          index.push(a, a + M + 1, a + 1, a + 1, a + M + 1, a + M + 2);
        }
    geometry.setIndex(index);
    const mesh = new THREE.Mesh(
      geometry,
      cover(uniforms, { kind: "hide", bumps: 0.3, ...look, thin: true }),
    );
    mesh.frustumCulled = false;
    group.add(mesh);
    const back = new THREE.Matrix4();
    const settle = () => {
      back.copy(group.matrixWorld).invert();
      const lines = chains.map((chain) => {
        const points = chain.map((p) =>
          (Array.isArray(p) ? at(p[0], p.slice(1)) : at(p)).applyMatrix4(back),
        );
        const far = points.map((p, i) => (i ? p.distanceTo(points[i - 1]) : 0));
        for (let i = 1; i < far.length; i++) far[i] += far[i - 1];
        return (s) => {
          const x = s * far.at(-1);
          const i = Math.max(
            1,
            far.findIndex((v) => v >= x - 1e-9),
          );
          return points[i - 1]
            .clone()
            .lerp(points[i], clamp01((x - far[i - 1]) / (far[i] - far[i - 1] || 1)));
        };
      });
      let n = 0;
      for (let c = 0; c < lines.length - 1; c++) {
        const [p, q] = [lines[c], lines[c + 1]];
        for (let j = 0; j <= N; j++)
          for (let k = 0; k <= M; k++) {
            const f = k / M;
            const s = (j / N) * (1 - edge * 4 * f * (1 - f));
            const [a, b] = [p(s), q(s)];
            const o = a.clone().lerp(b, f);
            o.y -=
              sag *
              a.distanceTo(b) *
              4 *
              f *
              (1 - f) *
              Math.sin(Math.PI * Math.min(1, s * 0.85 + 0.1));
            position.setXYZ(n++, o.x, o.y, o.z);
          }
      }
      position.needsUpdate = true;
      geometry.computeVertexNormals();
    };
    webs.push(settle);
    return mesh;
  };
  /** As with shapes, what ends in L is made on the other side too. The answer is the list of what was made. */
  const web = (chains, options) => {
    const there = (p) =>
      Array.isArray(p)
        ? [isLeft(p[0]) ? other(p[0]) : p[0], ...across(p.slice(1))]
        : isLeft(p)
          ? other(p)
          : p;
    const sides = [chains, chains.map((chain) => chain.map(there))].filter((c) => {
      const key = JSON.stringify(c);
      return !woven.has(key) && woven.add(key);
    });
    return sides.map((c) => oneWeb(c, options));
  };

  return {
    group,
    web,
    bones: bone,
    meshes,
    at,
    /** Puts a thing on a bone, where it is on the body at rest: an eye, a hat, a pen. */
    on(name, thing, p = joints[name]?.at, size) {
      world(name).add(thing);
      thing.position.set(...p).sub(rest[name]);
      if (size) thing.scale.setScalar(size);
      return thing;
    },
    /** The place of the skin at rest that one sees from the front, or from another side. Eyes, mouths, and buttons go there. */
    front(x, y, from = [0, 0, 1]) {
      const [a, b, c] = V(...from).normalize();
      const reach =
        Math.max(
          ...casts.flatMap((o) => o.high.map(Math.abs)),
          ...casts.flatMap((o) => o.low.map(Math.abs)),
        ) * 2;
      for (let far = reach; far > -reach; ) {
        const p = [x + a * far, y + b * far, c * far];
        const d = Math.min(...fields.map((field) => field(...p)));
        if (d < detail * 0.02) return p;
        far -= Math.max(Math.min(d, reach) * 0.7, detail * 0.02);
      }
      throw new Error(`body: there is no skin at ${x}, ${y}.`);
    },
    /** Forgets the last picture. `film.space` calls it before each one. */
    rest() {
      for (const b of bones) {
        b.position.copy(b.userData.rest);
        b.quaternion.identity();
        b.scale.setScalar(1);
      }
    },
    /** Lays the two bones above `name` so that `name` is at a place in the world, with the joint between them towards `bend`. */
    reach(name, target, { bend = [0, 0, 1], level = false } = {}) {
      const end = world(name);
      const lower = end.parent;
      const upper = lower.parent;
      const [low, up] = [lower, upper].map((b) => names[bones.indexOf(b)]);
      if (!joints[up]) throw new Error(`body: ${name} needs two bones above it to reach.`);
      const size = group.getWorldScale(X).x;
      const l1 = rest[up].distanceTo(rest[low]) * size;
      const l2 = rest[low].distanceTo(rest[name]) * size;
      const from = A.setFromMatrixPosition(upper.matrixWorld).clone();
      const line = B.set(...(target.toArray?.() ?? target))
        .sub(from)
        .clone();
      const far = Math.min(Math.max(line.length(), Math.abs(l1 - l2) * 1.02), (l1 + l2) * 0.9995);
      line.normalize();
      const groupTurn = group.getWorldQuaternion(new THREE.Quaternion());
      const bendRest = V(...bend).normalize();
      const bendNow = bendRest.clone().applyQuaternion(groupTurn);
      const side = bendNow.clone().addScaledVector(line, -bendNow.dot(line)).normalize();
      const a = (l1 * l1 - l2 * l2 + far * far) / (2 * far);
      const middle = from
        .clone()
        .addScaledVector(line, a)
        .addScaledVector(side, Math.sqrt(Math.max(0, l1 * l1 - a * a)));
      const tip = from.clone().addScaledVector(line, far);
      const lay = (b, first, last, to) => {
        const now = frame(to, bendNow).multiply(
          frame(C.subVectors(last, first), bendRest).invert(),
        );
        b.parent.getWorldQuaternion(turned);
        b.quaternion.copy(turned.invert().multiply(now));
        b.updateWorldMatrix(true, false);
      };
      const own = end.quaternion.clone();
      lay(upper, rest[up], rest[low], middle.clone().sub(from));
      lay(lower, rest[low], rest[name], tip.clone().sub(middle));
      if (level) {
        lower.getWorldQuaternion(turned);
        end.quaternion.copy(turned.invert().multiply(groupTurn).multiply(own));
      }
    },
    /** Moves the shadow under it. `film.space` calls it after each picture is set. */
    settle() {
      group.updateMatrixWorld(true);
      for (const one of webs) one();
      if (floor === null) return;
      const size = group.getWorldScale(X).x;
      const [low, high] = [V(1e9, 0, 1e9), V(-1e9, 0, -1e9)];
      casts.forEach((o, i) => {
        for (const [p, r, to] of [
          [o.a, o.ra, shadow.from[i]],
          [o.b, o.rb, shadow.to[i]],
        ]) {
          A.set(...p)
            .sub(rest[names[o.bone]])
            .applyMatrix4(bones[o.bone].matrixWorld);
          const wide = r * o.flat[0] * size;
          const up = Math.max(0, A.y - floor);
          to.set(
            A.x - (light.x / light.y) * up,
            A.z - (light.z / light.y) * up,
            wide,
            Math.max(0, up - wide),
          );
          const room = wide * 2 + up * 0.5;
          low.min(B.set(to.x - room, 0, to.y - room));
          high.max(B.set(to.x + room, 0, to.y + room));
        }
      });
      shadow.mesh.position.set((low.x + high.x) / 2, floor + 0.004, (low.z + high.z) / 2);
      shadow.mesh.scale.set(high.x - low.x, 1, high.z - low.z);
    },
  };
}

/**
 * Where a foot is when the body has gone so far: `along` on the way, `up` 0 to 1, `roll` -1 (toes down, pushing off)
 * to 1 (heel first). While it stands it does not move, so it never slips, also when the walk gets slower or stops.
 */
export function step(gone, stride, offset = 0, planted = 0.62) {
  const round = gone / stride - offset;
  const nth = Math.floor(round);
  const p = round - nth;
  const stand = (n) => (n + planted / 2 + offset) * stride;
  if (p < planted)
    return {
      along: stand(nth),
      up: 0,
      roll: -smooth(planted * 0.6, planted, p) + smooth(0.12, 0, p),
    };
  const f = (p - planted) / (1 - planted);
  return {
    along: mix(stand(nth), stand(nth + 1), f * f * (3 - 2 * f)),
    up: Math.sin(Math.PI * f ** 0.8),
    roll: mix(-1, 1, smooth(0, 0.85, f)),
  };
}

/**
 * A soft way through many places: `through([[second, x, y, z], …])` gives a function of t that answers [x, y, z]. It never
 * stops at a place in between, as `film.keys` does, and never swings past the highest or lowest one.
 */
export function through(keys) {
  const last = keys.length - 1;
  const slope = (i, c) => (keys[i + 1][c] - keys[i][c]) / (keys[i + 1][0] - keys[i][0]);
  const lean = keys.map((key, i) =>
    key.map((_, c) => {
      if (!c || !i || i === last) return 0;
      const [before, after] = [slope(i - 1, c), slope(i, c)];
      return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
    }),
  );
  return (t) => {
    const next = keys.findIndex(([at]) => at > t);
    if (next < 1) return keys[next ? last : 0].slice(1);
    const [from, to] = [keys[next - 1], keys[next]];
    const h = to[0] - from[0];
    const u = (t - from[0]) / h;
    return from
      .map((a, c) => {
        const [m, n] = [lean[next - 1][c] * h, lean[next][c] * h];
        return a + u * (m + u * (3 * (to[c] - a) - 2 * m - n + u * (2 * (a - to[c]) + m + n)));
      })
      .slice(1);
  };
}

/** The elbow or knee of a flat drawing, between two places. It points towards the place `to`: an elbow down and outwards. */
export function elbow([x, y], [u, v], first, second, to = [x, y + 1e4]) {
  const line = Math.hypot(u - x, v - y) || 1e-6;
  const far = Math.min(Math.max(line, Math.abs(first - second)), first + second);
  const a = (first * first - second * second + far * far) / (2 * far || 1);
  const [dx, dy] = [(u - x) / line, (v - y) / line];
  const side = Math.sign(dx * (to[1] - y) - dy * (to[0] - x)) || 1;
  const h = side * Math.sqrt(Math.max(0, first * first - a * a));
  return [x + dx * a - dy * h, y + dy * a + dx * h];
}

/**
 * The outline of a flat arm, leg, neck, tail, or finger, for `d` of an SVG path: soft through the places `[x, y, r]`, and
 * at each as thick as its r says. `more` makes all of it thicker: drawn first in a darker colour, that is its line.
 */
export function outline(places, more = 0) {
  const at = (i) => places[Math.max(0, Math.min(places.length - 1, i))];
  const points = [];
  for (let i = 0; i < places.length - 1; i++)
    for (let k = i ? 1 : 0; k <= 12; k++) {
      const u = k / 12;
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      // Half as much swing as usual: an elbow stays an elbow.
      points.push(
        b.map((v, n) => {
          const [m, q] = n === 2 ? [0, 0] : [(c[n] - a[n]) * 0.25, (d[n] - v) * 0.25];
          return v + u * (m + u * (3 * (c[n] - v) - 2 * m - q + u * (2 * (v - c[n]) + m + q)));
        }),
      );
    }
  const sides = [[], []];
  const angle = (i) => {
    const [p, q] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]];
    return Math.atan2(q[1] - p[1], q[0] - p[0]);
  };
  const show = (x, y) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  points.forEach(([x, y, r], i) => {
    const w = r + more;
    const [c, s] = [Math.cos(angle(i)) * w, Math.sin(angle(i)) * w];
    sides[0].push(show(x + s, y - c));
    sides[1].unshift(show(x - s, y + c));
  });
  const round = (r) => `A${(r + more).toFixed(1)} ${(r + more).toFixed(1)} 0 0 1 `;
  // Where it bends, the outside is round, as an elbow is.
  const join = (side, first) =>
    side
      .map((p, i) => {
        if (!i) return p;
        const [a, b] = first ? [i - 1, i] : [side.length - 1 - i, side.length - i];
        const turn = Math.atan2(Math.sin(angle(b) - angle(a)), Math.cos(angle(b) - angle(a)));
        return (first ? turn : -turn) > 0.1 ? round(points[a][2]) + p : `L${p}`;
      })
      .join("");
  return `M${join(sides[0], true)}${round(points.at(-1)[2])}${join(sides[1], false)}${round(points[0][2])}${sides[0][0]}Z`;
}

/** How open a mouth is while the words of the shot are said, 0 to 1, and how `wide`. Without words, it chats from `from` on. */
export function talk(t, from = 0) {
  const { words } = window.film;
  const said = words.length
    ? words
    : Array.from({ length: 60 }, (_, i) => ({
        from: from + i * 0.42,
        text: "abcde".slice(0, 2 + ((i * 7) % 4)),
      }));
  const n = said.findLastIndex((w) => w.from <= t + 0.04);
  if (n < 0) return { open: 0, wide: 0 };
  const parts = Math.max(1, Math.round(said[n].text.length / 3.2));
  const long = Math.min((said[n + 1]?.from ?? said[n].from + 0.5) - said[n].from, parts * 0.24);
  const at = (t + 0.04 - said[n].from) / long;
  if (at > 1) return { open: 0, wide: 0 };
  const which = Math.floor(at * parts);
  const chance = seeded(n * 31 + which)();
  return {
    open: Math.sin(Math.PI * ((at * parts) % 1)) ** 0.8 * (0.45 + 0.55 * chance),
    wide: seeded(n * 17 + which)() * 2 - 1,
  };
}

/** Drawn as if it lay a little nearer to us, so that the skin of a round face does not cover an open mouth. */
const NEARER = `{ vec4 v=modelViewMatrix*vec4(position,1.); v.z+=length(modelMatrix[0].xyz)*.2; v=projectionMatrix*v;
  gl_Position.z=v.z/v.w*gl_Position.w; }`;

/**
 * A mouth with lips, teeth, and tongue, `size` 1 wide, that looks along +z. `set(open, wide, smile)`: open 0 to 1,
 * wide -1 (as in "oo") to 1 (as in "ee"), smile -1 to 1. Sink it a little into the face. The chin has a bone of its own.
 */
export function mouth({ lip = "#b8584e", thick = 0.09, teeth = "#f3ece0", round = 0.35 } = {}) {
  const group = new THREE.Group();
  const [N, K] = [48, 10];
  const lips = new THREE.PlaneGeometry(1, 1, N, K);
  const inside = new THREE.PlaneGeometry(1, 1, N / 2, 12);
  const state = { value: new THREE.Vector3() };
  const skin = new THREE.MeshStandardMaterial({
    color: lip,
    roughness: 0.42,
    side: THREE.DoubleSide,
  });
  skin.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      `#include <project_vertex>\n${NEARER}`,
    );
  };
  const dark = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTeeth: { value: new THREE.Color(teeth) }, uState: state },
    vertexShader: `varying vec2 vAt; varying vec2 vUv; void main(){ vUv=uv; vAt=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); ${NEARER} }`,
    fragmentShader: `varying vec2 vAt,vUv; uniform vec3 uTeeth,uState; void main(){
      float h=uState.x, y=(1.-vUv.y)*h; // how far below the upper lip
      vec3 c=mix(vec3(.10,.012,.018),vec3(.30,.05,.055),smoothstep(.55,1.,vUv.y));
      float tongue=smoothstep(.02,-.05,length((vec2(vAt.x,(vUv.y*h-.02)*1.3))/vec2(1.,1.))-.17)*smoothstep(.10,.22,h);
      c=mix(c,vec3(.62,.17,.18)*(.6+vUv.y),tongue);
      float row=smoothstep(.095,.08,y+vAt.x*vAt.x*.25)*smoothstep(.03,.10,h);
      c=mix(c,uTeeth*(.62+.4*smoothstep(0.,.07,y))*(1.-.6*smoothstep(.2,.42,abs(vAt.x))),row);
      c*=mix(.35,1.,smoothstep(0.,.05,y)); gl_FragColor=vec4(c,1.); }`,
  });
  const meshes = [new THREE.Mesh(inside, dark), new THREE.Mesh(lips, skin)];
  for (const m of meshes) m.frustumCulled = false;
  group.add(...meshes);
  /** The line of a lip from corner to corner, x -1 to 1. */
  const line = (x, upper, open, wide, smile) => {
    const half = 0.5 * (1 + 0.16 * wide - 0.12 * open + 0.1 * smile);
    const curve = smile * 0.16 * (x * x - 0.45);
    const gap = (1 - x * x) ** 0.7 * open * 0.42;
    const bow = upper ? 0.02 * Math.cos(x * 7) * (1 - x * x) : 0;
    const px = x * half;
    return [px, curve + bow + (upper ? gap * 0.28 : -gap * 0.72), -px * px * 4 * round * 0.35];
  };
  group.set = (open = 0, wide = 0, smile = 0) => {
    open = clamp01(open);
    state.value.set(open * 0.42, wide, smile);
    // The lips go around as one ring: along the upper one, and back along the lower one.
    const p = lips.attributes.position;
    for (let i = 0; i <= N; i++) {
      const upper = i <= N / 2;
      const x = upper ? -1 + (4 * i) / N : 3 - (4 * i) / N;
      const [a, b, c] = line(x, upper, open, wide, smile);
      const full = thick * (upper ? 0.8 : 1.05) * (0.25 + 0.75 * (1 - x * x) ** 0.6);
      for (let k = 0; k <= K; k++) {
        const angle = (k / K) * Math.PI * 2;
        const away = (Math.cos(angle) * 0.5 + 0.5) * full * 1.5 - full * 0.25;
        p.setXYZ(k * (N + 1) + i, a, b + (upper ? away : -away), c + Math.sin(angle) * full * 0.6);
      }
    }
    p.needsUpdate = true;
    lips.computeVertexNormals();
    const q = inside.attributes.position;
    const [n, m] = [N / 2, 12];
    for (let i = 0; i <= n; i++) {
      const x = -1 + (2 * i) / n;
      const [top, bottom] = [line(x, true, open, wide, smile), line(x, false, open, wide, smile)];
      for (let k = 0; k <= m; k++)
        q.setXYZ(k * (n + 1) + i, top[0], mix(top[1], bottom[1], k / m), top[2] - 0.015);
    }
    q.needsUpdate = true;
  };
  group.set();
  return group;
}
