// The middle of the oceans: the longest chain runs along these points.
const RIDGE = [
  [-18, 66],
  [-30, 58],
  [-34, 50],
  [-29, 40],
  [-40, 28],
  [-46, 16],
  [-30, 2],
  [-14, -8],
  [-13, -24],
  [-15, -40],
  [0, -54],
  [22, -52],
  [42, -42],
  [62, -30],
  [68, -22],
  [80, -36],
  [100, -48],
  [125, -50],
  [150, -60],
  [175, -63],
  [-160, -63],
  [-140, -56],
  [-118, -48],
  [-111, -34],
  [-113, -16],
  [-104, 0],
  [-105, 12],
  [-108, 22],
];
export default function Shot(props) {
  return props.t < props.at("circles") - 0.12 ? <Peaks {...props} /> : <Planet {...props} />;
}
function Peaks({ t }) {
  return (
    <>
      <Paint
        code={`vec3 paint(vec2 p){ return mix(vec3(.0,.03,.07), vec3(.03,.42,.55), smoothstep(-.25,.6,p.y)) + .1*clouds(p*4.+t*.2); }`}
      />
      <Space
        sharp={0.55}
        start={({ scene, camera }) => {
          scene.fog = new THREE.Fog("#0a5a70", 12, 62);
          const ground = new THREE.PlaneGeometry(70, 130, 110, 200);
          ground.rotateX(-Math.PI / 2);
          const spot = ground.attributes.position;
          const n = (x, z) => {
            const i = Math.floor(x),
              j = Math.floor(z),
              f = x - i,
              g = z - j,
              s = (a) => a * a * (3 - 2 * a),
              h = (a, b) => chance(a * 57.3 + b * 13.7, 1);
            return mix(
              mix(h(i, j), h(i + 1, j), s(f)),
              mix(h(i, j + 1), h(i + 1, j + 1), s(f)),
              s(g),
            );
          };
          for (let i = 0; i < spot.count; i++) {
            const x = spot.getX(i),
              z = spot.getZ(i),
              bend = 5 * Math.sin(z * 0.07);
            let high = 0;
            for (let k = 0, a = 1, f = 0.16; k < 5; k++, a *= 0.5, f *= 2.1)
              high += a * (1 - Math.abs(2 * n(x * f + 9 * k, z * f) - 1));
            const near = Math.exp(-(((x - bend) / 9) ** 2)),
              valley = Math.exp(-(((x - bend) / 1.3) ** 2));
            spot.setY(i, high * 4.6 * near + high * 0.7 - valley * 4.2 * near);
          }
          ground.computeVertexNormals();
          scene.add(
            new THREE.Mesh(
              ground,
              new THREE.MeshStandardMaterial({
                color: "#2b6d78",
                roughness: 0.95,
                flatShading: true,
              }),
            ),
          );
          const glow = [];
          for (let z = -65; z < 65; z += 1)
            glow.push(new THREE.Vector3(5 * Math.sin(z * 0.07), 1.5 + 0.3 * Math.sin(z), z));
          const lava = new THREE.Mesh(
            new THREE.TubeGeometry(new THREE.CatmullRomCurve3(glow), 300, 0.3, 6),
            new THREE.MeshBasicMaterial({ color: "#ff7a2a" }),
          );
          scene.add(lava);
          const sun = new THREE.DirectionalLight("#c9fbff", 3.2);
          sun.position.set(-8, 14, 4);
          scene.add(sun, new THREE.HemisphereLight("#7fe9ff", "#02131c", 0.9));
          const lamp = new THREE.PointLight("#ff6a1f", 160, 16);
          scene.add(lamp);
          return (now) => {
            const z = 52 - now * 11,
              x = 5 * Math.sin(z * 0.07);
            camera.fov = 52;
            camera.updateProjectionMatrix();
            camera.position.set(x + 1.6 * Math.sin(now * 1.3), 12.5 - 0.55 * now, z);
            camera.lookAt(5 * Math.sin((z - 22) * 0.07), 2.6, z - 22);
            camera.rotateZ(0.12 * Math.sin(now * 1.6));
            lamp.position.set(5 * Math.sin((z - 9) * 0.07), 3, z - 14);
          };
        }}
      />
      <Canvas
        draw={(pen) => {
          for (let i = 0; i < 90; i++) {
            const s = (chance(i) + t * (0.35 + 0.4 * chance(i, 1))) % 1,
              a = chance(i, 2) * 6.283,
              r = 40 + 1300 * s * s;
            pen.fillStyle = `rgba(210,250,255,${0.55 * s})`;
            pen.beginPath();
            pen.arc(540 + r * Math.cos(a), 900 + r * Math.sin(a), 2 + 7 * s, 0, 7);
            pen.fill();
          }
        }}
      />
    </>
  );
}
function Planet({ t, at, duration }) {
  const from = at("circles") - 0.12;
  return (
    <>
      <Paint
        code={`vec3 paint(vec2 p){ vec3 c=vec3(.01,.015,.05)+vec3(.02,.08,.16)*clouds(p*3.); float s=noise(p*95.); c+=smoothstep(.93,1.,s)*(.5+.5*sin(t*6.+s*90.)); return c+vec3(.05,.35,.6)*exp(-7.*abs(length(p)-.23)); }`}
      />
      <Space
        sharp={0.8}
        start={({ scene, camera }) => {
          const world = new THREE.Group();
          scene.add(world);
          world.add(
            new THREE.Mesh(
              new THREE.SphereGeometry(1, 72, 48),
              new THREE.MeshStandardMaterial({
                map: earthMap({ sea: "#0a4568", land: "#3f8f63", edge: "#a5edc0" }),
                roughness: 0.65,
              }),
            ),
          );
          const points = RIDGE.map(([lon, lat]) => onEarth(lon, lat, 1.012));
          const line = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 700, 0.02, 8);
          const wide = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 700, 0.05, 8);
          world.add(
            new THREE.Mesh(line, new THREE.MeshBasicMaterial({ color: "#ffb13d" })),
            new THREE.Mesh(
              wide,
              new THREE.MeshBasicMaterial({
                color: "#ff5a1f",
                transparent: true,
                opacity: 0.35,
                depthWrite: false,
              }),
            ),
          );
          const head = new THREE.Mesh(
            new THREE.SphereGeometry(0.045, 16, 12),
            new THREE.MeshBasicMaterial({ color: "#fff3c4" }),
          );
          world.add(head);
          const sun = new THREE.DirectionalLight("#ffffff", 3);
          sun.position.set(-2, 1.6, 3);
          scene.add(sun, new THREE.AmbientLight("#6fb7ff", 0.9));
          const curve = new THREE.CatmullRomCurve3(points);
          let last = 0;
          const turned = curve.getSpacedPoints(400).map(({ x, z }, i) => {
            let a = Math.atan2(x, z);
            while (i && a - last > Math.PI) a -= 2 * Math.PI;
            while (i && a - last < -Math.PI) a += 2 * Math.PI;
            last = a;
            return a;
          });
          return (now) => {
            const p = go(now, from, duration - from - 0.35, 0.04, 1, "smooth");
            for (const g of [line, wide])
              g.setDrawRange(0, Math.floor((g.index.count / 6) * p) * 6);
            const tip = curve.getPointAt(p);
            head.position.copy(tip);
            head.scale.setScalar(1 + 0.3 * Math.sin(now * 20));
            world.rotation.y = 0.25 - turned[Math.round(p * 400)];
            world.rotation.x = keys(now, [
              [from, 0.75],
              [from + 0.9, -0.35, "smooth"],
              [duration, -0.2],
            ]);
            camera.position.set(
              0,
              0,
              keys(now, [
                [from, 3.2],
                [from + 0.7, 5.6, "out"],
                [duration, 4.9],
              ]),
            );
            camera.lookAt(0, 0.0, 0);
          };
        }}
      />
      <Svg>
        <g
          transform={`translate(540 330) scale(${0.6 + 0.4 * spring(t, from + 0.35, 0.35)}) rotate(-2)`}
          opacity={go(t, from + 0.35, 0.1, 0, 1)}
        >
          <text
            textAnchor="middle"
            fill="#ffb13d"
            stroke="#02101c"
            strokeWidth="22"
            paintOrder="stroke"
            style={{ font: "400 170px Anton" }}
          >
            {(Math.round(go(t, from + 0.3, duration - from - 0.8, 0, 65)) * 1000).toLocaleString(
              "en",
            )}{" "}
            km
          </text>
        </g>
      </Svg>
    </>
  );
}
