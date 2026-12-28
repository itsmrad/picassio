const NIGHT = `vec3 paint(vec2 p){
  vec3 c = mix(vec3(.05,.01,.10), vec3(.10,.10,.34), smoothstep(-.6,.6,p.y+.2*clouds(p*2.+t*.1)));
  c += vec3(.55,.12,.5)*warm*exp(-5.*length(p-vec2(0.,my)));
  return c;
}`;
/** size 1 is the grown one, old goes from 0 to 1. */
function Jelly({ pen, x, y, size, old, t, turn = 0 }) {
  const beat = Math.sin(t * (6 - 3.5 * old)),
    squeeze = 1 + 0.16 * beat * (1 - 0.5 * old);
  const w = 250 * size * squeeze,
    h = 270 * size * (2 - squeeze) * (1 - 0.22 * old);
  const hue = 325 - 285 * 0,
    light = 66 - 22 * old,
    full = 85 - 60 * old;
  pen.save();
  pen.translate(x, y);
  pen.rotate(turn);
  pen.lineCap = "round";
  pen.globalCompositeOperation = "lighter";
  const n = 22;
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * 2 - 1,
      long = (420 + 260 * chance(i)) * size * (1 - 0.45 * old);
    pen.beginPath();
    pen.moveTo(u * w * 0.86, 0);
    for (let k = 1; k <= 14; k++) {
      const s = k / 14;
      pen.lineTo(
        u * w * (0.86 - 0.3 * s) + 46 * size * s * Math.sin(t * 5 - s * 5 + i * 0.7),
        long * s * (0.9 + 0.1 * beat),
      );
    }
    pen.strokeStyle = `hsla(${hue + 25 * u},${full}%,${light + 8}%,${0.5 - 0.15 * old})`;
    pen.lineWidth = 5 * size + 1;
    pen.stroke();
  }
  pen.globalCompositeOperation = "source-over";
  const g = pen.createRadialGradient(-w * 0.25, -h * 0.65, 10, 0, -h * 0.3, w * 1.25);
  g.addColorStop(0, `hsla(${hue + 20},${full}%,${light + 26}%,.95)`);
  g.addColorStop(0.55, `hsla(${hue},${full}%,${light}%,.78)`);
  g.addColorStop(1, `hsla(${hue - 30},${full}%,${light - 26}%,.85)`);
  pen.fillStyle = g;
  pen.beginPath();
  pen.moveTo(-w, 0);
  pen.bezierCurveTo(-w * 1.05, -h * 1.25, w * 1.05, -h * 1.25, w, 0);
  for (let i = 0; i < 8; i++) {
    const a = w - (i + 0.5) * (w / 4),
      b = w - (i + 1) * (w / 4);
    pen.quadraticCurveTo(a, 34 * size * (1 + 0.5 * beat), b, 0);
  }
  pen.fill();
  pen.strokeStyle = `hsla(${hue},100%,88%,.75)`;
  pen.lineWidth = 5 * size;
  pen.stroke();
  pen.fillStyle = `hsla(15,${full + 10}%,62%,.9)`;
  pen.beginPath();
  pen.ellipse(0, -h * 0.42, w * 0.3, h * 0.26, 0, 0, 7);
  pen.fill();
  const lid = 1 - 0.55 * old,
    e = 30 * size;
  for (const s of [-1, 1]) {
    pen.fillStyle = "#fff";
    pen.beginPath();
    pen.ellipse(s * w * 0.36, -h * 0.24, e, e * lid, 0, 0, 7);
    pen.fill();
    pen.fillStyle = "#1a0b26";
    pen.beginPath();
    pen.ellipse(s * w * 0.36 + 3, -h * 0.23, e * 0.58, e * 0.62 * lid, 0, 0, 7);
    pen.fill();
  }
  pen.strokeStyle = "#1a0b26";
  pen.lineWidth = 6 * size;
  pen.beginPath();
  pen.arc(
    0,
    -h * (old > 0.5 ? 0.0 : 0.17),
    22 * size,
    old > 0.5 ? 3.5 : 0.4,
    old > 0.5 ? 5.9 : 2.7,
  );
  pen.stroke();
  if (old > 0.2) {
    pen.strokeStyle = `rgba(30,10,40,${0.5 * old})`;
    pen.lineWidth = 6;
    for (let i = 0; i < 4; i++) {
      pen.beginPath();
      pen.arc(0, h * 0.1, w * (0.62 + 0.09 * i), 4.2, 5.2);
      pen.stroke();
    }
  }
  pen.restore();
}
/** The baby is a stalk that holds on to a rock, with its arms up. */
function Polyp({ pen, x, y, size, t }) {
  pen.fillStyle = "#2b1746";
  pen.beginPath();
  pen.moveTo(x - 1200, y + 900);
  pen.bezierCurveTo(x - 700, y + 60, x - 260, y - 10, x, y);
  pen.bezierCurveTo(x + 300, y + 10, x + 700, y + 130, x + 1200, y + 900);
  pen.fill();
  pen.save();
  pen.translate(x, y + 6);
  pen.scale(size * (1 + 0.05 * Math.sin(t * 9)), size * (1 - 0.06 * Math.sin(t * 9)));
  pen.rotate(0.13 * Math.sin(t * 4));
  pen.lineCap = "round";
  for (let i = 0; i < 9; i++) {
    const u = i / 4 - 1,
      sway = 26 * Math.sin(t * 6 + i);
    pen.strokeStyle = i % 2 ? "#ff9ad8" : "#ffc2ea";
    pen.lineWidth = 13;
    pen.beginPath();
    pen.moveTo(u * 74, -206);
    pen.quadraticCurveTo(u * 130, -290, u * 150 + sway, -350 + 60 * u * u);
    pen.stroke();
  }
  const g = pen.createLinearGradient(0, -230, 0, 0);
  g.addColorStop(0, "#ff8ed6");
  g.addColorStop(1, "#b23c9c");
  pen.fillStyle = g;
  pen.beginPath();
  pen.moveTo(-40, 0);
  pen.bezierCurveTo(-24, -70, -100, -110, -88, -214);
  pen.quadraticCurveTo(0, -250, 88, -214);
  pen.bezierCurveTo(100, -110, 24, -70, 40, 0);
  pen.fill();
  for (const s of [-1, 1]) {
    pen.fillStyle = "#fff";
    pen.beginPath();
    pen.arc(s * 34, -160, 23, 0, 7);
    pen.fill();
    pen.fillStyle = "#1a0b26";
    pen.beginPath();
    pen.arc(s * 34, -163, 13, 0, 7);
    pen.fill();
    pen.fillStyle = "#fff";
    pen.beginPath();
    pen.arc(s * 34 + 5, -168, 5, 0, 7);
    pen.fill();
  }
  pen.strokeStyle = "#5b1450";
  pen.lineWidth = 6;
  pen.beginPath();
  pen.arc(0, -130, 14, 0.3, 2.8);
  pen.stroke();
  pen.restore();
}
export default function Shot({ t, at, duration }) {
  const old = at("old"),
    turns = at("turns"),
    baby = at("baby");
  const age = keys(t, [
    [0, 0],
    [old - 0.25, 0.1],
    [old + 0.45, 1, "smooth"],
  ]);
  const y = keys(t, [
    [0, 1500],
    [old - 0.2, 830, "out"],
    [turns, 1080, "smooth"],
  ]);
  const flash = t > turns ? Math.exp(-26 * (t - turns - 0.45) ** 2) : 0;
  const born = t >= turns + 0.45;
  const zoom = keys(t, [
    [0, 1.35],
    [old - 0.2, 0.95, "smooth"],
    [turns, 1.18, "smooth"],
    [turns + 0.45, 2.1, "in"],
    [baby, 1.5, "over"],
    [duration, 1.75],
  ]);
  return (
    <>
      <Paint
        code={NIGHT}
        values={{
          warm: 0.6 + 2.6 * flash - 0.3 * age * (born ? 0 : 1),
          my: (960 - (born ? 940 : y)) / 1920,
        }}
      />
      <Camera
        x={540}
        y={
          born
            ? 940
            : keys(t, [
                [0, 1150],
                [old, 900, "smooth"],
                [turns, 1040, "smooth"],
              ])
        }
        zoom={zoom}
        turn={3 * wander(t, 5)}
      >
        <Canvas
          draw={(pen) => {
            for (let i = 0; i < 70; i++) {
              const yy = ((chance(i) * 2300 - t * (60 + 120 * chance(i, 1)) + 4000) % 2300) - 200;
              pen.fillStyle = `rgba(190,170,255,${0.15 + 0.4 * chance(i, 3)})`;
              pen.beginPath();
              pen.arc(
                chance(i, 2) * 1300 - 110 + 20 * Math.sin(t * 2 + i),
                yy,
                2 + 6 * chance(i, 4),
                0,
                7,
              );
              pen.fill();
            }
            if (!born) {
              const s = keys(t, [
                [0, 1.05],
                [turns, 1],
                [turns + 0.45, 0.08, "in"],
              ]);
              Jelly({
                pen,
                x: 540 + 40 * Math.sin(t * 2),
                y,
                size: s,
                old: age,
                t,
                turn: 0.12 * Math.sin(t * 2.2) + go(t, turns, 0.45, 0, 9, "in"),
              });
            } else {
              const p = t - turns - 0.45;
              for (let i = 0; i < 60; i++) {
                const a = chance(i) * 6.283,
                  r = 900 * (1 - Math.exp(-p * 3)) * (0.3 + 0.7 * chance(i, 1));
                pen.fillStyle = `rgba(255,${160 + 80 * chance(i, 2)},220,${Math.max(0, 1 - p * 1.1)})`;
                pen.beginPath();
                pen.arc(540 + r * Math.cos(a), 940 + r * Math.sin(a), 4 + 12 * chance(i, 3), 0, 7);
                pen.fill();
              }
              const s = 0.42 * spring(t, turns + 0.45, 0.4, 0.6);
              Polyp({ pen, x: 540, y: 1120, size: Math.max(0.01, s / 0.42), t });
            }
            if (flash > 0.02) {
              const g = pen.createRadialGradient(540, 960, 0, 540, 960, 700);
              g.addColorStop(0, `rgba(255,235,250,${flash})`);
              g.addColorStop(1, "rgba(255,120,220,0)");
              pen.fillStyle = g;
              pen.fillRect(-300, 0, 1700, 1920);
            }
          }}
        />
      </Camera>
    </>
  );
}
