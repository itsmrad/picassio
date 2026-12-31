import * as THREE from "three";

/** Ink, smoke, steam, or dust: born at `from`, spreads to `size`, and gets thin. It always faces the lens. */
export function puff(
  uniforms,
  { from = 0, size = 2, colour = "#1a1030", solid = 0.9, seed = 0 } = {},
) {
  const made = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: {
        uT: uniforms.uT,
        uFrom: { value: from },
        uSize: { value: size },
        uSolid: { value: solid },
        uSeed: { value: seed },
        uColour: { value: new THREE.Color(colour) },
      },
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 vAt; uniform float uSize; void main(){ vAt=position.xy*1.25;
      gl_Position=projectionMatrix*(modelViewMatrix*vec4(0.,0.,0.,1.)+vec4(vAt*uSize,0.,0.)); }`,
      fragmentShader: `varying vec2 vAt; uniform float uT,uFrom,uSolid,uSeed; uniform vec3 uColour; ${window.film.noise}
    void main(){ float age=uT-uFrom, d=puff(vAt+vec2(0.,-.04*age)+uSeed*.001,age); if(d<.004) discard;
      // Light comes from above, and the folds are darker than the edges.
      float light=clouds(vAt*3.+uSeed+age*.1)+vAt.y*.25;
      gl_FragColor=vec4(uColour*mix(.35,1.9,smoothstep(.2,.9,light))*mix(1.5,.8,d),min(1.,d*1.4)*uSolid); }`,
    }),
  );
  made.frustumCulled = false;
  made.renderOrder = 10;
  return made;
}
