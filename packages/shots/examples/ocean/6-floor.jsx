// A lamp slides over the sea floor. Then we go up, and see how little it lights.
const FLOOR = `vec3 paint(vec2 p){
  vec2 q = p*wide + vec2(sx, sy);
  float h = clouds(q*3.), k = clouds(q*3.+vec2(.02,.03));
  vec3 mud = mix(vec3(.30,.24,.20), vec3(.72,.62,.47), h) + (h-k)*7.;
  float stone = smoothstep(.72,.76,noise(q*7.)); mud = mix(mud, vec3(.32,.36,.42)+(h-k)*9., stone);
  float d = length(q-vec2(sx,sy)*1.-vec2(lx,ly));
  float lamp = smoothstep(.34,.05,d);
  float grid = max(smoothstep(.985,1.,abs(fract(q.x*.75+.5)*2.-1.)), smoothstep(.985,1.,abs(fract(q.y*.75+.5)*2.-1.)));
  vec3 night = vec3(.006,.035,.075)*(1.+far*2.2)*(.4+2.2*h) + vec3(.05,.28,.4)*grid*far;
  return night + mud*lamp*vec3(1.25,1.12,.85);
}`;
export default function Shot({ t, at, duration }) {
  const seen = at("seen"),
    less = at("less");
  const wide = keys(t, [
    [0, 0.75],
    [seen, 0.95, "smooth"],
    [less + 0.7, 8, "out"],
    [duration, 14],
  ]);
  const lx = keys(t, [
      [0, -0.12],
      [seen, 0.1, "smooth"],
      [less, 0.02, "smooth"],
      [duration, 0],
    ]),
    ly = keys(t, [
      [0, 0.04],
      [seen, -0.05, "smooth"],
      [less, 0.02, "smooth"],
    ]);
  const far = go(t, less - 0.1, 0.6, 0, 1);
  const px = (v) => (v * 1920) / wide;
  return (
    <>
      <Paint
        code={FLOOR}
        sharp={0.55}
        values={{ wide, lx, ly, far, sx: 0.12 * t + 3, sy: 5 + 0.05 * t }}
      />
      <Svg>
        <g
          transform={`translate(${540 + px(lx)} ${960 - px(ly)}) scale(${0.95 / wide})`}
          opacity={1 - far}
        >
          <Crab t={t} x={go(t, 0.25, seen + 0.4, -60, 300, "smooth")} seen={seen} />
        </g>
        <g
          transform={`translate(${540 + px(lx)} ${960 - px(ly)}) scale(${Math.max(0.16, 0.8 / wide)})`}
        >
          <ellipse cx="0" cy="-420" rx="118" ry="60" fill="#ffb52e" />
          <rect x="-26" y="-506" width="60" height="42" rx="12" fill="#e8921a" />
          <circle cx="0" cy="-420" r="32" fill="#0d3245" stroke="#fff" strokeWidth="9" />
          <path
            d="M-80 -376 L-150 -290 M80 -376 L150 -290"
            stroke="#c77412"
            strokeWidth="16"
            strokeLinecap="round"
          />
          <circle cx={120 * Math.sin(t * 7) * 0.05} cy="-352" r="22" fill="#fffbe0" />
        </g>
        <g opacity={go(t, less, 0.12, 0, 1)}>
          <circle
            cx={540 + px(lx)}
            cy={960 - px(ly)}
            r={px(0.42) + 26 + 8 * Math.sin(t * 9)}
            fill="none"
            stroke="#ffd84a"
            strokeWidth="9"
          />
          <path
            d={`M540 ${900 - px(0.42)} Q600 700 540 ${560}`}
            stroke="#ffd84a"
            strokeWidth="9"
            fill="none"
            strokeDasharray="400"
            strokeDashoffset={go(t, less, 0.35, 400, 0)}
          />
          <g
            transform={`translate(540 480) scale(${0.6 + 0.4 * spring(t, less + 0.1, 0.35)}) rotate(-2)`}
          >
            <text
              textAnchor="middle"
              fill="#ffd84a"
              stroke="#01070d"
              strokeWidth="22"
              paintOrder="stroke"
              style={{ font: "400 210px Anton" }}
            >
              under 1%
            </text>
          </g>
        </g>
      </Svg>
    </>
  );
}
function Crab({ t, x, seen }) {
  const fear = spring(t, seen - 0.25, 0.3);
  return (
    <g transform={`translate(${x} ${120 - 50 * fear * Math.abs(Math.sin(t * 9))}) scale(1.25)`}>
      {[-1, 1].map((s) =>
        [0, 1, 2].map((i) => (
          <path
            key={`${s}${i}`}
            d={`M${s * 70} ${10 + i * 12} l${s * (60 + 10 * Math.sin(t * 22 + i * 2))} ${-30 + i * 26} l${s * 26} ${60}`}
            stroke="#c9382f"
            strokeWidth="13"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )),
      )}
      {[-1, 1].map((s) => (
        <g
          key={s}
          transform={`translate(${s * 104} -46) rotate(${s * (14 + 30 * fear + 12 * Math.sin(t * 12))})`}
        >
          <path d="M0 40 L0 -10" stroke="#c9382f" strokeWidth="20" />
          <path
            d="M0 -4 q-42 -30 -18 -78 q6 30 18 34 q14 -8 18 -34 q26 50 -18 78z"
            fill="#f0564a"
          />
        </g>
      ))}
      <ellipse cx="0" cy="12" rx="98" ry="62" fill="#f0564a" />
      <path
        d="M-66 -10 q50 -40 110 -22"
        stroke="#ffb0a0"
        strokeWidth="12"
        fill="none"
        strokeLinecap="round"
      />
      {[-1, 1].map((s) => (
        <g key={s}>
          <path d={`M${s * 28} -40 v-26`} stroke="#c9382f" strokeWidth="11" />
          <circle cx={s * 28} cy="-74" r={20 + 5 * fear} fill="#fff" />
          <circle cx={s * 28} cy="-76" r="10" fill="#111" />
        </g>
      ))}
      <path d="M-18 34 q18 14 36 0" stroke="#7a1b16" strokeWidth="7" fill="none" />
    </g>
  );
}
