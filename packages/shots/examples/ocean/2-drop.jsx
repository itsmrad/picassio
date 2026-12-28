// How deep: the same fall from far away, next to the tallest one on land.
const DARK = `vec3 paint(vec2 p){
  float d = p.y - deep;
  vec3 c = mix(vec3(.0,.012,.03), vec3(.03,.42,.58), smoothstep(-.75,.62,d));
  c += .05*clouds(p*5.+vec2(0.,t*.3));
  return c;
}`;
function Fall({ x, top, bottom, wide, t, count, seed }) {
  return (
    <Canvas
      draw={(pen) => {
        pen.globalCompositeOperation = "lighter";
        pen.lineCap = "round";
        for (let i = 0; i < count; i++) {
          const s = (chance(i, seed) + t * (0.35 + 0.3 * chance(i, 2))) % 1;
          const y = top + (bottom - top) * s ** 1.4,
            w = wide * (0.5 + 0.7 * s);
          const px = x + (chance(i, 3) - 0.5) * w;
          pen.strokeStyle = `rgba(190,240,255,${0.1 + 0.25 * chance(i, 4)})`;
          pen.lineWidth = 2 + wide * 0.05 * chance(i, 5);
          pen.beginPath();
          pen.moveTo(px, y);
          pen.lineTo(px, Math.min(bottom, y + 30 + 90 * s));
          pen.stroke();
        }
        for (let i = 0; i < 26; i++) {
          const s = (chance(i, 8) + t * 0.5) % 1,
            r = wide * (0.3 + 1.1 * s),
            side = (chance(i, 6) - 0.5) * wide * 3 * s;
          const g = pen.createRadialGradient(
            x + side,
            bottom - r * 0.3,
            0,
            x + side,
            bottom - r * 0.3,
            r,
          );
          g.addColorStop(0, `rgba(200,245,255,${0.22 * (1 - s)})`);
          g.addColorStop(1, "rgba(200,245,255,0)");
          pen.fillStyle = g;
          pen.fillRect(x + side - r, bottom - 2 * r, 2 * r, 2 * r);
        }
      }}
    />
  );
}
export default function Shot({ t, at, duration }) {
  const half = at("half"),
    dark = at("dark");
  const grow = go(t, 0.15, half + 0.35, 0, 1, "smooth");
  const deep = 60 + grow * 1230; // the turquoise bar sinks beside the fall
  const m = Math.round((grow * 3500) / 10) * 10;
  const zoom = keys(t, [
    [0, 1.7],
    [half + 0.5, 1, "smooth"],
    [dark, 1.03],
    [duration, 2.6, "in"],
  ]);
  const y = keys(t, [
    [0, 560],
    [half + 0.5, 960, "smooth"],
    [dark, 980],
    [duration, 1560, "in"],
  ]);
  const lights = 1 - 0.75 * go(t, dark - 0.35, 0.5, 0, 1);
  return (
    <>
      <Paint
        code={DARK}
        values={{ deep: go(t, 0, half + 0.5, -0.1, 0.12) + go(t, dark - 0.3, 0.8, 0, 0.55) }}
      />
      <Camera
        x={keys(t, [
          [0, 560],
          [half + 0.5, 540, "smooth"],
          [dark, 545],
          [duration, 660, "in"],
        ])}
        y={y}
        zoom={zoom}
      >
        <div style={{ opacity: lights }}>
          <Fall
            x={690}
            top={270}
            bottom={270 + 1270 * Math.max(0.12, grow)}
            wide={120}
            t={t}
            count={420}
            seed={1}
          />
          <Svg>
            <path
              fill="#03121c"
              d="M760 250 L1500 236 L1500 1700 L800 1700 L772 1500 L806 1240 L770 980 L800 700 L764 460Z"
            />
            <path d="M760 250 L1500 236" stroke="#2a8c98" strokeWidth="9" />
            <path
              fill="#02090f"
              d="M-500 1540 L300 1530 L640 1552 L900 1536 L1600 1545 L1600 2600 L-500 2600Z"
            />
          </Svg>
        </div>
        <Svg>
          <g opacity={Math.max(0, lights * 4 - 3)}>
            <rect x="560" y="270" width="12" height={deep} rx="6" fill="#ffd84a" />
            <path
              d={`M536 270h60M536 ${270 + deep}h60`}
              stroke="#ffd84a"
              strokeWidth="12"
              strokeLinecap="round"
            />
            <text
              x="520"
              y={Math.max(420, 200 + deep * 0.62)}
              textAnchor="end"
              fill="#ffd84a"
              style={{ font: "400 126px Anton" }}
            >
              {m.toLocaleString("en")} m
            </text>
          </g>
          <g
            opacity={go(t, half - 0.35, 0.25, 0, 1) * Math.max(0, lights * 4 - 3)}
            transform={`translate(0 ${go(t, half - 0.35, 0.4, 60, 0, "over")})`}
          >
            <path fill="#0b5a58" d="M40 1192 L150 1184 L160 1545 L40 1545Z" />
            <path d="M40 1192 L150 1184" stroke="#79e07f" strokeWidth="10" />
            <text x="60" y="1120" fill="#fff" style={{ font: "800 40px Montserrat" }}>
              tallest on land
            </text>
            <text x="60" y="1168" fill="#fff" style={{ font: "800 40px Montserrat" }}>
              979 m
            </text>
          </g>
        </Svg>
        {t > half - 0.35 && (
          <div style={{ opacity: lights }}>
            <Fall x={190} top={1190} bottom={1545} wide={36} t={t} count={90} seed={4} />
          </div>
        )}
        <Svg>
          <Sub
            x={600 + 210 * Math.sin(t * 0.9)}
            y={keys(t, [
              [0, 420],
              [half + 0.4, 900, "smooth"],
              [duration, 1570, "smooth"],
            ])}
            t={t}
            on={go(t, dark - 0.4, 0.15, 0, 1)}
          />
        </Svg>
      </Camera>
    </>
  );
}
function Sub({ x, y, t, on }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${6 * Math.sin(t * 2)}) scale(.62)`}>
      <defs>
        <linearGradient id="beam" x1="0" x2="1">
          <stop offset="0" stopColor="#fff6c8" stopOpacity="0" />
          <stop offset="1" stopColor="#fff6c8" stopOpacity=".85" />
        </linearGradient>
      </defs>
      <path
        d="M-70 10 L-560 -150 L-560 190 Z"
        fill="url(#beam)"
        transform="scale(1 1)"
        opacity={0.15 + 0.85 * on}
        style={{ transform: "none" }}
      />
      <ellipse cx="0" cy="0" rx="82" ry="52" fill="#ffb52e" />
      <path d="M-10 -50 h44 v-26 h-34z" fill="#e8921a" />
      <circle cx="-34" cy="-2" r="27" fill="#0d3245" stroke="#fff" strokeWidth="8" />
      <path d="M-48 -12 q10 -12 22 -8" stroke="#bff" strokeWidth="5" fill="none" />
      <path d="M78 -6 l30 -24 v52z" fill="#e8921a" />
      <ellipse
        cx="116"
        cy="0"
        rx="7"
        ry={30 * Math.abs(Math.cos(t * 16)) + 3}
        fill="#fff"
        opacity=".8"
      />
      <path d="M-60 34 q60 34 122 0" stroke="#c77412" strokeWidth="10" fill="none" />
    </g>
  );
}
