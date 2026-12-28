// Copyright (c) MatchCut Studio contributors
// MIT https://github.com/vedantdhande04/matchcut-studio
import { cssFont } from "@picassio/render/fonts";
import { z } from "zod";
import { mix } from "../color.ts";
import { clamp01 as clamp } from "../ease.ts";
import { Icon, icon } from "../icons.ts";
import type { Stage } from "../stage.ts";
import { photoId, template, words } from "../template.ts";

const layouts = {
  cover: "Open with a single cut-out",
  card: "Pin a keepsake to a taped card",
  poster: "Frame an announcement in a block of colour",
  orbit: "Circle a subject with related objects",
  flight: "Follow a moving object across the shot",
  stamp: "Land a result on a seal",
  window: "Reveal a detail in a round window",
  type: "Close with oversized lettering",
};
const item = z.strictObject({ image: photoId.optional(), icon: Icon.optional() });
const content = z.strictObject({
  title: words(24),
  kicker: words(16).optional(),
  note: words(24).optional(),
  hero: item.optional(),
  props: z.array(item).max(4).optional(),
  background: z.strictObject({ image: photoId }).optional(),
});
export const collages = Object.entries(layouts).map(([mode, use]) =>
  template({
    id: `collage${mode[0]!.toUpperCase()}${mode.slice(1)}`,
    title: `Collage ${mode}`,
    variants: { [mode]: mode },
    useFor:
      use +
      ". Use 2 to 8 letters a line, give each shot one thing to look at and cut on the same shape.",
    content,
    example: { title: "BLOOM", kicker: "In season", hero: { icon: "flower" } },
    minMs: 900,
    idealMs: () => 2500,
    draw: drawCollage,
  }),
);

function drawCollage(s: Stage, a: z.infer<typeof content>) {
  const c = s.ctx,
    mode = s.variant,
    rad = Math.PI / 180;
  const wide = s.shape === "wide";
  const w = wide ? 2160 : 1080,
    h = wide ? 1200 : 1920;
  const scale = Math.min(s.w / w, (s.h * (s.captions ? 0.8 : 1)) / h);
  const ox = (s.w - w * scale) / 2,
    oy = (s.h * (s.captions ? 0.8 : 1) - h * scale) / 2;
  const { bg: ink, ink: paper, accent: red, accent2: gold } = s.colors;
  const blue = mix(ink, gold, 0.32);
  const t = s.t / 1000,
    d = s.durationMs / 1000,
    p = t / d;
  const q = (n: number) => s.arrive(1000 * n - 140, Math.min(580, d * 460));
  const bob = Math.sin(t * 3.5),
    sway = Math.cos(t * 2.7);
  const frame = mode === "card" || mode === "poster",
    flight = mode === "flight";
  const stamp = mode === "stamp",
    orbit = mode === "orbit",
    port = mode === "window",
    type = mode === "type";
  if (!s.overlay) {
    c.fillStyle = ink;
    c.fillRect(0, 0, s.w, s.h);
  }
  const bg = s.image(a.background?.image);
  if (bg) {
    const z = Math.max(s.w / bg.width, s.h / bg.height) * (1.1 + 0.05 * p);
    c.drawImage(
      bg.source,
      (s.w - bg.width * z) / 2 + 18 * s.u * sway,
      (s.h - bg.height * z) / 2 + 17 * s.u * bob,
      bg.width * z,
      bg.height * z,
    );
    c.fillStyle = `${ink}75`;
    c.fillRect(0, 0, s.w, s.h);
  }
  c.translate(ox, oy);
  c.scale(scale, scale);
  function move(x: number, y: number, angle: number, scale = 1) {
    c.save();
    c.translate(x, y);
    c.rotate(angle * rad);
    c.scale(scale, scale);
  }
  function circle(x: number, y: number, r: number, color: string) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  function band(x: number, y: number, bw: number, bh: number, fill: string, r = 0) {
    c.fillStyle = fill;
    c.beginPath();
    c.roundRect(x - bw / 2, y - bh / 2, bw, bh, r);
    c.fill();
  }
  function sparkle(x: number, y: number, diameter: number, angle: number, col: string) {
    move(x, y, angle, diameter);
    c.fillStyle = col;
    c.beginPath();
    c.moveTo(0, -1);
    for (let a = 0; a < 4; a++) {
      c.quadraticCurveTo(0.045, -0.055, 0.77, 0);
      c.rotate(Math.PI / 2);
    }
    c.closePath();
    c.fill();
    c.restore();
  }

  function photo(
    k: z.infer<typeof item>,
    x: number,
    y: number,
    width: number,
    maxH: number,
    angle: number,
    z: number,
    hero = false,
  ) {
    if (z <= 0) return;
    const pic = s.image(k.image);
    move(x, y, angle, z);
    c.shadowColor = "#0f142457";
    c.shadowBlur = 18 * scale;
    c.shadowOffsetY = 18 * scale;
    c.shadowOffsetX = -8 * scale;
    if (pic) {
      const ratio = Math.min(width / pic.width, maxH / pic.height);
      const pw = pic.width * ratio,
        ph = pic.height * ratio;
      c.drawImage(pic.source, -pw / 2, -ph / 2, pw, ph);
    } else {
      const r = Math.min(width, maxH) * (hero ? 0.39 : 0.32);
      circle(0, 0, r, paper);
      c.shadowColor = "transparent";
      circle(0, 0, r * 0.93, hero ? red : gold);
      icon(
        s,
        k.icon ?? "star",
        { x: -r * 0.68, y: -r * 0.68, w: r * 1.36, h: r * 1.36 },
        { color: s.textOn(hero ? red : gold), weight: 0.78 },
      );
    }
    c.restore();
  }
  const tx = wide ? 552 : 540,
    ty = wide ? 580 : port ? 1350 : type ? 900 : frame ? 510 : 490;
  const origin = wide ? 1560 : 540;
  const landing = q(0.015),
    settle = q(0.085),
    lead = q(0);
  const cx = origin + (flight ? 385 * (p - 0.5) : 32 * sway);
  const cy =
    (wide ? 600 : port ? 613 : flight ? 1120 : orbit ? 1100 : stamp ? 1155 : 1128) +
    bob * 29 +
    (flight ? 198 * (0.5 - p) : 0);
  const turn = flight
    ? -7 + bob * 6
    : stamp
      ? 14 - 13 * p
      : orbit
        ? 9 * sway
        : frame
          ? 6 * sway
          : -9 + 6 * bob;
  const angle =
    mode === "card"
      ? -5 + p * 4
      : mode === "poster"
        ? 3 - 5 * p
        : flight
          ? -7 + 3 * p
          : stamp
            ? -4
            : 0;
  if (frame) {
    move(w / 2, h / 2 + (1 - landing) * 940, angle, 0.91 + 0.04 * p);
    c.shadowColor = "#09172d6b";
    c.shadowBlur = s.w * 0.05;
    c.shadowOffsetY = s.w * 0.035;
    band(0, 0, wide ? 2100 : 1000, wide ? 1060 : 1570, paper, 4);
    c.shadowColor = "transparent";
    if (mode === "poster") {
      band(wide ? 510 : 0, wide ? 0 : 155, 920, 880, blue);
      circle(wide ? 510 : 10, wide ? 0 : 163, 321 + 10 * bob, gold);
    } else {
      band(0, 0, wide ? 2046 : 946, wide ? 1006 : 1516, ink);
      band(0, 0, wide ? 2037 : 937, wide ? 996 : 1506, paper);
      move(0, wide ? -515 : -773, 3);
      band(0, 0, 305, 84, `${gold}cb`);
      c.restore();
    }
    c.restore();
  }
  if (port || orbit || stamp || type) {
    move(type ? tx : cx, type ? (wide ? 580 : 938) : cy, 43 * p, Math.max(0.01, landing));
    if (stamp) {
      c.fillStyle = red;
      c.beginPath();
      for (let n = 0; n < 48; n++) {
        const r = n % 2 ? 421 : 485;
        c.lineTo(r * Math.cos((n * Math.PI) / 24), r * Math.sin((n * Math.PI) / 24));
      }
      c.closePath();
      c.fill();
    } else if (type) {
      circle(0, 0, 491, red);
    } else {
      circle(0, 0, port ? 470 : 408, paper);
      circle(0, 0, port ? 445 : 393, port ? blue : gold);
      c.strokeStyle = port ? gold : ink;
      c.lineWidth = 5;
      c.setLineDash([10, 24]);
      c.beginPath();
      c.arc(0, 0, port ? 414 : 368, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
  }
  if (flight) {
    move(cx, cy, 0);
    c.strokeStyle = paper;
    c.lineWidth = 10;
    c.lineCap = "round";
    c.setLineDash([22, 29]);
    c.lineDashOffset = -285 * t;
    c.beginPath();
    c.moveTo(-125, 60);
    c.bezierCurveTo(-850, 680, -160, -555, -1020, 108);
    c.stroke();
    c.restore();
  }

  const props = a.props ?? [{ icon: "leaf" }, { icon: "sun" }];
  function support(k: z.infer<typeof item>, b: number) {
    const phase = b * 1.57 + 2.58 + p * 1.17;
    const side = b % 2 ? 1 : -1;
    const z = 0.14 + 0.86 * Math.max(0, q(Math.min(0.26, 0.065 + b * 0.05)));
    const x = orbit
      ? origin + Math.cos(phase) * 404
      : origin + side * ((s.shape === "square" ? 640 : 420) + 47 * Math.sin(t * 2.4 + b));
    const y = orbit
      ? cy + Math.sin(phase) * 414
      : (wide ? 580 : port ? 606 : type ? 790 : 1010) +
        [357, -243, -275, 378][b]! +
        side * (p - 0.5) * 260;
    const span = flight ? (b === 1 ? 326 : 480) : orbit ? 274 : frame ? 248 : 338;
    photo(
      k,
      x + side * (1 - z) * 400,
      y + (flight && b === 1 ? 70 : 0),
      span,
      span,
      side * (18 * p - 8) + sway * 7,
      z,
    );
  }
  props.forEach((k, b) => {
    if (b % 2) support(k, b);
  });

  const [first = "", ...rest] = a.title
    .replaceAll("*", "")
    .toUpperCase()
    .split(/\s*\n\s*/);
  const lines = rest.length ? [first, rest.join(" ")] : [first];
  const title = lines[0]!;
  if (lines.length === 1 && title.length > 10 && title.includes(" ")) {
    const parts = title.split(" ");
    const cut = parts
      .map((_, b) => parts.slice(0, b).join(" ").length)
      .reduce(
        (n, v) => (v && Math.abs(v - title.length / 2) < Math.abs(n - title.length / 2) ? v : n),
        0,
      );
    if (cut) lines.splice(0, 1, title.slice(0, cut), title.slice(cut + 1));
  }

  const two = lines.length > 1;
  const size = (type ? 320 : frame ? 208 : 265) / (two ? 1.6 : 1);
  const backing = frame ? paper : type ? red : ink;
  const main = frame ? ink : type ? s.textOn(red) : paper;
  function letters(
    value: string,
    x: number,
    y: number,
    size: number,
    family: string,
    width: number,
    color: string,
    on: string,
    tilt = 0,
  ) {
    const text = value.replaceAll("*", "");
    move(x, y, tilt);
    c.font = cssFont(text, family, 400, size, s.region);
    c.textAlign = "center";
    c.textBaseline = "alphabetic";
    const m = c.measureText(text),
      z = Math.min(
        1,
        width / Math.max(1, m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight || 0),
      );
    c.scale(z, z);
    const italic = family === "Instrument Serif";
    if (italic) c.transform(1, 0, -0.21, 1, 0, 0);
    const baseline = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 || 0;
    if (family === "Anton") {
      c.fillStyle = frame ? `${red}6f` : `${ink}60`;
      c.fillText(text, 3, baseline + 9);
    }
    c.fillStyle = color;
    c.fillText(text, 0, baseline);
    c.restore();
    const box = {
      x: ox + (x - (m.width * z) / 2) * scale,
      y: oy + (y - size * z * 0.43) * scale,
      w: m.width * z * scale,
      h: size * z * 0.86 * scale,
    };
    s.records?.push({
      text,
      role: italic ? "label" : "hero",
      size: ((size * z) / s.u) * scale,
      minSize: 28,
      box,
      ink: box,
      color,
      on,
      opacity: 1,
      broken: false,
      prop: false,
    });
  }
  const lift = 75 * (1 - lead);
  if (a.kicker)
    letters(
      a.kicker,
      tx,
      ty - (frame ? 155 : type ? 238 : 195) + lift,
      frame ? 88 : 104,
      "Instrument Serif",
      730,
      main,
      backing,
      -3,
    );
  for (const [i, line] of lines.entries()) {
    const y = ty + (two ? (i - 0.5) * size : 0) + (1 - (i ? settle : lead)) * 75;
    letters(
      line,
      tx,
      y,
      size * (0.88 + 0.09 * lead + 0.055 * p),
      "Anton",
      frame ? 780 : 840,
      main,
      backing,
      angle + (1 - lead) * 8,
    );
  }
  if (!frame && !port && !type) {
    move(tx + 38, ty + 180, -2);
    c.strokeStyle = red;
    c.lineWidth = 16;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(-383, 8);
    c.quadraticCurveTo(-210, -25, -383 + 710 * clamp(settle), -4);
    c.stroke();
    c.restore();
  }

  const z = stamp ? 1 + (1 - landing) * 1.45 : 0.57 + 0.43 * settle + 0.06 * p;
  const x = flight ? cx - (1 - landing) * 970 : cx;
  const y = cy + (type && !wide ? 240 : 0) + (1 - settle) * (flight ? 100 : stamp ? -120 : 575);
  photo(
    a.hero ?? { icon: "flower" },
    x,
    y,
    type && !wide ? 431 : frame ? 812 : flight ? 1020 : orbit ? 737 : 942,
    type && !wide ? 394 : stamp ? 801 : frame ? 778 : 824,
    turn - 22 * (1 - landing),
    z,
    true,
  );
  props.forEach((k, b) => {
    if (!(b % 2)) support(k, b);
  });
  for (let b = 0; b < 4; b++) {
    const x = origin - 540 + [159, 882, 974, 122][b]!,
      y = (wide ? -550 : 0) + [812, 1497, 759, 1407][b]! + bob * (b + 1) * 9;
    sparkle(
      x,
      y,
      (36 + 17 * Math.cos(t * 6 + b * 4)) * clamp(settle),
      t * 36 + 44 * b,
      b % 2 ? gold : frame ? red : paper,
    );
  }

  if (a.note) {
    const msg = a.note.toUpperCase();
    const ny = wide ? 915 : port ? 1630 : frame ? 1570 : 1680;
    band(tx, ny, 810, 94, frame ? ink : paper, 6);
    letters(
      msg,
      tx,
      ny,
      48,
      s.theme.fonts.mono.family,
      742,
      frame ? paper : ink,
      frame ? ink : paper,
    );
  }
}
