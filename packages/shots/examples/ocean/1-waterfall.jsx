const SEA = `vec3 paint(vec2 p){
  float d = p.y + fall;
  vec3 c = mix(vec3(.0,.035,.09), vec3(.02,.36,.52), smoothstep(-.9,.75,d));
  float a = p.x*1.5 + (p.y-1.1)*.32;
  float rays = clouds(vec2(a*7.+t*.12, t*.18)) * clouds(vec2(a*15.-t*.2, 3.));
  c += vec3(.25,.65,.7)*rays*1.3*smoothstep(-.5,.7,d);
  return c;
}`;
// The edge of the cliff is at (520, 700). Water comes from the left and falls over it.
const path = (s) =>
  s < 0.3
    ? [-260 + 780 * (s / 0.3), 690 - 20 * Math.sin(s * 9)]
    : [520 + 210 * (1 - Math.exp(-(s - 0.3) * 6)), 690 + 3100 * ((s - 0.3) / 0.7) ** 1.55];
function Water({ t }) {
  return (
    <Canvas
      draw={(pen) => {
        pen.globalCompositeOperation = "lighter";
        pen.lineCap = "round";
        for (let i = 0; i < 900; i++) {
          const speed = 0.2 + 0.12 * chance(i, 2);
          const s = (chance(i) + t * speed) % 1;
          const [x, y] = path(s);
          const [x2, y2] = path(Math.min(1, s + 0.018 + 0.02 * s));
          const wide = 60 + 190 * Math.max(0, s - 0.25);
          const off = (chance(i, 3) - 0.5) * wide * 2,
            up = s < 0.3 ? -Math.abs(off) * 0.9 : 0,
            side = s < 0.3 ? 0 : off;
          pen.strokeStyle = `rgba(${150 + 90 * chance(i, 5)},235,255,${0.1 + 0.22 * chance(i, 4)})`;
          pen.lineWidth = 3 + 12 * chance(i, 6);
          pen.beginPath();
          pen.moveTo(x + side, y + up);
          pen.lineTo(x2 + side, y2 + up);
          pen.stroke();
        }
        for (let i = 0; i < 46; i++) {
          // clouds of mud and foam that billow along the fall
          const s = (chance(i, 9) + t * 0.16) % 1,
            [x, y] = path(0.32 + s * 0.68);
          const r = 50 + 210 * s,
            a = 0.09 * Math.sin(Math.PI * s);
          const g = pen.createRadialGradient(
            x + 120 * chance(i, 7),
            y,
            0,
            x + 120 * chance(i, 7),
            y,
            r,
          );
          g.addColorStop(0, `rgba(190,245,255,${a})`);
          g.addColorStop(1, "rgba(190,245,255,0)");
          pen.fillStyle = g;
          pen.fillRect(x - 400, y - 400, 900, 800);
        }
      }}
    />
  );
}
const Rock = ({ d, fill }) => <path d={d} fill={fill} />;
export default function Shot({ t, at }) {
  const under = at("under");
  // Starts right at the edge, is pulled over it, and then falls with the water.
  const x = keys(t, [
    [0, 430],
    [under, 600, "smooth"],
    [3.6, 640],
  ]);
  const y = keys(t, [
    [0, 620],
    [1.0, 700, "smooth"],
    [under, 1150, "in"],
    [3.6, 2350, "smooth"],
  ]);
  const zoom = keys(t, [
    [0, 1.75],
    [1.0, 1.25, "smooth"],
    [under, 0.8, "smooth"],
    [3.6, 1.0],
  ]);
  return (
    <>
      <Paint code={SEA} values={{ fall: -(y - 700) / 2600 }} />
      <Camera x={x * 0.4 + 330} y={y * 0.45 + 420} zoom={zoom * 0.7 + 0.2}>
        <Svg>
          <Rock
            fill="#07344c"
            d="M-900 900 L-500 760 L-200 820 L60 700 L240 760 L330 1000 L300 1500 L380 2100 L340 4000 L-900 4000Z"
          />
          <Rock
            fill="#062b41"
            d="M1900 300 L1500 420 L1290 380 L1130 620 L1180 1100 L1060 1700 L1120 2500 L1080 4000 L1900 4000Z"
          />
        </Svg>
      </Camera>
      <Camera x={x} y={y} zoom={zoom} turn={2.5 * wander(t * 0.8, 3)}>
        <Water t={t} />
        <Svg>
          <defs>
            <linearGradient id="r" x1="0" x2="1">
              <stop offset="0" stopColor="#01070d" />
              <stop offset=".82" stopColor="#04202f" />
              <stop offset="1" stopColor="#0e4a5c" />
            </linearGradient>
          </defs>
          <path
            fill="url(#r)"
            d="M-1400 730 L-600 716 L-200 726 L120 706 L420 712 L520 700 L548 760 L520 900 L560 1080 L510 1300 L570 1520 L520 1800 L590 2100 L540 2500 L600 2900 L560 4200 L-1400 4200Z"
          />
          {[...Array(26)].map((_, i) => (
            <path
              key={i}
              d={`M${-300 + chance(i) * 760} ${800 + i * 105} l${60 + 90 * chance(i, 1)} ${24 * chance(i, 2)} l-20 ${40 + 60 * chance(i, 3)}`}
              fill="none"
              stroke="#0d3a4c"
              strokeWidth="7"
              opacity=".7"
            />
          ))}
          {[...Array(9)].map((_, i) => (
            <path
              key={i}
              d={`M${-420 + i * 105} 716 q${18 * Math.sin(t * 3 + i)} -60 ${70 + 26 * Math.sin(t * 2.6 + i)} -${90 + 50 * chance(i)}`}
              fill="none"
              stroke="#128068"
              strokeWidth="13"
              strokeLinecap="round"
            />
          ))}
        </Svg>
        <Diver t={t} under={under} />
      </Camera>
    </>
  );
}
// A turtle is swept over the edge, and paddles against it.
function Diver({ t, under }) {
  const x = keys(t, [
    [0, 330],
    [0.9, 560, "in"],
    [under, 800, "out"],
    [3.6, 760],
  ]);
  const y = keys(t, [
    [0, 560],
    [0.9, 600, "in"],
    [under, 1130, "in"],
    [3.6, 2300, "smooth"],
  ]);
  const turn =
    keys(t, [
      [0, -6],
      [0.8, 8],
      [1.4, 78, "smooth"],
      [under, 52],
      [3.6, 20],
    ]) +
    5 * Math.sin(t * 9);
  const paddle = 28 * Math.sin(t * 13);
  return (
    <Svg>
      <g transform={`translate(${x} ${y}) rotate(${turn}) scale(1.15)`}>
        <g transform={`translate(62 26) rotate(${35 + paddle})`}>
          <path d="M0 0 Q26 60 -14 130 Q-50 70 -30 0Z" fill="#3fa37c" />
        </g>
        <g transform={`translate(-72 30) rotate(${48 - paddle})`}>
          <path d="M0 0 Q14 40 -14 78 Q-36 40 -24 0Z" fill="#348a69" />
        </g>
        <path d="M104 -4 Q150 -44 186 -10 Q200 18 166 32 Q130 40 100 24Z" fill="#54bd92" />
        <circle cx="164" cy="-6" r="11" fill="#fff" />
        <circle cx="167" cy="-5" r="6.5" fill="#101820" />
        <path d="M176 18 Q164 24 152 20" stroke="#1b5a45" strokeWidth="4" fill="none" />
        <path d="M-120 24 Q-90 -84 10 -86 Q104 -80 124 24 Q0 56 -120 24Z" fill="#b8763a" />
        <path d="M-120 24 Q0 56 124 24 Q112 48 0 60 Q-108 50 -120 24Z" fill="#f0d59a" />
        <path
          d="M-60 -52 L-30 -10 L30 -12 L58 -56 M-30 -10 L-44 34 M30 -12 L46 32 M-92 -14 L-30 -10 M30 -12 L104 -14"
          stroke="#7d4a20"
          strokeWidth="7"
          fill="none"
        />
        <path
          d="M-76 -40 Q-30 -80 34 -74"
          stroke="#e8ab68"
          strokeWidth="9"
          fill="none"
          strokeLinecap="round"
        />
      </g>
    </Svg>
  );
}
