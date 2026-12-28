const REEF = `vec3 paint(vec2 p){
  vec3 c = mix(vec3(.02,.10,.16), vec3(.05,.52,.55), smoothstep(-.6,.7,p.y+.15*clouds(p*3.)));
  float net = 1.-abs(noise(p*9.+t*.5)-noise(p*9.-t*.4+7.))*3.;
  c += vec3(.4,.9,.8)*pow(max(0.,net),6.)*.18*smoothstep(-.3,.5,p.y);
  return c + flash*vec3(1.,.8,.5)*exp(-3.*length(p-vec2(-.12,.02)));
}`;
const SUN = `vec3 paint(vec2 p){
  float r = length(p), k = size0*(1.+.015*sin(t*40.));
  vec2 q = p/k; float z = sqrt(max(0.,1.-dot(q,q)));
  float f = clouds(q*3.2/(1.+z)+vec2(t*.55,-t*.3)) + .55*clouds(q*8.-t*.9);
  vec3 fire = mix(vec3(.85,.13,.02), vec3(1.,.62,.08), smoothstep(.35,.8,f));
  fire = mix(fire, vec3(1.,.97,.75), smoothstep(.72,1.1,f)) * (.55+.6*z);
  float rim = exp(-max(0.,r-k)*9.);
  vec3 sea = vec3(.01,.06,.10) + vec3(1.,.42,.08)*rim*(.75+.35*clouds(vec2(atan(p.y,p.x)*3.,r*6.-t*2.)));
  return mix(sea, fire, smoothstep(k+.004,k-.004,r));
}`;
export default function Shot({ t, at, duration }) {
  const snap = at("snaps"),
    bubble = at("bubble"),
    hot = at("hot");
  if (t >= bubble) {
    const size0 = keys(t, [
      [bubble, 0.05],
      [bubble + 0.35, 0.2, "over"],
      [hot, 0.22],
      [hot + 0.4, 0.27, "over"],
      [duration, 0.31],
    ]);
    return (
      <>
        <Paint code={SUN} values={{ size0 }} sharp={0.6} />
        <Canvas
          draw={(pen) => {
            pen.globalCompositeOperation = "lighter";
            for (let i = 0; i < 120; i++) {
              const s = (chance(i) + (t - bubble) * (0.5 + 0.5 * chance(i, 1))) % 1,
                a = chance(i, 2) * 6.283 + s;
              const r = 1920 * size0 * (0.98 + 1.1 * s),
                x = 540 + r * Math.cos(a),
                y = 960 + r * Math.sin(a);
              pen.fillStyle = `rgba(255,${150 + 90 * chance(i, 3)},70,${0.8 * (1 - s)})`;
              pen.beginPath();
              pen.arc(x, y, 3 + 9 * chance(i, 4) * (1 - s), 0, 7);
              pen.fill();
            }
          }}
        />
        <Svg>
          <g
            opacity={go(t, hot, 0.1, 0, 1)}
            transform={`translate(540 ${330}) scale(${0.6 + 0.4 * spring(t, hot, 0.35)}) rotate(-3)`}
          >
            <text
              textAnchor="middle"
              fill="#fff"
              stroke="#3a0d02"
              strokeWidth="22"
              paintOrder="stroke"
              style={{ font: "400 200px Anton" }}
            >
              4,400 °C
            </text>
          </g>
        </Svg>
      </>
    );
  }
  const open = keys(t, [
    [0, 18],
    [snap - 0.12, 46, "smooth"],
    [snap + 0.02, 0, "in"],
    [snap + 0.3, 3],
  ]);
  const hit = t - snap,
    kick = hit > 0 ? Math.exp(-hit * 5) : 0;
  return (
    <>
      <Paint code={REEF} values={{ flash: kick * 2.2 }} />
      <Camera
        x={
          keys(t, [
            [0, 560],
            [snap - 0.1, 440, "smooth"],
            [bubble, 360],
          ]) +
          26 * kick * Math.sin(t * 90)
        }
        y={
          keys(t, [
            [0, 1010],
            [snap, 980, "smooth"],
          ]) +
          22 * kick * Math.cos(t * 80)
        }
        zoom={keys(t, [
          [0, 1.0],
          [snap - 0.1, 1.16, "smooth"],
          [snap + 0.12, 1.28, "snap"],
          [bubble, 1.36],
        ])}
        turn={-3 * kick}
      >
        <Svg>
          {[...Array(9)].map((_, i) => (
            <path
              key={i}
              d={`M${-250 + i * 190} 1750 q${40 * Math.sin(t * 2 + i)} -200 ${50 * Math.sin(t * 1.7 + i)} -${240 + 260 * chance(i)}`}
              stroke={["#d1495b", "#7d3c98", "#e07a3f"][i % 3]}
              strokeWidth={46}
              strokeLinecap="round"
              fill="none"
            />
          ))}
          <path
            d="M-400 1560 Q-100 1470 240 1540 T900 1530 T1600 1560 V2600 H-400Z"
            fill="#c9a06a"
          />
          <path d="M-400 1610 Q0 1540 420 1600 T1600 1610 V2600 H-400Z" fill="#a47c4c" />
          <Shrimp t={t} open={open} kick={kick} walk={go(t, 0, snap - 0.1, 210, 0, "out")} />
          {hit > 0 &&
            [0, 0.05, 0.12].map((late, i) => {
              const p = Math.max(0, hit - late);
              return (
                <circle
                  key={i}
                  cx={170 - 60 * p}
                  cy="980"
                  r={60 + 1900 * p}
                  fill="none"
                  stroke="#eaffff"
                  strokeWidth={Math.max(0, 34 - 60 * p)}
                  opacity={Math.max(0, 0.9 - 1.9 * p)}
                />
              );
            })}
          {hit > 0 && (
            <circle
              cx={168 - 50 * hit}
              cy="980"
              r={30 + 60 * go(t, snap, 0.3, 0, 1, "over")}
              fill="#fff3b8"
              stroke="#ff9a2e"
              strokeWidth="14"
            />
          )}
        </Svg>
      </Camera>
    </>
  );
}
function Shrimp({ t, open, kick, walk }) {
  const leg = (i) => 16 * Math.sin(t * 14 + i * 1.6) * (walk > 2 ? 1 : 0.25);
  return (
    <g transform={`translate(${walk + 60 * kick} ${10 * Math.sin(t * 6)})`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <path
          key={i}
          d={`M${600 + i * 62} 1250 l${-26 + leg(i)} 120 l${30 + leg(i)} 160`}
          stroke="#c04a2c"
          strokeWidth="18"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      <path
        d={`M470 1010 q-160 -260 -${330 + 30 * Math.sin(t * 5)} -${430 + 30 * Math.sin(t * 4)} M500 1000 q-40 -330 ${120 + 40 * Math.sin(t * 4.4)} -520`}
        stroke="#ffb199"
        strokeWidth="9"
        fill="none"
      />
      {[0, 1, 2, 3, 4].map((i) => {
        const a = 0.5 + i * 0.34 + 0.05 * Math.sin(t * 6),
          x = 790 + 210 * Math.sin(a) * (0.55 + i * 0.12),
          y = 1010 + 120 * i ** 1.2 * 0.55;
        return (
          <ellipse
            key={i}
            cx={x}
            cy={y}
            rx={128 - i * 13}
            ry={112 - i * 11}
            fill={i % 2 ? "#f0704a" : "#ff8a5f"}
            stroke="#c04a2c"
            strokeWidth="8"
          />
        );
      })}
      <path
        d={`M905 1350 q120 -20 170 ${70 + 20 * Math.sin(t * 7)} q-90 60 -190 20z`}
        fill="#ff8a5f"
        stroke="#c04a2c"
        strokeWidth="8"
      />
      <path
        d="M400 1080 Q430 900 640 890 Q800 900 830 1060 Q800 1230 620 1240 Q440 1230 400 1080Z"
        fill="#ff8a5f"
        stroke="#c04a2c"
        strokeWidth="10"
      />
      <path
        d="M520 930 Q640 890 760 960"
        stroke="#ffd0b8"
        strokeWidth="20"
        fill="none"
        strokeLinecap="round"
      />
      <path d="M560 930 l6 -84" stroke="#c04a2c" strokeWidth="18" />
      <circle cx="568" cy="826" r="40" fill="#fff" />
      <circle cx="554" cy="830" r={23 - 6 * kick} fill="#1b1022" />
      <g transform="translate(6 -30)">
        <path d="M480 960 l-30 -70" stroke="#c04a2c" strokeWidth="18" />
        <circle cx="446" cy="876" r="44" fill="#fff" />
        <circle cx={432} cy={880} r={26 - 6 * kick} fill="#1b1022" />
        <circle cx="424" cy="868" r="8" fill="#fff" />
      </g>
      <path d="M430 1110 q30 26 70 14" stroke="#8a2e18" strokeWidth="9" fill="none" />
      {/* the great claw, with one finger that snaps shut */}
      <g transform={`translate(-34 74) rotate(${-10 + 12 * kick} 560 1080)`}>
        <path
          d="M600 1090 Q520 1160 470 1090"
          stroke="#e8623c"
          strokeWidth="70"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d="M520 1000 Q560 1120 440 1150 Q330 1170 250 1090 Q200 1030 180 960 Q250 1000 330 985 Q420 960 520 1000Z"
          fill="#ff6a3d"
          stroke="#a93a1c"
          strokeWidth="10"
        />
        <g transform={`rotate(${open} 440 985)`}>
          <path
            d="M500 1010 Q500 880 380 850 Q260 840 180 940 Q260 935 330 965 Q420 990 500 1010Z"
            fill="#ff8658"
            stroke="#a93a1c"
            strokeWidth="10"
          />
          <path
            d="M450 910 Q380 870 290 882"
            stroke="#ffd0b8"
            strokeWidth="14"
            fill="none"
            strokeLinecap="round"
          />
        </g>
        <path
          d="M470 1100 Q380 1130 300 1080"
          stroke="#ffb08a"
          strokeWidth="14"
          fill="none"
          strokeLinecap="round"
        />
      </g>
    </g>
  );
}
