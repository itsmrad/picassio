import type * as THREE from "three";
import { belt, button, cloth, type Draw, dark, GOLD, light, path, piece, seam } from "./clothes.ts";
import type { Pen } from "./drawn.ts";
import type { Dressed } from "./dress.ts";
import { box, group, mesh, paint } from "./parts.ts";
import { sheet, solid } from "./sculpt.ts";
import { mix, seeded } from "./sums.ts";

/** What is worn at a court and in an army: gowns, uniforms, and armour. In a gown `legs` is the sash. */

const SILVER = "#cfd6e2";
const STEEL = "#98a4b8";

const diamond = (pen: Pen, x: number, y: number, r: number, colour: string) =>
  piece(pen, [x, y - r * 1.25, x + r, y, x, y + r * 1.25, x - r, y], colour);

/** A bodice that leaves the neck free, with seams that meet at the waist. */
function bodice({ top, trim, skin, eyes }: Dressed): Draw {
  return (pen, side, w, h) => {
    cloth(pen, w, h, top, `gown${side}`, 0);
    const mid = w / 2;
    if (side === "side") return seam(pen, [mid, 0.1, mid, h], top);
    const deep = side === "front" ? 0.27 : 0.16;
    pen.fillStyle = skin;
    pen.beginPath();
    pen.moveTo(mid - 0.38, 0);
    pen.bezierCurveTo(mid - 0.36, deep * 1.05, mid - 0.14, deep * 1.2, mid, deep * 0.86);
    pen.bezierCurveTo(mid + 0.14, deep * 1.2, mid + 0.36, deep * 1.05, mid + 0.38, 0);
    pen.fill();
    pen.strokeStyle = trim;
    pen.lineWidth = 0.024;
    pen.stroke();
    for (const s of [-1, 1])
      for (const [from, to] of [
        [0.3, 0.13],
        [0.5, 0.3],
      ] as const)
        path(pen, [mid + s * from, 0.3, mid + s * to, h - 0.06], trim, 0.02);
    if (side === "back") {
      for (let y = 0.26; y < h - 0.2; y += 0.11)
        path(pen, [mid - 0.08, y, mid + 0.08, y + 0.08], trim, 0.014);
      return;
    }
    for (const y of [0.46, 0.64, 0.82]) diamond(pen, mid, y, 0.036, trim);
    // A stone on a thin chain, in the colour of the eyes.
    pen.strokeStyle = light(trim, 0.2);
    pen.lineWidth = 0.011;
    pen.beginPath();
    pen.moveTo(mid - 0.24, 0);
    pen.quadraticCurveTo(mid, 0.27, mid + 0.24, 0);
    pen.stroke();
    diamond(pen, mid, 0.165, 0.036, light(eyes, 0.25));
  };
}

function tunic({ top, trim, hatColour }: Dressed): Draw {
  return (pen, side, w, h) => {
    cloth(pen, w, h, top, `uniform${side}`, 2);
    const mid = w / 2;
    if (side === "side") seam(pen, [mid, 0.1, mid, h], top);
    if (side === "back") {
      path(pen, [mid, 0, mid, h], dark(top, 0.5), 0.012);
      for (const s of [-1, 1]) path(pen, [mid + s * 0.3, 0, mid + s * 0.17, h], trim, 0.016);
    }
    if (side === "front") {
      // A flap that is buttoned on both sides.
      piece(
        pen,
        [mid - 0.33, 0.02, mid + 0.33, 0.02, mid + 0.22, h - 0.16, mid - 0.22, h - 0.16],
        light(top, 0.05),
        trim,
      );
      for (const s of [-1, 1]) {
        path(pen, [mid + s * 0.33, 0.02, mid + s * 0.22, h - 0.16], trim, 0.026);
        for (const [i, y] of [0.2, 0.42, 0.64].entries())
          button(pen, mid + s * (0.22 - i * 0.03), y, SILVER, 0.042);
      }
      const colours = [
        [hatColour, "#f2f2f2"],
        ["#2f6fd0", "#f2c53d"],
        ["#3a9a5a", "#f2f2f2"],
      ] as const;
      for (const [i, [a, b]] of colours.entries()) {
        const x = mid + 0.335 + i * 0.072;
        pen.fillStyle = a;
        pen.fillRect(x - 0.028, 0.3, 0.056, 0.12);
        pen.fillStyle = b;
        pen.fillRect(x - 0.009, 0.3, 0.018, 0.12);
        button(pen, x, 0.46, i === 1 ? SILVER : GOLD, 0.036);
      }
    }
    belt(pen, side, w, h - 0.17, dark(trim, 0.45));
  };
}

function steel(pen: Pen, w: number, h: number, colour: string) {
  const across = pen.createLinearGradient(0, 0, w, 0);
  for (const [k, tone] of [
    [0, dark(colour, 0.5)],
    [0.28, light(colour, 0.35)],
    [0.5, colour],
    [0.72, light(colour, 0.16)],
    [1, dark(colour, 0.5)],
  ] as const)
    across.addColorStop(k, tone);
  pen.fillStyle = across;
  pen.fillRect(0, 0, w, h);
}
function breastplate({ top, trim, sign }: Dressed): Draw {
  return (pen, side, w, h) => {
    steel(pen, w, h, STEEL);
    const mid = w / 2;
    if (side === "side") {
      for (const y of [0.3, 0.62]) path(pen, [0, y, w, y], dark(STEEL, 0.65), 0.03);
      return;
    }
    path(pen, [mid, 0.1, mid, h - 0.1], light(STEEL, 0.6), 0.016);
    path(pen, [mid + 0.016, 0.1, mid + 0.016, h - 0.1], dark(STEEL, 0.5), 0.014);
    for (const y of [0.62, 0.78])
      path(pen, [0.04, y - 0.06, mid, y, w - 0.04, y - 0.06], dark(STEEL, 0.55), 0.014);
    path(pen, [0.1, 0.03, mid - 0.2, 0.1, mid + 0.2, 0.1, w - 0.1, 0.03], trim, 0.036);
    for (const x of [0.09, w - 0.09])
      for (const y of [0.14, 0.4, 0.68]) button(pen, x, y, SILVER, 0.022);
    if (side === "front" && !sign) diamond(pen, mid, 0.36, 0.12, top);
    belt(pen, side, w, h - 0.17);
  };
}

export function courtChest(p: Dressed): Draw | undefined {
  if (p.outfit === "gown") return bodice(p);
  if (p.outfit === "uniform") return tunic(p);
  if (p.outfit === "armour") return breastplate(p);
  return;
}

export function courtSleeve({ outfit, top, trim }: Dressed): Draw | undefined {
  if (outfit === "gown")
    return (pen, side, w, h) => {
      cloth(pen, w, h, light(top, 0.08), `gownarm${side}`, 3);
      pen.fillStyle = trim;
      pen.fillRect(0, h - 0.07, w, 0.05);
    };
  if (outfit === "uniform")
    return (pen, side, w, h) => {
      cloth(pen, w, h, top, `uniformarm${side}`, 3);
      pen.fillStyle = light(top, 0.07);
      pen.fillRect(0, h - 0.24, w, 0.24);
      path(pen, [0, h - 0.24, w, h - 0.24], trim, 0.03);
      if (side === "side") for (const y of [0.17, 0.08]) button(pen, w * 0.7, h - y, SILVER, 0.024);
    };
  if (outfit === "armour")
    return (pen, side, w, h) => {
      cloth(pen, w, h, dark(top, 0.4), `armourarm${side}`, 3);
      pen.save();
      pen.translate(0, h - 0.42);
      steel(pen, w, 0.42, STEEL);
      for (const y of [0.02, 0.4]) path(pen, [0, y, w, y], trim, 0.03);
      pen.restore();
    };
  return;
}

export function courtTrousers({ outfit, legs, trim }: Dressed): Draw | undefined {
  if (outfit === "gown") return (pen, side, w, h) => cloth(pen, w, h, "#e9ddd6", `leg${side}`, 0);
  if (outfit === "uniform")
    return (pen, side, w, h) => {
      cloth(pen, w, h, legs, `leg${side}`, 2);
      if (side === "side") path(pen, [w / 2, 0, w / 2, h], trim, 0.045);
    };
  if (outfit === "armour")
    return (pen, _side, w, h) => {
      steel(pen, w, h, STEEL);
      for (const y of [0.02, 0.34, h - 0.03]) path(pen, [0, y, w, y], dark(STEEL, 0.6), 0.03);
      button(pen, w / 2, 0.34, SILVER, 0.06);
    };
  return;
}

/** The skirts of a long coat, open in front, and the cloth under a breastplate. */
export function courtTails({ outfit, top, trim, legs }: Dressed): Draw | undefined {
  if (outfit !== "uniform" && outfit !== "armour") return;
  return (pen, side, w, h) => {
    cloth(pen, w, h, top, `tails${side}`, 3);
    if (side === "front") {
      const mid = w / 2;
      if (outfit === "uniform")
        piece(pen, [mid - 0.05, 0, mid + 0.05, 0, mid + 0.17, h, mid - 0.17, h], dark(legs, 0.3));
      for (const s of [-1, 1])
        path(
          pen,
          [mid + s * 0.05, 0, mid + s * 0.17, h],
          trim,
          outfit === "uniform" ? 0.026 : 0.018,
        );
    }
    pen.fillStyle = trim;
    pen.fillRect(0, h - 0.05, w, 0.05);
  };
}

/** From the waist to the floor, in blocks. */
const WAIST = 1.2;
const FOLDS = 13;
/** A point of the bell of a gown: `u` goes round, `k` down from the waist. */
function bell(u: number, k: number, off = 0): [number, number, number] {
  const a = u * Math.PI * 2;
  const wide = k ** 0.72;
  // A corner here and there, because the body over it is a block.
  const square = 1 + 0.07 * Math.sin(2 * a) ** 2;
  const fold = 0.036 * k * Math.cos(a * FOLDS);
  const [rx, rz] = [mix(0.55, 1.02, wide), mix(0.29, 0.88, wide)];
  return [
    Math.sin(a) * (rx * square + fold + off),
    -k * (WAIST - 0.03),
    Math.cos(a) * (rz * square + fold + off),
  ];
}
const band = (m: THREE.Material, u: [number, number], k: [number, number], off = 0.014) =>
  solid(
    sheet(
      (x, y) => bell(mix(...u, x), mix(k[1], k[0], y), off),
      [Math.max(4, Math.round((u[1] - u[0]) * 104)), 6],
    ),
    m,
  );

function gownSkirt({ top, trim, legs }: Dressed): THREE.Object3D {
  const [silk, gold] = [paint(top, "plaster"), paint(trim, "metal")];
  const sash = paint(legs, "cloth");
  const over = paint(light(top, 0.1), "plaster");
  return group(
    band(silk, [0, 1], [0, 1], 0),
    // A second cloth lies over it, and is open in front.
    band(over, [0.1, 0.9], [0, 0.8], 0.026),
    band(gold, [0.1, 0.9], [0.775, 0.815], 0.034),
    band(gold, [0.095, 0.104], [0.06, 0.81], 0.038),
    band(gold, [0.896, 0.905], [0.06, 0.81], 0.038),
    band(gold, [0, 1], [0.93, 0.97], 0.014),
    box([1.17, 0.13, 0.64], [0, 0, 0], sash, 0.05),
    // Tied behind.
    ...[-1, 1].flatMap((s) => {
      const loop = mesh("sphere", [0.34, 0.24, 0.12], [s * 0.17, 0.02, -0.37], sash);
      loop.rotation.z = s * 0.35;
      const end = box([0.13, 0.46, 0.05], [s * 0.1, -0.26, -0.46], sash, 0.02);
      end.rotation.set(0.35, 0, s * 0.18);
      return [loop, end];
    }),
  );
}

/** Thick fur that lies round the shoulders. */
export function furCollar(colour = "#f3f1ec", large = 1): THREE.Object3D {
  const random = seeded("fur");
  const bumps = Array.from({ length: 17 * 9 }, () => random());
  const at = (i: number, j: number) => bumps[(i % 17) + (j % 9) * 17]!;
  return solid(
    sheet(
      (u, v) => {
        const [a, b] = [u * Math.PI * 2, v * Math.PI * 2];
        const [i, j] = [Math.round(u * 34) % 34, Math.round(v * 9) % 9];
        const thick = (0.12 + 0.055 * at(i % 17, j)) * large;
        // Low before the throat, where both ends meet.
        const front = Math.max(0, Math.cos(a));
        const [rx, rz] = [0.5 + 0.03 * front, 0.3 + 0.04 * front];
        return [
          Math.sin(a) * (rx + Math.cos(b) * thick),
          2.07 - 0.13 * front ** 3 + Math.sin(b) * thick * 0.85,
          Math.cos(a) * (rz + Math.cos(b) * thick),
        ];
      },
      [34, 9],
    ),
    paint(colour, "snow"),
  );
}

export interface CourtParts {
  /** On the chest, and round the neck instead of a collar. */
  body: THREE.Object3D[];
  /** On an arm, seen from its shoulder. */
  arm: (side: number) => THREE.Object3D[];
  /** Down to the floor. Its middle at the top is the waist. */
  bell?: THREE.Object3D;
  waist: number;
}
/** What drawings on blocks cannot show. */
export function courtParts(p: Dressed): CourtParts | undefined {
  const { outfit, top, trim, skin } = p;
  const neck = mesh("cylinder", [0.34, 0.16, 0.34], [0, 2.05, 0], paint(skin, "skin"));
  if (outfit === "gown") {
    const [silk, gold] = [paint(light(top, 0.08), "plaster"), paint(trim, "metal")];
    return {
      body: [neck],
      arm: () => [
        mesh("sphere", [0.74, 0.64, 0.76], [0, -0.06, 0], silk),
        mesh("cylinder", [0.54, 0.05, 0.56], [0, -0.35, 0], gold),
      ],
      bell: gownSkirt(p),
      waist: WAIST,
    };
  }
  if (outfit === "uniform") {
    const [gold, red] = [paint(GOLD, "metal"), paint(trim, "cloth")];
    return {
      body: [
        box([0.62, 0.15, 0.5], [0, 2.07, 0], red, 0.04),
        ...(p.extras.includes("fur") ? [furCollar()] : []),
      ],
      arm: (side) => [
        box([0.5, 0.07, 0.42], [-side * 0.02, 0.15, 0], red, 0.03),
        box([0.44, 0.05, 0.3], [-side * 0.02, 0.2, 0], gold, 0.02),
      ],
      waist: WAIST,
    };
  }
  if (outfit === "armour") {
    const [iron, edge] = [paint(STEEL, "metal"), paint(trim, "metal")];
    return {
      body: [
        mesh("cylinder", [0.72, 0.16, 0.6], [0, 2.06, 0], iron),
        ...(p.extras.includes("fur") ? [furCollar()] : []),
      ],
      arm: (side) => [
        mesh("sphere", [0.66, 0.44, 0.7], [side * 0.03, 0.05, 0], iron),
        mesh("sphere", [0.6, 0.36, 0.64], [side * 0.03, -0.11, 0], iron),
        mesh("sphere", [0.1, 0.1, 0.1], [side * 0.33, 0.03, 0], edge),
      ],
      waist: WAIST,
    };
  }
  return;
}
