import * as THREE from "three";
import { seeded } from "./seeded.js";
// Air that leaves with every push and climbs. Each bubble knows its own start second.
export function bubbles(uniforms, jets, each = 26) {
  const r = seeded(21),
    n = jets.length * each,
    p = new Float32Array(n * 3),
    b = new Float32Array(n * 4);
  jets.forEach((j, a) => {
    for (let i = 0; i < each; i++) {
      const k = a * each + i;
      p.set([(r() - 0.5) * 1.5, -0.6 - r() * 1.4, (r() - 0.5) * 1.2 - 4.0 + a * 1.2], k * 3);
      b.set([j + r() * 0.5, 0.5 + r() * r() * 1.8, r() * 6.28, 0.7 + r() * 0.9], k * 4);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  g.setAttribute("b", new THREE.BufferAttribute(b, 4));
  const m = new THREE.Points(
    g,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec4 b; uniform float uT,uPx; varying float vA; void main(){ float x=uT-b.x; vec3 p=position; float up=b.w*x+.35*x*x;
      p.y+=up; p.x+=sin(x*3.4+b.z)*.10*(1.+x)+p.x*x*.35; p.z+=cos(x*2.9+b.z)*.10+x*.6; vec4 v=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*v;
      gl_PointSize=b.y*.044/max(-v.z,.5)*3200.*uPx*(1.+.25*x)*smoothstep(0.,.15,x); vA=step(0.,x)*(1.-smoothstep(1.8,3.2,x)); if(x<0.) gl_Position=vec4(9.,9.,9.,1.); }`,
      fragmentShader: `varying float vA; void main(){ vec2 q=gl_PointCoord*2.-1.; float r=length(q); if(r>1.) discard;
      float ring=smoothstep(.45,.93,r)*smoothstep(1.,.93,r), hi=smoothstep(.24,.08,length(q-vec2(-.34,-.40))), lo=smoothstep(.5,.9,r)*smoothstep(.1,.9,q.y)*.5;
      gl_FragColor=vec4((vec3(.30,.75,.80)*(ring*.30+lo*.30+.030)+vec3(.9,1.,1.)*hi*.9)*vA,1.); }`,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = 15;
  return m;
}
