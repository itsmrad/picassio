import * as THREE from "three";

const SHINE = THREE.ShaderChunk.envmap_physical_pars_fragment;
const glsl = (colour) => `vec3(${colour.toArray().map((part) => part.toFixed(4))})`;

/**
 * What is rough sees no picture in its shine. The sum of sky and ground is enough for it, and much faster.
 * shortcut: two scenes on one page share the tones of the last one, make them uniforms when that is seen.
 */
function makeRoughFast({ sky, horizon, ground, sun, from }) {
  const up = sky.clone().lerp(horizon, 0.4);
  const down = ground.clone().lerp(horizon, 0.25);
  const lookUp = "vec4 envMapColor = textureLod( envMap, envMapRotation * ";
  const around = `
  vec3 roughLight(vec3 d){ return mix(${glsl(down)},${glsl(up)},d.y*.5+.5)
    +${glsl(sun)}*.27*max(0.,dot(d,vec3(${from.toArray().map((part) => part.toFixed(4))}))); }
  vec3 getIBLIrradiance(`;
  THREE.ShaderChunk.envmap_physical_pars_fragment = SHINE.replace("vec3 getIBLIrradiance(", around)
    .replace(
      `${lookUp}worldNormal, ENVMAP_MAX_LOD );`,
      "vec4 envMapColor = vec4(roughLight(worldNormal),1.);",
    )
    .replace(
      `${lookUp}reflectVec, roughnessToMip( roughness ) );`,
      `if(roughness>.45) return roughLight(reflectVec)*envMapIntensity;
      ${lookUp}reflectVec, roughnessToMip( roughness ) );`,
    );
}

/**
 * One light for a whole place: the sky and the ground around it, which shine on everything and are seen in all
 * that is smooth, and one sun, lamp, or window from `from`, which throws shadows. Call it once.
 */
export function light(
  { scene, renderer, lens },
  {
    sky = "#9fb8d8",
    horizon = "#e8ddd0",
    ground = "#5a4a3c",
    sun = "#ffe2b8",
    from = [-4, 6, 4],
    strong = 3,
    around = 6,
    fill = 0.6,
    background = true,
  } = {},
) {
  const colours = { sky, horizon, ground, sun };
  const uniforms = Object.fromEntries(
    Object.entries(colours).map(([name, colour]) => [name, { value: new THREE.Color(colour) }]),
  );
  uniforms.from = { value: new THREE.Vector3(...from).normalize() };
  uniforms.lamp = { value: 1 };
  const { from: way, lamp: _, ...tones } = uniforms;
  makeRoughFast({
    ...Object.fromEntries(Object.entries(tones).map(([name, { value }]) => [name, value])),
    from: way.value,
  });
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 32),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      vertexShader: `varying vec3 vAt; void main(){ vAt=position; gl_Position=projectionMatrix*vec4(mat3(modelViewMatrix)*position,1.); }`,
      fragmentShader: `varying vec3 vAt; uniform vec3 sky,horizon,ground,sun,from; uniform float lamp;
      void main(){ vec3 d=normalize(vAt); float y=d.y, s=max(0.,dot(d,from));
        vec3 c=y>0.?mix(horizon,sky,pow(min(1.,y*1.4),.6)):mix(horizon,ground,smoothstep(-.02,-.5,y));
        c+=sun*(pow(s,6.)*.25+pow(s,60.)*lamp); gl_FragColor=vec4(c,1.); }`,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -20;
  const room = new THREE.Scene();
  // In what is smooth, the lamp is seen as a bright soft window.
  uniforms.lamp.value = 6;
  room.add(dome);
  const maker = new THREE.PMREMGenerator(renderer);
  scene.environment = maker.fromScene(room, 0, 0.1, 10).texture;
  scene.environmentIntensity = fill;
  maker.dispose();
  uniforms.lamp.value = 0.6;
  if (background) scene.add(dome);
  scene.fog ??= new THREE.Fog(horizon, around * 2, around * 8);

  lens.corner = around * 0.08;
  const lamp = new THREE.DirectionalLight(sun, strong);
  lamp.position.set(...from).setLength(around * 2);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  Object.assign(lamp.shadow.camera, {
    ...{ left: -around, right: around, top: around, bottom: -around, near: 0.1, far: around * 5 },
  });
  lamp.shadow.radius = 3;
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = around * 0.004;
  scene.add(lamp, lamp.target);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return lamp;
}

/** What is solid throws a shadow and gets one, unless its maker chose otherwise. */
export function shadows(scene) {
  scene.traverse((thing) => {
    const [material] = [thing.material].flat();
    if (!thing.isMesh || !material?.isMeshStandardMaterial || thing.userData.shadow === false)
      return;
    thing.castShadow = !material.transparent;
    thing.receiveShadow = true;
  });
}
