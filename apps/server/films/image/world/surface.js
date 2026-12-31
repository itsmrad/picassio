import * as THREE from "three";

/**
 * A material that is not the same everywhere, as nothing real is: spots, stains, and grain in its colour, in how
 * it shines, and in how even it is. `size` is how large the pattern is, in the units of the scene.
 */
export function surface(
  uniforms,
  { size = 2, stains = 0.35, grain = 0.15, bumps = 0.015, stretch = [1, 1, 1], ...look } = {},
) {
  const material =
    look.transmission || look.clearcoat || look.sheen
      ? new THREE.MeshPhysicalMaterial(look)
      : new THREE.MeshStandardMaterial(look);
  const own = {
    uNoise: uniforms.uNoise,
    uScale: { value: new THREE.Vector3(...stretch).divideScalar(size) },
    uHow: { value: new THREE.Vector3(stains, grain, bumps * size) },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vOwn, vSide;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vOwn=position; vSide=normal;
        #ifdef USE_INSTANCING
          vOwn+=instanceMatrix[3].xyz*3.7; // no two look the same
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vOwn, vSide; uniform sampler2D uNoise; uniform vec3 uScale, uHow; vec4 pattern;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        { vec3 p=vOwn*uScale, w=pow(abs(vSide),vec3(6.)); w/=w.x+w.y+w.z+1e-5;
          vec3 x=dFdx(p), y=dFdy(p); pattern=vec4(0.);
          // On a flat side one look is enough.
          if(w.x>.03) pattern+=textureGrad(uNoise,p.zy,x.zy,y.zy)*w.x;
          if(w.y>.03) pattern+=textureGrad(uNoise,p.xz,x.xz,y.xz)*w.y;
          if(w.z>.03) pattern+=textureGrad(uNoise,p.xy,x.xy,y.xy)*w.z;
          diffuseColor.rgb*=1.+(pattern.r-.5)*2.*uHow.x+(pattern.g-.5)*2.*uHow.y; }`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor=clamp(roughnessFactor*(1.+(pattern.r-.5)*2.*uHow.x+(pattern.g-.5)*2.*uHow.y),.03,1.);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        { float h=(pattern.g*.4+pattern.r*.6)*uHow.z; vec3 x=dFdx(-vViewPosition), y=dFdy(-vViewPosition);
          vec3 a=cross(y,normal), b=cross(normal,x); float e=dot(x,a);
          normal=normalize(abs(e)*normal-sign(e)*(dFdx(h)*a+dFdy(h)*b)); }`,
      );
  };
  return material;
}
