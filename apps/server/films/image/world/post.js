import * as THREE from "three";
import { seeded } from "./seeded.js";
import { SHAFTS } from "./water.js";
// Bloom, light shafts, grade, vignette and grain in one last pass. Bloom is made at a quarter of the size.
export function makePost(renderer, W, H, uniforms, { sea = false, bloom = 1 } = {}) {
  const rt = (w, h, o = {}) =>
    new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, ...o });
  const main = rt(W, H, { depthBuffer: true, depthTexture: new THREE.DepthTexture(W, H) });
  const s = [4, 8, 16].map((k) => [rt((W / k) | 0, (H / k) | 0), rt((W / k) | 0, (H / k) | 0)]);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    scene = new THREE.Scene();
  const vs = "varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }";
  const mat = (fs, u) =>
    new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: vs,
      fragmentShader: fs,
      depthTest: false,
      depthWrite: false,
    });
  const rnd = seeded(5),
    grain = new THREE.DataTexture(
      Uint8Array.from({ length: 65536 }, () => (rnd() + rnd()) * 127),
      256,
      256,
      THREE.RedFormat,
    );
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.needsUpdate = true;
  const bright = mat(
    `varying vec2 vUv; uniform sampler2D a; uniform vec2 px; void main(){ vec3 c=vec3(0.);
    for(int y=0;y<2;y++)for(int x=0;x<2;x++) c+=min(texture2D(a,vUv+(vec2(x,y)-.5)*2.*px).rgb,vec3(6.)); c*=.25;
    float l=max(c.r,max(c.g,c.b)); gl_FragColor=vec4(c*smoothstep(.85,1.9,l),1.); }`,
    { a: { value: null }, px: { value: new THREE.Vector2(1 / W, 1 / H) } },
  );
  const blur = mat(
    `varying vec2 vUv; uniform sampler2D a; uniform vec2 d; void main(){
    vec3 c=texture2D(a,vUv).rgb*.227; c+=(texture2D(a,vUv+d*1.385).rgb+texture2D(a,vUv-d*1.385).rgb)*.316;
    c+=(texture2D(a,vUv+d*3.231).rgb+texture2D(a,vUv-d*3.231).rgb)*.0703; gl_FragColor=vec4(c,1.); }`,
    { a: { value: null }, d: { value: new THREE.Vector2() } },
  );
  // How far each point is: for the dark in corners and under things, and for what the lens does not see sharp.
  const FAR = `uniform sampler2D uDepth; uniform vec2 uNear;
    float far(vec2 p){ return uNear.x*uNear.y/(uNear.y-(uNear.y-uNear.x)*texture2D(uDepth,p).r); }`;
  const depth = {
    ...{ uDepth: { value: main.depthTexture }, uNear: { value: new THREE.Vector2() } },
    ...{ uFocus: { value: 0 }, uSoft: { value: 0 }, uCorner: { value: 0 } },
  };
  const LENS = `uniform float uFocus,uSoft; ${FAR}
    float unsharp(vec2 p){ float z=far(p); return clamp(abs(z-uFocus)/z*uSoft*1.7-.12,0.,1.); }`;
  const corners = mat(
    `varying vec2 vUv; uniform float uCorner; uniform vec2 uView; ${FAR}
    vec3 at(vec2 p){ float z=far(p); return vec3((p*2.-1.)*uView*z,-z); }
    void main(){ vec3 o=at(vUv), x=dFdx(o), y=dFdy(o), n=normalize(cross(x,y)); float dark=0.;
      if(-o.z>uNear.y*.95){ gl_FragColor=vec4(1.); return; }
      float turn=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))))*6.28;
      for(int i=0;i<10;i++){ float k=(float(i)+.5)/10., a=turn+float(i)*2.4;
        vec3 to=at(vUv+vec2(cos(a),sin(a))*k*uCorner/(uView*-o.z)*.5)-o; float l=length(to)+1e-4;
        dark+=max(0.,dot(n,to)/l-.12)*smoothstep(uCorner*1.6,uCorner*.3,l); }
      gl_FragColor=vec4(vec3(pow(max(0.,1.-dark*.2),1.6)),1.); }`,
    { ...depth, uView: { value: new THREE.Vector2() } },
  );
  // Only what is not sharp is spread, so that the subject keeps its edge.
  const soft = mat(
    `varying vec2 vUv; uniform sampler2D a; ${LENS}
    void main(){ float w=unsharp(vUv)+1e-3; gl_FragColor=vec4(min(texture2D(a,vUv).rgb,vec3(8.))*w,w); }`,
    { ...depth, a: { value: main.texture } },
  );
  const spread = mat(
    `varying vec2 vUv; uniform sampler2D a; uniform vec2 d; void main(){ vec4 c=vec4(0.); float s=0.;
      for(int i=-4;i<=4;i++){ float w=exp(-float(i*i)*.12); c+=texture2D(a,vUv+d*float(i)*1.4)*w; s+=w; } gl_FragColor=c/s; }`,
    { a: { value: null }, d: { value: new THREE.Vector2() } },
  );
  const quarter = () => rt((W / 4) | 0, (H / 4) | 0);
  const [cornersAt, softAt, between] = [quarter(), quarter(), quarter()];
  const last = mat(
    `varying vec2 vUv; uniform sampler2D a,b0,b1,b2,uNoise,uGrain,uCorners,uBlurred; uniform float uT,uBloom,uFrame,uSea,uCorner; uniform vec3 uWater; ${SHAFTS} ${LENS}
    vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
    vec3 film(vec3 x){ float m=max(x.r,max(x.g,x.b))+1e-4; return mix(aces(x),x/m*aces(vec3(m)),.62); } // keeps the colour of bright things
    vec3 sq(vec2 p){ vec3 c=texture2D(a,p).rgb; return c/(1.+max(c.r,max(c.g,c.b))); }
    vec3 smoothEdge(vec2 p){ // one picture, edges softened along their own direction
      vec2 e=vec2(1.)/vec2(textureSize(a,0)); vec3 k=vec3(.4,.45,.15), m=sq(p); float M=dot(m,k);
      float nw=dot(sq(p+e*vec2(-.5,-.5)),k),ne=dot(sq(p+e*vec2(.5,-.5)),k),sw=dot(sq(p+e*vec2(-.5,.5)),k),se=dot(sq(p+e*vec2(.5,.5)),k);
      float hi=max(M,max(max(nw,ne),max(sw,se))),lo=min(M,min(min(nw,ne),min(sw,se))); vec3 r=m;
      if(hi-lo>max(.012,hi*.07)){ vec2 d=vec2(-((nw+ne)-(sw+se)),(nw+sw)-(ne+se)); d*=1./(min(abs(d.x),abs(d.y))+.02*(nw+ne+sw+se)+1e-4); d=clamp(d,-6.,6.)*e;
        vec3 A=.5*(sq(p+d*(-.167))+sq(p+d*.167)), B=A*.5+.25*(sq(p-d*.5)+sq(p+d*.5)); float l=dot(B,k); r=(l<lo||l>hi)?A:B; }
      return r/max(1.-max(r.r,max(r.g,r.b)),1e-3); }
    void main(){ vec3 c=smoothEdge(vUv);
      if(uCorner>0.) c*=mix(texture2D(uCorners,vUv).r,1.,smoothstep(.8,1.6,max(c.r,max(c.g,c.b))));
      if(uSoft>0.){ vec4 b=texture2D(uBlurred,vUv); c=mix(c,b.rgb/b.a,smoothstep(0.,.75,unsharp(vUv))); }
      c += uBloom*(texture2D(b0,vUv).rgb*.55+texture2D(b1,vUv).rgb*.5+texture2D(b2,vUv).rgb*.65);
      if(uSea>0.) c += vec3(.035,.16,.17)*uWater*shafts(vUv,uT,uNoise)*(.5+.5*vUv.y);
      vec2 q=(vUv-.5)*vec2(.9,1.); c*=1.-.85*smoothstep(.30,.80,length(q));
      c = pow(film(c*1.12),vec3(1./2.2));
      float g = texture2D(uGrain, gl_FragCoord.xy/256.+vec2(fract(uFrame*.6180),fract(uFrame*.7549))).r-.5;
      c += g*.035; gl_FragColor=vec4(c,1.); }`,
    {
      ...uniforms,
      ...depth,
      uCorners: { value: cornersAt.texture },
      uBlurred: { value: softAt.texture },
      a: { value: main.texture },
      b0: { value: null },
      b1: { value: null },
      b2: { value: null },
      uBloom: { value: bloom },
      uSea: { value: sea ? 1 : 0 },
      uFrame: { value: 0 },
      uGrain: { value: grain },
    },
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), last);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const pass = (m, target) => {
    mesh.material = m;
    renderer.setRenderTarget(target);
    renderer.render(scene, cam);
  };
  const twoWays = (target, wide) => {
    for (const [from, to, x, y] of [
      [target, between, wide / target.width, 0],
      [between, target, 0, wide / target.height],
    ]) {
      spread.uniforms.a.value = from.texture;
      spread.uniforms.d.value.set(x, y);
      pass(spread, to);
    }
  };
  return {
    last,
    /** `corner`: how far the dark reaches from where things meet. `focus`: how far away it is sharp. */
    render(world, camera, frame, { corner = 0, focus = 0, blur: wide = 0 } = {}) {
      renderer.setRenderTarget(main);
      renderer.clear();
      renderer.render(world, camera);
      depth.uNear.value.set(camera.near, camera.far);
      depth.uCorner.value = corner;
      depth.uFocus.value = focus;
      depth.uSoft.value = wide;
      if (corner) {
        const high = Math.tan((camera.fov * Math.PI) / 360);
        corners.uniforms.uView.value.set(high * camera.aspect, high);
        pass(corners, cornersAt);
        twoWays(cornersAt, 0.6);
      }
      if (wide) {
        pass(soft, softAt);
        twoWays(softAt, wide);
        twoWays(softAt, wide * 2);
      }
      bright.uniforms.a.value = main.texture;
      pass(bright, s[0][0]);
      s.forEach(([x, y], i) => {
        if (i) {
          blur.uniforms.a.value = s[i - 1][0].texture;
          blur.uniforms.d.value.set(0, 0);
          pass(blur, x);
        }
        for (let k = 0; k < 2; k++) {
          blur.uniforms.a.value = x.texture;
          blur.uniforms.d.value.set(1 / x.width, 0);
          pass(blur, y);
          blur.uniforms.a.value = y.texture;
          blur.uniforms.d.value.set(0, 1 / x.height);
          pass(blur, x);
        }
      });
      last.uniforms.b0.value = s[0][0].texture;
      last.uniforms.b1.value = s[1][0].texture;
      last.uniforms.b2.value = s[2][0].texture;
      last.uniforms.uFrame.value = frame;
      pass(last, null);
    },
  };
}
