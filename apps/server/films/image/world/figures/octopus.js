import * as THREE from "three";
import { clamp01, mix, seeded, smooth } from "../seeded.js";
import { WATER } from "../water.js";

// An octopus whose whole shape is calculated from t. Its own axis is y: head and mantle up, arms down. It looks along +z.
const ARMS = 8,
  STEPS = 60,
  SIDES = 18,
  HU = 72,
  HV = 60,
  WEB_F = 12,
  WEB_S = 16,
  LEN = 4.3,
  CUPS = 30;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export const SKIN = /* glsl */ `
varying vec3 vN,vW; varying vec2 vP; varying float vTone,vD,vSY,vAo;
uniform sampler2D uNoise; uniform vec3 uHeart[3]; uniform float uGlow[3]; uniform float uT,uFog;
${WATER}
vec3 skin(vec3 N, float wet){
  vec3 ray=normalize(vW-cameraPosition), E=-ray;
  vec4 a=texture2D(uNoise,vP), b=texture2D(uNoise,vP*2.+.31);
  float e=.012; float h=b.r*.6+b.g*.4;
  float hx=texture2D(uNoise,vP*2.+.31+vec2(e,0.)).r-b.r, hy=texture2D(uNoise,vP*2.+.31+vec2(0.,e)).r-b.r;
  vec3 T=normalize(cross(N,vec3(.02,1.,.03))), B=cross(T,N);
  N=normalize(N+(T*hx+B*hy)*1.5*(1.-vTone));
  float nv=clamp(dot(N,E),0.,1.);
  vec3 coral=vec3(.96,.135,.062), light=vec3(1.,.36,.21), deep=vec3(.45,.020,.028);
  vec3 c=mix(coral,light,smoothstep(.45,.75,a.r)*.42);
  c=mix(c,deep,smoothstep(.55,.92,b.a)*(.18+.55*smoothstep(.35,.7,a.g))*(1.-vTone));          // dark spots, as real skin has
  c=mix(c,light*1.05,vTone);
  vec3 L=normalize(vec3(.30,1.,.06));
  float wrap=clamp((dot(N,L)+.45)/1.45,0.,1.); wrap*=wrap*(1.4-.4*wrap);
  vec3 amb=mix(vec3(.020,.050,.080),vec3(.10,.26,.29),N.y*.5+.5);
  vec3 col=c*(vec3(1.10,1.04,.92)*wrap*.80+amb*.95+vec3(.125,.046,.036))*vAo;
  col+=c*vec3(1.,.24,.14)*pow(1.-nv,2.2)*.42;                     // light that went through the thin edge
  vec2 q=vW.xz*.16+vW.y*vec2(.05,.03);
  float ca=texture2D(uNoise,q+vec2(uT*.012,uT*.007)).b*texture2D(uNoise,q*1.23-vec2(uT*.010,uT*.013)+.4).b;
  col+=c*vec3(.75,1.25,1.2)*ca*1.25*smoothstep(.05,.85,N.y);      // moving net of light from the surface
  col+=vec3(.16,.62,.68)*pow(1.-nv,3.5)*(.30+.70*clamp(N.y*.6+.5,0.,1.))*.62;
  float s=max(dot(N,normalize(L+E)),0.); col+=vec3(.75,.95,1.)*(pow(s,60.)*.30+pow(s,10.)*.03)*wet*(.45+h);
  for(int i=0;i<3;i++){ vec3 o=uHeart[i]-cameraPosition; float l=length(o-ray*dot(o,ray));
    col+=(vec3(1.,.075,.13)*exp(-l*l*8.)*1.15+vec3(1.,.13,.06)*exp(-l*l*2.2)*.50)*uGlow[i]*smoothstep(1.7,.6,length(vW-uHeart[i])); }
  return inWater(col,max(vD-uFog,0.),vSY,.105);
}`;
const VERT = /* glsl */ `varying vec3 vN,vW; varying vec2 vP; varying float vTone,vD,vSY,vAo; attribute float tone,ao;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=mat3(modelMatrix)*normal; vP=uv; vTone=tone; vAo=ao;
 vec4 v=viewMatrix*w; vD=-v.z; gl_Position=projectionMatrix*v; vSY=gl_Position.y/gl_Position.w*.5+.5; }`;

const full = (g, tone) => {
  for (const [k, v] of [
    ["tone", tone],
    ["ao", 1],
  ])
    g.setAttribute(
      k,
      new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1),
    );
};
function sheet(nu, nv, closed) {
  // a net of points: index and room for its numbers
  const g = new THREE.BufferGeometry(),
    n = nu * nv,
    ix = [];
  for (let j = 0; j < nv - 1; j++)
    for (let i = 0; i < (closed ? nu : nu - 1); i++) {
      const a = j * nu + i,
        b = j * nu + ((i + 1) % nu);
      ix.push(a, a + nu, b, b, a + nu, b + nu);
    }
  g.setIndex(ix);
  for (const [k, s] of [
    ["position", 3],
    ["normal", 3],
    ["uv", 2],
    ["tone", 1],
    ["ao", 1],
  ])
    g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * s), s));
  return g;
}
function netNormals(g, nu, nv, closed, flip = 1, seam = false) {
  const p = g.attributes.position.array,
    n = g.attributes.normal.array;
  const at = (i, j, k) => p[(j * nu + i) * 3 + k];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const i0 = seam ? (i ? i - 1 : nu - 2) : closed ? (i + nu - 1) % nu : Math.max(0, i - 1),
        i1 = seam ? (i < nu - 1 ? i + 1 : 1) : closed ? (i + 1) % nu : Math.min(nu - 1, i + 1);
      const j0 = Math.max(0, j - 1),
        j1 = Math.min(nv - 1, j + 1);
      const a = [0, 1, 2].map((k) => at(i1, j, k) - at(i0, j, k)),
        b = [0, 1, 2].map((k) => at(i, j1, k) - at(i, j0, k));
      const x = a[1] * b[2] - a[2] * b[1],
        y = a[2] * b[0] - a[0] * b[2],
        z = a[0] * b[1] - a[1] * b[0];
      const l = (Math.hypot(x, y, z) || 1) * flip;
      n.set([x / l, y / l, z / l], (j * nu + i) * 3);
    }
}
const heartShape = () => {
  // a plump heart: a ball pushed into the form everyone reads as "heart"
  const g = new THREE.SphereGeometry(1, 40, 28),
    p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const ax = Math.abs(x);
    y = y * (y > 0 ? 0.92 : 1.12) + ax * (1.05 - ax * 0.45) * 0.92 - 0.34;
    x *= 1.0 - 0.1 * y;
    z *= 0.62 * (1 - 0.25 * ax);
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
};
// Mantle outline: [height, radius]
const OUT = [
  [-0.5, 0.6],
  [-0.3, 0.64],
  [-0.08, 0.7],
  [0.18, 0.76],
  [0.46, 0.76],
  [0.72, 0.76],
  [1.0, 0.9],
  [1.34, 1.06],
  [1.7, 1.08],
  [2.02, 0.93],
  [2.26, 0.66],
  [2.4, 0.36],
  [2.45, 0],
];
const outline = new THREE.CatmullRomCurve3(
  OUT.map(([y, r]) => V(r, y, 0)),
  false,
  "centripetal",
).getPoints(HV - 1);

/** jets: seconds at which it pushes water out. uniforms must hold uNoise, uT, uFog. */
export function makeOctopus(uniforms, { jets = [] } = {}) {
  const group = new THREE.Group(),
    body = new THREE.Group();
  group.add(body);
  const u = { ...uniforms, uHeart: { value: [V(), V(), V()] }, uGlow: { value: [0, 0, 0] } };
  const skin = (extra = {}) =>
    new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: VERT,
      side: THREE.DoubleSide,
      fragmentShader: `${SKIN} void main(){ vec3 N=normalize(vN); if(dot(N,cameraPosition-vW)<0.) N=-N; gl_FragColor=vec4(skin(N,1.),1.); }`,
      ...extra,
    });
  const add = (g, m) => {
    const o = new THREE.Mesh(g, m);
    o.frustumCulled = false;
    body.add(o);
    return o;
  };
  const mat = skin(),
    head = sheet(HU + 1, HV, false);
  add(head, mat);
  const arms = Array.from({ length: ARMS }, () => {
    const g = sheet(SIDES + 1, STEPS, false);
    add(g, mat);
    return g;
  });
  const webs = Array.from({ length: ARMS }, () => {
    const g = sheet(WEB_F, WEB_S, false);
    add(g, mat);
    return g;
  });
  const cupG = new THREE.LatheGeometry(
    [
      [0.0, 0.1],
      [0.45, 0.12],
      [0.62, 0.42],
      [0.86, 0.5],
      [1, 0.3],
      [0.95, -0.2],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    12,
  );
  full(cupG, 1);
  const cups = new THREE.InstancedMesh(
    cupG,
    skin({
      vertexShader: VERT.replace("modelMatrix*vec4", "modelMatrix*instanceMatrix*vec4").replace(
        "mat3(modelMatrix)*normal",
        "mat3(modelMatrix)*mat3(instanceMatrix)*normal",
      ),
    }),
    ARMS * CUPS * 2,
  );
  cups.frustumCulled = false;
  body.add(cups);

  // Eyes: gold, with the lying pupil of an octopus and a spark of light.
  const eyeM = new THREE.ShaderMaterial({
    uniforms: { ...u, uLid: { value: 0 } },
    vertexShader: "varying vec3 vL;" + VERT.replace("void main(){", "void main(){ vL=position;"),
    fragmentShader: `varying vec3 vL; uniform float uLid; ${SKIN} void main(){ vec3 N=normalize(vN),E=normalize(cameraPosition-vW);
      vec3 l=normalize(vL); float r=length(l.xy); float open=1.-uLid;
      vec3 c=mix(vec3(1.,.62,.16),vec3(.80,.22,.03),smoothstep(.15,.74,r)); c*=.75+.5*texture2D(uNoise,vec2(atan(l.y,l.x)*.6,r*.15)).g;
      c=mix(c,vec3(.10,.012,.012),smoothstep(.72,.80,r));
      vec2 q=vec2(max(abs(l.x)-.27,0.),l.y*1.12); float pu=smoothstep(.29,.25,length(q)); c=mix(c,vec3(.004,.004,.010),pu);
      float wrap=clamp((dot(N,normalize(vec3(.3,1.,.42)))+.7)/1.7,0.,1.); c*=.35+1.05*wrap;
      c+=vec3(.25,.8,.85)*pow(1.-max(dot(N,E),0.),3.)*.12;
      c+=vec3(1.15,1.25,1.25)*smoothstep(.17,.12,length(l.xy-vec2(.20,.33)))+vec3(.35,.5,.5)*smoothstep(.12,.06,length(l.xy-vec2(-.24,-.26)));
      float lid=mix(.80,-.80,uLid)-l.x*l.x*.30;
      if(l.y>lid||l.y<-.80-l.x*l.x*-.12) c=skin(N,1.)*(.62+.38*smoothstep(0.,.16,abs(l.y-lid))); else c=inWater(c,max(vD-uFog,0.),vSY,.105);
      gl_FragColor=vec4(c,1.); }`,
  });
  const eyeG = new THREE.SphereGeometry(1, 36, 28);
  full(eyeG, 0.12);
  const eyes = [-1, 1].map((s) => {
    const e = add(eyeG, eyeM);
    e.userData.s = s;
    return e;
  });

  // Hearts: drawn after the skin and through it. [place, size, which] 0 is the middle one, that feeds the body.
  const hearts = [
    [V(0, 1.62, 0.34), 0.3],
    [V(-0.5, 1.1, 0.36), 0.215],
    [V(0.5, 1.1, 0.36), 0.215],
  ].map(([at, size]) => {
    const m = new THREE.ShaderMaterial({
      uniforms: {
        uOn: { value: 1 },
        uSeen: { value: 0 },
        uFlash: { value: 0 },
        uT: u.uT,
        uNoise: u.uNoise,
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      vertexShader:
        "varying vec3 vN,vW; varying vec3 vL; void main(){ vL=position; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=mat3(modelMatrix)*normal; gl_Position=projectionMatrix*viewMatrix*w; }",
      fragmentShader: `varying vec3 vN,vW,vL; uniform float uOn,uSeen,uFlash,uT; uniform sampler2D uNoise; void main(){ vec3 N=normalize(vN),E=normalize(cameraPosition-vW);
        float nv=clamp(dot(N,E),0.,1.), up=clamp(N.y*.5+.5,0.,1.); float v=texture2D(uNoise,vL.xy*.22+.2).b;
        vec3 live=mix(vec3(.85,.006,.045),vec3(1.,.045,.085),pow(nv,2.))*(1.05+.45*uFlash)*(.70+.40*up)+vec3(1.,.36,.20)*pow(nv,5.)*(.10+.42*uFlash)+vec3(1.,.12,.12)*v*.10;
        vec3 dead=mix(vec3(.030,.010,.022),vec3(.105,.050,.075),up*nv)+vec3(.10,.10,.13)*pow(1.-nv,2.2);
        float s=max(dot(N,normalize(normalize(vec3(.3,1.,.5))+E)),0.); vec3 c=mix(dead,live,uOn)+vec3(1.,.8,.8)*pow(s,38.)*(.16+.5*uOn);
        c*=1.-.16*smoothstep(.55,.92,texture2D(uNoise,vL.xy*.36+.31).a); gl_FragColor=vec4(c,uSeen*smoothstep(0.02,.85,nv)*mix(.80,.88,uOn)); }`,
    });
    const h = new THREE.Mesh(heartShape(), m);
    h.position.copy(at);
    h.userData = { at, size };
    h.frustumCulled = false;
    h.renderOrder = 5;
    body.add(h);
    return h;
  });

  const rnd = seeded(11),
    own = Array.from({ length: ARMS }, () => ({
      p: rnd() * 6.28,
      q: rnd() * 6.28,
      curl: (rnd() - 0.35) * 1.7,
      len: 0.86 + rnd() * 0.26,
      side: rnd() - 0.5,
    }));
  // 0 = relaxed, 1 = squeezed. Quick in, slow out.
  const squeeze = (t) =>
    jets.reduce((s, j) => {
      const x = t - j;
      return Math.max(s, x < -0.2 ? 0 : x < 0.1 ? smooth(-0.2, 0.1, x) : 1 - smooth(0.1, 1.25, x));
    }, 0);
  // How far it has come after its pushes.
  const travel = (t) =>
    jets.reduce((s, j) => s + (t > j - 0.08 ? 1 - Math.exp(-(t - j + 0.08) / 0.55) : 0), 0);
  const sway = (t) => [
    Math.sin(t * 0.9 + 0.4) * 0.5 + Math.sin(t * 1.7) * 0.16,
    Math.sin(t * 0.7 + 1.9) * 0.4,
  ];
  const spine = Array.from({ length: ARMS }, () =>
    Array.from({ length: STEPS }, () => ({ p: V(), h: V(), n: V(), b: V(), r: 0 })),
  );
  const M = new THREE.Matrix4(),
    A = V(),
    B = V(),
    C = V(),
    S = V();

  function pose(t) {
    const now = squeeze(t),
      [sx, sz] = sway(t);
    // --- arms: walk along each one, turning a little at every step
    for (let i = 0; i < ARMS; i++) {
      const az = ((i + 0.5) / ARMS) * Math.PI * 2,
        o = own[i],
        R = V(Math.sin(az), 0, Math.cos(az)),
        T = V(Math.cos(az), 0, -Math.sin(az)),
        len = LEN * o.len;
      const at = V(R.x * 0.36, 0.02, R.z * 0.36),
        ds = len / (STEPS - 1);
      for (let k = 0; k < STEPS; k++) {
        const s = k / (STEPS - 1),
          late = t - s * 0.62,
          sq = squeeze(late),
          free = 1 - sq * 0.8; // the tip feels the push later
        const open = mix(1.1, 0.16, sq);
        let psi = open * (1.12 - 1.45 * smooth(0, 0.75, s)) + (1 - smooth(0, 0.12, s)) * 0.35;
        psi +=
          Math.sin(s * 6.2 - t * 2.5 + o.p) * (0.1 + 0.55 * s) * free * 0.8 +
          o.curl * free * s ** 2.6 * 2.3;
        const chi =
          Math.sin(s * 4.8 - t * 1.9 + o.q) * (0.05 + 0.55 * s) * free * 0.75 + o.side * s * 0.7;
        const c = Math.cos(psi),
          q = Math.sin(psi),
          cx = Math.cos(chi),
          cq = Math.sin(chi),
          f = spine[i][k];
        f.h.set(R.x * q * cx + T.x * cq, -c * cx, R.z * q * cx + T.z * cq);
        f.n.set(R.x * c, q, R.z * c);
        f.b.crossVectors(f.h, f.n).normalize();
        const [lx, lz] = sway(t - s * 0.8),
          pull = s * s * 1.7;
        f.p.copy(at).add(A.set((lx - sx) * pull, 0, (lz - sz) * pull));
        f.r = (0.255 * (1 - s) ** 0.82 + 0.012) * (1 + 0.1 * sq);
        if (k === STEPS - 1) f.r = 0.001;
        at.addScaledVector(f.h, ds * (1 + 0.16 * sq));
      }
      const g = arms[i],
        p = g.attributes.position.array,
        n = g.attributes.normal.array,
        uv = g.attributes.uv.array,
        tn = g.attributes.tone.array;
      for (let k = 0; k < STEPS; k++) {
        const f = spine[i][k],
          s = k / (STEPS - 1),
          keep = smooth(0, 0.1, s);
        for (let j = 0; j <= SIDES; j++) {
          const a = (j / SIDES) * 6.28318,
            ca = Math.cos(a),
            sa = Math.sin(a),
            id = k * (SIDES + 1) + j;
          const flat = ca < 0 ? 0.72 : 1; // the side with the cups is flatter
          A.copy(f.n)
            .multiplyScalar(ca * flat)
            .addScaledVector(f.b, sa);
          p[id * 3] = f.p.x + A.x * f.r;
          p[id * 3 + 1] = f.p.y + A.y * f.r;
          p[id * 3 + 2] = f.p.z + A.z * f.r;
          B.copy(A).normalize();
          if (keep < 1) B.lerp(C.copy(R).setY(0.1), (1 - keep) * 0.6).normalize();
          n[id * 3] = B.x;
          n[id * 3 + 1] = B.y;
          n[id * 3 + 2] = B.z;
          uv[id * 2] = j / SIDES + i * 0.37;
          uv[id * 2 + 1] = s * 2.5 + i * 0.21;
          tn[id] = smooth(0.05, -0.65, ca) * 0.85 + 0.1 * s;
          g.attributes.ao.array[id] =
            mix(0.6, 1, smooth(0.06, 0.22, s)) * (1 - 0.35 * smooth(0.2, -0.8, ca) * (1 - s));
        }
      }
      for (const k of ["position", "normal", "uv", "tone", "ao"])
        g.attributes[k].needsUpdate = true;
      for (let k = 0; k < CUPS; k++)
        for (let w = 0; w < 2; w++) {
          const s = 0.07 + 0.88 * (k / CUPS) ** 0.9,
            x = s * (STEPS - 1),
            a = Math.floor(x),
            f = spine[i][a],
            f2 = spine[i][Math.min(STEPS - 1, a + 1)],
            e = x - a;
          const r = mix(f.r, f2.r, e),
            size = r * 0.34,
            off = w ? 0.4 : -0.4;
          C.copy(f.n)
            .negate()
            .addScaledVector(f.b, off * 1.2)
            .normalize();
          S.copy(f.h);
          const Z = V().crossVectors(S, C).normalize();
          S.crossVectors(C, Z);
          M.makeBasis(S, C, Z).scale(A.set(size, size, size));
          A.copy(f.p)
            .lerp(f2.p, e)
            .addScaledVector(f.n, -r * 0.66)
            .addScaledVector(f.b, r * off * 1.25)
            .addScaledVector(f.h, (w ? 0.5 : 0) * r * 0.7);
          M.setPosition(A);
          cups.setMatrixAt(i * CUPS * 2 + k * 2 + w, M);
        }
    }
    cups.instanceMatrix.needsUpdate = true;
    // --- the skin between the arms
    for (let i = 0; i < ARMS; i++) {
      const a = spine[i],
        b = spine[(i + 1) % ARMS],
        g = webs[i],
        p = g.attributes.position.array;
      for (let j = 0; j < WEB_S; j++)
        for (let k = 0; k < WEB_F; k++) {
          const f = k / (WEB_F - 1),
            bow = Math.sin(Math.PI * f),
            s = (j / (WEB_S - 1)) * 0.3 * (1 - 0.52 * bow) * (STEPS - 1),
            x = Math.floor(s),
            e = s - x;
          A.copy(a[x].p).lerp(a[x + 1].p, e);
          B.copy(b[x].p).lerp(b[x + 1].p, e);
          A.lerp(B, f);
          const out = bow * (0.1 + 0.1 * (j / WEB_S)) * (1 - 1.3 * now * (j / WEB_S));
          C.set(A.x, 0, A.z).normalize();
          A.addScaledVector(C, out * (0.7 + Math.sin(t * 2.2 + i) * 0.3) + 0.1 * (1 - j / WEB_S));
          const id = j * WEB_F + k;
          p[id * 3] = A.x;
          p[id * 3 + 1] = A.y;
          p[id * 3 + 2] = A.z;
          g.attributes.uv.array.set([(i + f) * 0.37 + 0.1, (j / WEB_S) * 0.8], id * 2);
          g.attributes.ao.array[id] = mix(0.35, 0.85, j / WEB_S);
          g.attributes.tone.array[id] = 0.12 + ((0.3 * j) / WEB_S) * bow;
        }
      netNormals(g, WEB_F, WEB_S, false);
      for (const k of ["position", "normal", "uv", "tone", "ao"])
        g.attributes[k].needsUpdate = true;
    }
    // --- head and mantle
    {
      const p = head.attributes.position.array,
        uv = head.attributes.uv.array,
        tn = head.attributes.tone.array,
        breathe = Math.sin(t * 2.1) * 0.018;
      for (let j = 0; j < HV; j++)
        for (let i = 0; i <= HU; i++) {
          const o = outline[j],
            th = (i / HU) * Math.PI * 2 + Math.PI,
            y0 = o.y,
            m = smooth(0.7, 1.4, y0),
            id = j * (HU + 1) + i;
          let r = o.x * (1 + m * (breathe - now * 0.17) + (1 - m) * now * 0.03),
            y = y0 * (1 + m * now * 0.07);
          const x = Math.sin(th),
            z = Math.cos(th);
          for (const s of [-1, 1]) {
            let d = th - s * 0.86;
            d = Math.atan2(Math.sin(d), Math.cos(d));
            r += 0.19 * Math.exp(-(d * d) / 0.17 - (y0 - 0.5) ** 2 / 0.075);
          } // brows
          const back = m * (y0 - 0.8) * (y0 - 0.8) * -0.22; // the mantle hangs a little to the back
          p[id * 3] = x * r + m * Math.sin(t * 1.3) * 0.03 * y0;
          p[id * 3 + 1] = y;
          p[id * 3 + 2] = z * r * mix(1, 0.92, m) + back;
          const w = smooth(0.2, -0.16, y0);
          if (w > 0) {
            // the lower edge lies on the arms like a sleeve, so no edge is seen
            const f = ((((th / (Math.PI * 2)) * ARMS - 0.5) % ARMS) + ARMS) % ARMS,
              i0 = Math.floor(f) % ARMS,
              e = f - Math.floor(f),
              k = Math.min(STEPS - 1, Math.max(0, (0.2 - y0) * 7 + 0.5)),
              k0 = Math.floor(k),
              gap = Math.min(e, 1 - e) * 2;
            const over =
              Math.sqrt(Math.max(0, 1 - gap * gap * 0.92)) * (1.04 - 0.5 * smooth(0.02, -0.32, y0));
            const on = (a, o) =>
              o
                .copy(spine[a][k0].p)
                .lerp(spine[a][k0 + 1].p, k - k0)
                .addScaledVector(spine[a][k0].n, spine[a][k0].r * over);
            on(i0, A).lerp(on((i0 + 1) % ARMS, B), e * e * (3 - 2 * e));
            p[id * 3] = mix(p[id * 3], A.x, w);
            p[id * 3 + 1] = mix(p[id * 3 + 1], A.y, w);
            p[id * 3 + 2] = mix(p[id * 3 + 2], A.z, w);
          }
          {
            const dx = p[id * 3],
              dy = p[id * 3 + 1] - 1.05,
              dz = p[id * 3 + 2],
              sn = Math.hypot(dx, dy) || 1e-4,
              an = (Math.atan2(sn, dz) * 0.62) / sn;
            uv[id * 2] = dx * an;
            uv[id * 2 + 1] = dy * an;
          } // spread from the front, so no seam and no star at the top
          head.attributes.ao.array[id] = mix(0.62, 1, smooth(-0.45, 0.25, y0));
          tn[id] = 0.1 * smooth(0.6, -0.2, y0);
        }
      netNormals(head, HU + 1, HV, false, 1, true);
      for (const k of ["position", "normal", "uv", "tone", "ao"])
        head.attributes[k].needsUpdate = true;
    }
    const blink = [0.88, 3.2].reduce(
      (s, b) => Math.max(s, 1 - smooth(0.03, 0.13, Math.abs((t % 4.6) - b))),
      0,
    );
    eyeM.uniforms.uLid.value = Math.max(blink, now * 0.22);
    for (const e of eyes) {
      const s = e.userData.s,
        a = s * 0.8;
      e.position.set(Math.sin(a) * 0.72, 0.46, Math.cos(a) * 0.72);
      e.scale.setScalar(0.3);
      e.rotation.set(-0.1 + Math.sin(t * 0.8) * 0.06, s * 0.42 + Math.sin(t * 0.6) * 0.08, 0);
    }
  }
  /** on: 0..1 is it alive, beat: 0..1 how far squeezed, seen: 0..1 */
  function setHearts(list) {
    group.updateMatrixWorld(true);
    list.forEach(({ on, beat, seen, warm = 0 }, i) => {
      const h = hearts[i],
        { at, size } = h.userData,
        k = size * (1 + 0.2 * beat) * (0.35 + 0.65 * seen) * mix(0.86, 1, on);
      h.position.copy(at);
      h.scale.set(k, k, k);
      h.material.uniforms.uOn.value = on;
      h.material.uniforms.uSeen.value = seen;
      h.material.uniforms.uFlash.value = beat;
      h.getWorldPosition(u.uHeart.value[i]);
      u.uGlow.value[i] = Math.max(warm, on * seen) * (0.5 + 0.95 * beat) * (i ? 0.85 : 1.1);
    });
  }
  /** Hearts that light up at three seconds and beat from then on. The middle one stops at `stop`. */
  function heartsAt(t, [a, b = a + 0.15, c = b + 0.15], stop = Infinity) {
    const alive = 1 - smooth(stop + 0.02, stop + 0.42, t);
    setHearts(
      [a, b, c].map((born, i) => {
        const seen = clamp01((t - born) / 0.22),
          each = 0.7,
          on = i ? 1 : alive;
        const ph = (((t - a - 0.06 - (i ? 0.15 : 0)) % each) + each) % each; // the two small ones answer the middle one
        const beat =
          Math.exp(-ph * 7.5) * smooth(0, 0.05, ph) * 1.25 +
          0.5 * Math.exp(-Math.max(0, ph - 0.2) * 9) * smooth(0.17, 0.23, ph);
        return { on, seen, beat: beat * on, warm: 0.3 * (1 - seen) };
      }),
    );
  }
  return { group, pose, squeeze, travel, setHearts, heartsAt };
}
