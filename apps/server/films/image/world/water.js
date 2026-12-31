import * as THREE from "three";
import { seeded } from "./seeded.js";
// What everything in the sea shares: the water colour at a height of the picture, and fog by distance.
export const WATER = /* glsl */ `
uniform vec3 uWater;
vec3 waterColor(float y){ // y: 0 bottom of the picture, 1 top
  vec3 c = mix(vec3(.0025,.010,.020), vec3(.0035,.024,.038), smoothstep(0.,.45,y));
  c = mix(c, vec3(.006,.068,.092), smoothstep(.32,.85,y));
  return mix(c, vec3(.022,.180,.215), smoothstep(.72,1.12,y))*uWater;
}
vec3 inWater(vec3 c, float dist, float y, float density){
  float f = 1.-exp(-pow(dist*density,1.5));
  // Water takes red away first.
  c *= mix(vec3(1.), vec3(.45,.85,1.), f);
  return mix(c, waterColor(y), f);
}`;
export const SHAFTS = /* glsl */ `
float shafts(vec2 uv, float t, sampler2D n){ // light falling from a point above the picture
  vec2 d = uv-vec2(.62,1.32); float a = d.x/(-d.y);
  float r = texture2D(n, vec2(a*.42+t*.006, .13+t*.004)).r*texture2D(n, vec2(a*.95-t*.009, .57)).r;
  r = smoothstep(.20,.46,r);
  return r*smoothstep(-.05,1.05,uv.y)*exp(-a*a*2.2);
}`;
const quad = `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,1.,1.); }`;
export function waterBackground(uniforms) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms,
      depthWrite: false,
      depthTest: false,
      vertexShader: quad,
      fragmentShader: `varying vec2 vUv; uniform float uT,uRush,uWalls; uniform sampler2D uNoise; ${WATER} ${SHAFTS}
    void main(){ vec3 c = waterColor(vUv.y+ (vUv.x-.5)*.10);
      float h = exp(-pow(length((vUv-vec2(.60,1.02))*vec2(1.,1.5)),2.)*5.);
      c += vec3(.10,.42,.44)*uWater*h*.55;
      // two walls of a canyon, the far one paler
      for(int i=0;i<2;i++){ float k=float(i), side=vUv.x<.5?1.:-1., x=min(vUv.x,1.-vUv.x);
        float y=vUv.y*(1.-.10*k)-uRush*(.012+.020*k), w=texture2D(uNoise,vec2(y*(.42+.25*k)+k*.3,.21+side*.17+k*.4)).r*.62+texture2D(uNoise,vec2(y*1.6,.7+side*.1+k*.2)).r*.14;
        float edge=(w-.18-.05*k)*(1.15-1.05*smoothstep(.0,.85,vUv.y))*(1.-.10*k); edge-=.10*smoothstep(.35,.95,vUv.y); float soft=.022-.008*k;
        c=mix(c,waterColor(vUv.y-.10)*(.66-.22*k),smoothstep(edge+soft,edge-soft,x)*(.62+.3*k)*uWalls); }
      c += vec3(.05,.24,.25)*uWater*1.1*shafts(vUv,uT,uNoise);
      gl_FragColor=vec4(c,1.); }`,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}
// Marine snow: three kinds of depth from one list. Near flakes are big, soft and faint, as a lens shows them.
export function snow(uniforms, count = 700, seed = 3) {
  const r = seeded(seed),
    p = new Float32Array(count * 3),
    q = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    p.set([(r() - 0.5) * 11, (r() - 0.5) * 15, r() * 17], i * 3);
    q.set([r(), r(), r()], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  g.setAttribute("q", new THREE.BufferAttribute(q, 3));
  const m = new THREE.Points(
    g,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec3 q; uniform float uT,uRush,uPx; varying float vA; varying float vSoft; varying float vY;
    void main(){ vec3 p=position;
      p.x += sin(uT*(.25+q.x*.4)+q.y*6.28)*.25; p.y = mod(p.y-uT*(.06+q.y*.12)-uRush*.55+7.5,15.)-7.5;
      p.z = mod(p.z+uRush*1.3+uT*.12,17.)-12.; // from far away to just before the lens
      vec4 v = viewMatrix*vec4(p,1.); float d=-v.z; gl_Position=projectionMatrix*v;
      float blur = abs(d-7.)/max(d,.4);           // out of focus away from 7 units
      float s = (.014+.030*q.z*q.z)/max(d,.3)*2600.*uPx, b = blur*16.*uPx*(d<7.?1.9:.35);
      gl_PointSize = min(s+b, 130.*uPx); vSoft = clamp(b/(s+b),0.,1.);
      vA = (.30+.7*q.x)*smoothstep(17.,9.,d)*smoothstep(.5,1.6,d)*clamp(pow(s/(s+b),1.25)*1.6,.03,1.);
      vY = gl_Position.y/gl_Position.w*.5+.5; }`,
      fragmentShader: `varying float vA,vSoft,vY; uniform vec3 uWater; void main(){ float r=length(gl_PointCoord-.5)*2.;
      float a = mix(exp(-r*r*4.), smoothstep(1.,.82,r)*(.75+.35*r), vSoft); if(a<.01) discard;
      gl_FragColor=vec4(mix(vec3(.10,.42,.48),vec3(.55,.95,.95),vY)*uWater*a*vA*.75,1.); }`,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = 20;
  return m;
}
