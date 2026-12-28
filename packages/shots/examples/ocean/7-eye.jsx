const DEEP = `vec3 paint(vec2 p){
  vec3 c = mix(vec3(.0,.008,.02), vec3(.01,.10,.17), smoothstep(-.5,.8,p.y+up));
  return c + .03*clouds(p*4.+t*.3);
}`;
export default function Shot({ t, at, duration }) {
  const dark = at("dark"),
    falling = at("falling");
  const opened = keys(t, [
    [0, 0],
    [falling + 0.25, 0],
    [dark + 0.05, 1, "over"],
    [dark + 0.55, 1],
    [dark + 0.64, 0.05, "in"],
    [dark + 0.76, 1, "out"],
  ]);
  const y = keys(t, [
    [0, 560],
    [falling, 1000, "smooth"],
    [duration, 960],
  ]);
  const zoom = keys(t, [
    [0, 1.5],
    [falling, 1, "smooth"],
    [dark, 0.92, "smooth"],
    [duration, 1.32, "in"],
  ]);
  const look = keys(t, [
    [0, -60],
    [dark, -60],
    [dark + 0.3, 40, "snap"],
    [dark + 0.8, 0, "snap"],
  ]);
  return (
    <>
      <Paint code={DEEP} values={{ up: go(t, 0, falling, 0.35, -0.1) }} />
      <Camera x={540} y={y} zoom={zoom} turn={2 * wander(t, 2)}>
        <Svg>
          <defs>
            <radialGradient id="iris">
              <stop offset="0" stopColor="#fff2a8" />
              <stop offset=".45" stopColor="#f5b82e" />
              <stop offset=".85" stopColor="#b8541a" />
              <stop offset="1" stopColor="#3b1208" />
            </radialGradient>
            <clipPath id="lids">
              <path
                d={`M130 1010 Q540 ${1010 - 620 * opened} 950 1010 Q540 ${1010 + 560 * opened} 130 1010Z`}
              />
            </clipPath>
          </defs>
          <g clipPath="url(#lids)">
            <rect x="0" y="500" width="1080" height="1000" fill="#d9cdb0" />
            <circle cx={540 + look} cy="1010" r="262" fill="url(#iris)" />
            {[...Array(40)].map((_, i) => {
              const a = (i / 40) * 6.283;
              return (
                <path
                  key={i}
                  d={`M${540 + look + 110 * Math.cos(a)} ${1010 + 110 * Math.sin(a)} L${540 + look + 245 * Math.cos(a)} ${1010 + 245 * Math.sin(a)}`}
                  stroke="#7a2f0c"
                  strokeWidth="6"
                  opacity=".45"
                />
              );
            })}
            <ellipse
              cx={540 + look}
              cy="1010"
              rx={44 + 60 * go(t, dark, 0.7, 1, 0)}
              ry="190"
              fill="#050308"
            />
            <circle cx={440 + look} cy="890" r="42" fill="#fff" opacity=".9" />
          </g>
          <path
            d={`M130 1010 Q540 ${1010 - 620 * opened} 950 1010 Q540 ${1010 + 560 * opened} 130 1010Z`}
            fill="none"
            stroke="#0d3a48"
            strokeWidth={26 * Math.min(1, opened * 4)}
          />
          {[0, 1, 2].map((i) => (
            <path
              key={i}
              d={`M${40 - i * 60} ${900 - i * 90} Q540 ${900 - 660 * opened - i * 95} ${1040 + i * 60} ${900 - i * 90}`}
              fill="none"
              stroke="#0b3442"
              strokeWidth="16"
              opacity={(0.7 - i * 0.2) * opened}
            />
          ))}
        </Svg>
        <Canvas
          draw={(pen) => {
            pen.globalCompositeOperation = "lighter";
            pen.lineCap = "round";
            const thin = 1 - 0.75 * Math.max(0, opened);
            for (let i = 0; i < 520; i++) {
              const s = (chance(i) + t * (0.32 + 0.3 * chance(i, 2))) % 1,
                x = 540 + (chance(i, 3) - 0.5) * (340 + 420 * s),
                yy = -250 + 2700 * s ** 1.3;
              pen.strokeStyle = `rgba(150,225,250,${(0.08 + 0.2 * chance(i, 4)) * thin})`;
              pen.lineWidth = 3 + 9 * chance(i, 5);
              pen.beginPath();
              pen.moveTo(x, yy);
              pen.lineTo(x, yy + 70 + 120 * s);
              pen.stroke();
            }
          }}
        />
        <Svg>
          <Turtle
            flip={t > dark + 0.2}
            t={t}
            x={keys(t, [
              [0, 470],
              [falling, 560, "smooth"],
              [dark + 0.15, 520, "smooth"],
              [dark + 0.5, 260, "snap"],
              [duration, 150, "in"],
            ])}
            y={keys(t, [
              [0, 420],
              [falling, 900, "smooth"],
              [dark + 0.15, 1010, "smooth"],
              [dark + 0.5, 640, "snap"],
              [duration, 560, "in"],
            ])}
            turn={keys(t, [
              [0, 50],
              [falling, 20],
              [dark + 0.1, 0],
              [dark + 0.35, 24, "snap"],
            ])}
          />
        </Svg>
      </Camera>
    </>
  );
}
function Turtle({ t, x, y, turn, flip }) {
  const paddle = 34 * Math.sin(t * 16);
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${flip ? -0.95 : 0.95} .95)`}>
      <g transform={`translate(62 26) rotate(${35 + paddle})`}>
        <path d="M0 0 Q26 60 -14 130 Q-50 70 -30 0Z" fill="#3fa37c" />
      </g>
      <g transform={`translate(-72 30) rotate(${48 - paddle})`}>
        <path d="M0 0 Q14 40 -14 78 Q-36 40 -24 0Z" fill="#348a69" />
      </g>
      <path d="M104 -4 Q150 -44 186 -10 Q200 18 166 32 Q130 40 100 24Z" fill="#54bd92" />
      <circle cx="164" cy="-6" r="14" fill="#fff" />
      <circle cx="167" cy="-5" r="6.5" fill="#101820" />
      <path d="M-120 24 Q-90 -84 10 -86 Q104 -80 124 24 Q0 56 -120 24Z" fill="#b8763a" />
      <path d="M-120 24 Q0 56 124 24 Q112 48 0 60 Q-108 50 -120 24Z" fill="#f0d59a" />
      <path
        d="M-60 -52 L-30 -10 L30 -12 L58 -56 M-30 -10 L-44 34 M30 -12 L46 32 M-92 -14 L-30 -10 M30 -12 L104 -14"
        stroke="#7d4a20"
        strokeWidth="7"
        fill="none"
      />
    </g>
  );
}
