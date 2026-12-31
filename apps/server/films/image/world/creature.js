import * as THREE from "three";
import { seeded } from "./seeded.js";

// Parts for whatever lives: skin, limbs that bend, soft bodies, eyes. None of them is a figure.

/**
 * A material like `MeshStandardMaterial`, lit by the lights of the scene, with marks and pores, an edge that
 * light shines through, and up to four lights inside: `skin.inside[0].set(x, y, z, how strong)`, in the world.
 */
export function flesh(
  uniforms,
  {
    colour = "#b0664e",
    marks = "#4a1c1c",
    spots = 0.5,
    grain = 2,
    bumps = 0.5,
    edge = "#ffb08a",
    rim = 0.5,
    inside = "#ff5236",
    ...more
  } = {},
) {
  const material = new THREE.MeshStandardMaterial({
    ...{ color: colour, roughness: 0.5, side: THREE.DoubleSide },
    ...more,
  });
  material.inside = Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0));
  const own = {
    uT: uniforms.uT,
    uNoise: uniforms.uNoise,
    uNet: uniforms.uNet,
    uMarks: { value: new THREE.Color(marks) },
    uSkin: { value: new THREE.Vector4(spots, grain, bumps, rim) },
    uEdge: { value: new THREE.Color(edge) },
    uInside: { value: material.inside },
    uInsideColour: { value: new THREE.Color(inside) },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", "varying vec3 vAt; varying vec2 vSkin; void main() {")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec4 at=vec4(transformed,1.);
        #ifdef USE_INSTANCING
          at=instanceMatrix*at;
        #endif
        vAt=(modelMatrix*at).xyz; vSkin=uv;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "void main() {",
        `varying vec3 vAt; varying vec2 vSkin; uniform sampler2D uNoise; uniform float uT,uNet; uniform vec4 uSkin;
        uniform vec3 uMarks,uEdge,uInsideColour; uniform vec4 uInside[4];
        void main() { vec4 big=texture2D(uNoise,vSkin*uSkin.y), fine=texture2D(uNoise,vSkin*uSkin.y*3.+.31);`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        diffuseColor.rgb=mix(diffuseColor.rgb,uMarks,uSkin.x*smoothstep(.42,.8,big.r*.6+fine.a*.5));
        diffuseColor.rgb*=.82+.36*fine.g;`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        { vec3 px=dFdx(-vViewPosition), py=dFdy(-vViewPosition), a=cross(py,normal), b=cross(normal,px);
          float h=fine.r*.6+fine.b*.4, size=dot(px,a), near=clamp(1.-length(fwidth(vSkin))*uSkin.y*30.,0.,1.);
          normal=normalize(abs(size)*normal-.05*uSkin.z*near*sign(size)*(dFdx(h)*a+dFdy(h)*b)); }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        { vec3 eye=normalize(vViewPosition), ray=normalize(vAt-cameraPosition); float thin=1.-abs(dot(normal,eye));
          vec3 up=inverseTransformDirection(normal,viewMatrix);
          totalEmissiveRadiance+=uEdge*uSkin.w*thin*thin*thin*(.35+.65*clamp(up.y*.6+.5,0.,1.));
          vec2 q=vAt.xz*.16+vAt.y*vec2(.05,.03); // the moving net of light under water
          totalEmissiveRadiance+=diffuseColor.rgb*uNet*1.3*smoothstep(.05,.85,up.y)
            *texture2D(uNoise,q+vec2(uT*.012,uT*.007)).b*texture2D(uNoise,q*1.23-vec2(uT*.010,uT*.013)+.4).b;
          for(int i=0;i<4;i++){ vec3 o=uInside[i].xyz-cameraPosition; float far=length(o-ray*dot(o,ray));
            totalEmissiveRadiance+=uInsideColour*uInside[i].w*(exp(-far*far*8.)+.4*exp(-far*far*2.))
              *smoothstep(1.7,.6,length(vAt-uInside[i].xyz)); } }`,
      );
  };
  return material;
}

/**
 * An arm, tail, neck, trunk, or stalk. `bend` gives it a shape for one second: it grows from `from`
 * `towards` a side, and turns by `turn(s)`, two angles (towards `up`, and sideways), where s goes from 0
 * at the root to 1 at the tip. So it never gets longer. `at(s)` tells where to put suckers, leaves, hair.
 */
export function limb(material, { steps = 48, sides = 14 } = {}) {
  const geometry = new THREE.PlaneGeometry(1, 1, sides, steps);
  const { uv } = geometry.attributes;
  // It is longer than it is round, and so is its skin.
  for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 4);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const [root, along, up, side] = Array.from({ length: 4 }, () => new THREE.Vector3());
  const rings = Array.from({ length: steps + 1 }, () => ({
    ...{ point: new THREE.Vector3(), along: new THREE.Vector3(), up: new THREE.Vector3() },
    ...{ side: new THREE.Vector3(), wide: 0 },
  }));
  const out = new THREE.Vector3();
  mesh.bend = ({
    from = [0, 0, 0],
    towards = [0, -1, 0],
    up: upwards = [0, 0, 1],
    length = 2,
    turn = () => [0, 0],
    wide = (s) => 0.2 * (1 - s) ** 0.8,
  }) => {
    root.set(...from);
    along.set(...towards).normalize();
    side.crossVectors(along, up.set(...upwards)).normalize();
    up.crossVectors(side, along);
    for (const [k, ring] of rings.entries()) {
      const s = k / steps;
      const [a, b] = turn(s);
      ring.along
        .copy(along)
        .multiplyScalar(Math.cos(a) * Math.cos(b))
        .addScaledVector(up, Math.sin(a) * Math.cos(b))
        .addScaledVector(side, Math.sin(b));
      ring.up.copy(along).multiplyScalar(-Math.sin(a)).addScaledVector(up, Math.cos(a));
      ring.side.crossVectors(ring.along, ring.up);
      ring.point.copy(root);
      ring.wide = Math.max(0.001, wide(s));
      root.addScaledVector(ring.along, length / steps);
      for (let i = 0; i <= sides; i++) {
        const angle = (i / sides) * Math.PI * 2;
        out
          .copy(ring.up)
          .multiplyScalar(Math.cos(angle))
          .addScaledVector(ring.side, Math.sin(angle));
        const n = k * (sides + 1) + i;
        geometry.attributes.normal.setXYZ(n, out.x, out.y, out.z);
        out.multiplyScalar(ring.wide).add(ring.point);
        geometry.attributes.position.setXYZ(n, out.x, out.y, out.z);
      }
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.normal.needsUpdate = true;
  };
  mesh.at = (s) => rings[Math.round(Math.min(1, Math.max(0, s)) * steps)];
  return mesh;
}

/** A body that changes its form: `shape((point) => …)` moves each point of the form it had at first. */
export function soft(geometry, material) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const { position, normal } = geometry.attributes;
  const first = position.clone();
  // Where the skin is sewn together, several points lie in one place. They share a normal, or it shows.
  const places = new Map();
  for (let i = 0; i < position.count; i++) {
    const place = [first.getX(i), first.getY(i), first.getZ(i)].map((x) => x.toFixed(4)).join();
    places.set(place, [...(places.get(place) ?? []), i]);
  }
  const seams = [...places.values()].filter((points) => points.length > 1);
  const [point, sum] = [new THREE.Vector3(), new THREE.Vector3()];
  mesh.shape = (move) => {
    for (let i = 0; i < position.count; i++) {
      move(point.fromBufferAttribute(first, i));
      position.setXYZ(i, point.x, point.y, point.z);
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    for (const points of seams) {
      sum.set(0, 0, 0);
      for (const i of points) sum.add(point.fromBufferAttribute(normal, i));
      sum.normalize();
      for (const i of points) normal.setXYZ(i, sum.x, sum.y, sum.z);
    }
  };
  return mesh;
}

/**
 * An eye of radius 1 that looks along +z: turn it to look. `pupil` is half its width and height, so
 * [0.3, 0.3] is round, [0.08, 0.5] a cat's, [0.45, 0.2] a goat's. `lid.value` closes it, from 0 to 1.
 */
export function eye({
  colour = "#d98a2b",
  white = "#efe6d8",
  iris = 0.7,
  pupil = [0.3, 0.3],
  skin = "#7a4034",
  seed = 1,
} = {}) {
  const lid = { value: 0 };
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 36, 28),
    new THREE.ShaderMaterial({
      uniforms: {
        uColour: { value: new THREE.Color(colour) },
        uWhite: { value: new THREE.Color(white) },
        uSkin: { value: new THREE.Color(skin) },
        uIris: { value: iris },
        uPupil: { value: new THREE.Vector2(...pupil) },
        uSeed: { value: seeded(seed)() * 9 },
        uLid: lid,
      },
      vertexShader: `varying vec3 vL,vN,vV; void main(){ vL=position; vec4 v=modelViewMatrix*vec4(position,1.);
        vV=-v.xyz; vN=normalMatrix*normal; gl_Position=projectionMatrix*v; }`,
      fragmentShader: `varying vec3 vL,vN,vV; uniform vec3 uColour,uWhite,uSkin; uniform vec2 uPupil; uniform float uIris,uSeed,uLid;
        ${window.film.noise}
        void main(){ vec3 l=normalize(vL), n=normalize(vN), e=normalize(vV); float r=length(l.xy), front=step(0.,l.z);
          float rays=noise(vec2(atan(l.y,l.x)*9.+uSeed,r*3.));
          vec3 c=mix(uColour*1.5,uColour*.45,smoothstep(.1,uIris,r))*(.65+.7*rays);
          c=mix(c,uColour*.06,smoothstep(uIris*.86,uIris,r));
          c=mix(c,vec3(.004),front*smoothstep(1.06,.94,length(l.xy/uPupil)));
          c=mix(c,uWhite,1.-front*smoothstep(uIris+.05,uIris,r));
          c*=.3+.85*clamp((dot(n,normalize(vec3(.3,1.,.5)))+.7)/1.7,0.,1.);
          c+=vec3(1.2)*smoothstep(.2,.13,length(n.xy-vec2(.22,.34)))+vec3(.35)*smoothstep(.12,.05,length(n.xy-vec2(-.25,-.26)));
          float edge=mix(1.05,-1.05,uLid)-l.x*l.x*.3, closed=smoothstep(edge-.02,edge+.02,l.y);
          c=mix(c*(1.-.5*smoothstep(edge-.35,edge,l.y)),uSkin*(.35+.65*clamp(n.y*.5+.5,0.,1.))*(.6+.4*abs(dot(n,e))),closed);
          gl_FragColor=vec4(c,1.); }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.lid = lid;
  return mesh;
}
