import * as THREE from "three";
import { canDraw, canvasOf, mixed, type Pen } from "./drawn.ts";
import { type Dressed, letterOn } from "./dress.ts";
import { group, mesh, paint } from "./parts.ts";
import { dome, plate, sheet, solid, turned } from "./sculpt.ts";
import { seeded } from "./sums.ts";
import { toy } from "./toy.ts";

/** Hats for the small round head. Lengths in blocks, from the chin up. Hair under one is 0.52 wide on each side. */
const FOOT = 0.6;
const R = 0.55;
const GOLD = "#e8b73a";

const cloths = new Map<string, THREE.Material>();
/** Felt, straw, or cotton with its seams, laid round a turned shape. */
function felt(colour: string, kind: "felt" | "panels" | "straw" | "satin" = "felt") {
  const key = `${colour}/${kind}`;
  let made = cloths.get(key);
  if (made) return made;
  const drawing = canDraw() ? canvasOf(512, 256) : null;
  if (drawing) {
    const { pen, picture } = drawing;
    DRAW[kind](pen, seeded(key));
    picture.wrapS = THREE.RepeatWrapping;
  }
  made = toy({
    colour,
    picture: drawing?.picture ?? null,
    ...(kind === "satin" ? { gloss: 50, shine: 0.6 } : { gloss: 10, shine: 0.12 }),
    bothSides: true,
  });
  cloths.set(key, made);
  return made;
}
const DRAW: Record<"felt" | "panels" | "straw" | "satin", (pen: Pen, r: () => number) => void> = {
  felt(pen, random) {
    pen.fillStyle = "#f0f0f0";
    pen.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 2600; i++) {
      pen.fillStyle = random() > 0.5 ? "rgba(255,255,255,.25)" : "rgba(0,0,0,.07)";
      pen.fillRect(random() * 512, random() * 256, 2 + random() * 5, 1.5);
    }
  },
  panels(pen, random) {
    DRAW.felt(pen, random);
    for (let i = 0; i < 6; i++) {
      const x = ((i + 0.5) / 6) * 512;
      pen.fillStyle = "rgba(0,0,0,.34)";
      pen.fillRect(x - 1.5, 0, 3, 256);
      pen.fillStyle = "rgba(255,255,255,.55)";
      for (let y = 0; y < 256; y += 14)
        for (const side of [-7, 5]) pen.fillRect(x + side, y, 1.6, 8);
      pen.fillStyle = "rgba(0,0,0,.5)";
      pen.beginPath();
      pen.ellipse(x + 42, 150, 5, 8, 0, 0, Math.PI * 2);
      pen.fill();
    }
  },
  straw(pen, random) {
    pen.fillStyle = "#e6e6e6";
    pen.fillRect(0, 0, 512, 256);
    for (let y = 0; y < 32; y++)
      for (let x = 0; x < 64; x++) {
        pen.fillStyle = (x + y) % 2 ? "rgba(255,255,255,.5)" : "rgba(70,40,0,.22)";
        pen.fillRect(x * 8 + 1, y * 8 + 1 + random(), 7, 5);
      }
  },
  satin(pen) {
    pen.fillStyle = "#ffffff";
    pen.fillRect(0, 0, 512, 256);
  },
};

const ring = (r: number, foot: number, high: number, m: THREE.Material, out = 0.02) =>
  solid(
    turned([
      [r - 0.03, foot],
      [r + out * 0.7, foot],
      [r + out, foot + high * 0.2],
      [r + out, foot + high * 0.8],
      [r + out * 0.7, foot + high],
      [r - 0.03, foot + high],
    ]),
    m,
  );
/** A brim all round, from the hat out to `far`. */
const brim = (
  far: number,
  y: (angle: number, k: number) => number,
  m: THREE.Material,
  from = R - 0.06,
) =>
  solid(
    plate(
      (u, v) => {
        const a = u * Math.PI * 2;
        const r = from + (far - from) * v;
        return [Math.sin(a) * r, y(a, v), Math.cos(a) * r];
      },
      0.03,
      [56, 6],
    ),
    m,
  );
/** The peak of a cap: before the forehead only, and bent down at its sides. */
const peak = (m: THREE.Material, long: number, down: number, y: number) =>
  solid(
    plate(
      (u, v) => {
        const side = u * 2 - 1;
        const a = side * 1.12;
        const r = R - 0.05 + (0.05 + long * (1 - Math.abs(side) ** 2.6)) * v;
        return [
          Math.sin(a) * r * 1.02,
          y - down * v - 0.09 * side * side * (0.4 + v * 0.6),
          Math.cos(a) * r,
        ];
      },
      0.034,
      [22, 5],
    ),
    m,
  );
const badge = (p: Dressed, y: number, z: number, back: number, size: number) => {
  const it = letterOn(p, size);
  it.position.set(0, y, z);
  it.rotation.x = -back;
  return it;
};

function pompon(colour: string) {
  const random = seeded("pompon");
  const bumps = Array.from({ length: 60 }, () =>
    new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
  );
  const shape = new THREE.SphereGeometry(0.15, 26, 18);
  const at = shape.getAttribute("position")!;
  const p = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    p.fromBufferAttribute(at, i).normalize();
    const near = Math.max(...bumps.map((b) => b.dot(p)));
    p.multiplyScalar(0.13 + 0.05 * near ** 14);
    at.setXYZ(i, p.x, p.y, p.z);
  }
  shape.computeVertexNormals();
  return solid(shape, paint(colour, "cloth"));
}

export function hatFor(p: Dressed): THREE.Object3D[] {
  const { hat, hatColour, trim } = p;
  const m = felt(hatColour);
  const second = felt(trim);
  const dark = felt(mixed(hatColour, "#0a0810", 0.45));
  switch (hat) {
    case "beanie": {
      const knit = (outline: [number, number][], many: number, deep: number) =>
        solid(
          turned(
            outline,
            (a, r, y) => {
              // Ribs run together at the top.
              const k = r * (1 + deep * Math.cos(a * many) * Math.min(1, r / 0.3));
              return [Math.sin(a) * k, y, Math.cos(a) * k];
            },
            many * 6,
          ),
          m,
        );
      const ball = pompon(trim);
      ball.position.y = 1.15;
      return [
        knit(dome(R, FOOT + 0.08, 0.44, 1.15), 26, 0.012),
        knit(
          [
            [R - 0.02, FOOT - 0.03],
            [R + 0.035, FOOT - 0.03],
            [R + 0.055, FOOT + 0.02],
            [R + 0.055, FOOT + 0.13],
            [R + 0.035, FOOT + 0.18],
            [R - 0.02, FOOT + 0.18],
          ],
          26,
          0.028,
        ),
        ring(R + 0.052, FOOT + 0.05, 0.05, second, 0.012),
        ball,
      ];
    }
    case "cap": {
      const crown = solid(turned(dome(R, FOOT, 0.4, 1.35)), felt(hatColour, "panels"));
      const knob = mesh("sphere", [0.09, 0.05, 0.09], [0, 1.0, 0], m);
      return [
        crown,
        knob,
        ring(R, FOOT - 0.01, 0.05, dark, 0.012),
        peak(m, 0.4, 0.05, FOOT + 0.05),
        badge(p, FOOT + 0.2, R - 0.015, 0.36, 0.25),
      ];
    }
    case "witch": {
      const tall = Array.from({ length: 19 }, (_, i): [number, number] => {
        const k = i / 18;
        return [R * (1 - k) ** 0.92 + 0.012, FOOT + 0.02 + k * 1.12];
      });
      const cone = turned(tall, (a, r, y) => {
        const k = (y - FOOT) / 1.12;
        const fold = 1 + 0.05 * Math.sin(k * 26 + a) * k + 0.05 * Math.sin(k * 9);
        const top = k ** 2.2;
        return [
          Math.sin(a) * r * fold + top * 0.34,
          y - top * 0.2 * k,
          Math.cos(a) * r * fold - top * 0.16,
        ];
      });
      return [
        solid(cone, m),
        brim(1.02, (a, k) => FOOT + 0.03 + k * k * (0.045 * Math.sin(a * 3 + 1) - 0.05), m),
        ring(R - 0.012, FOOT + 0.04, 0.13, second, 0.02),
        ...buckle(FOOT + 0.105, R + 0.02),
      ];
    }
    case "top": {
      const silk = felt(hatColour, "satin");
      return [
        solid(
          turned([
            [R - 0.02, FOOT + 0.02],
            [R - 0.05, FOOT + 0.2],
            [R - 0.055, FOOT + 0.4],
            [R - 0.01, FOOT + 0.68],
            [R + 0.005, FOOT + 0.73],
            [R - 0.03, FOOT + 0.765],
            [0.3, FOOT + 0.77],
            [0, FOOT + 0.77],
          ]),
          silk,
        ),
        // Its sides turn up.
        brim(0.84, (a, k) => FOOT + 0.02 + 0.13 * k * k * Math.sin(a) ** 2 - 0.02 * k, silk),
        ring(R - 0.035, FOOT + 0.04, 0.15, second, 0.02),
      ];
    }
    case "crown": {
      const gold = paint(hatColour, "metal");
      const many = 8;
      const tip = (a: number) => {
        const k = Math.abs((((a * many) / (Math.PI * 2)) % 1) - 0.5) * 2;
        return 0.14 + 0.24 * k ** 1.4;
      };
      const shape = sheet(
        (u, v) => {
          const a = u * Math.PI * 2;
          const inside = v > 0.5;
          const k = inside ? (1 - v) * 2 : v * 2;
          const y = tip(a) * k;
          const r = 0.56 + 0.16 * y - (inside ? 0.035 : 0);
          return [Math.sin(a) * r, 0.74 + y, Math.cos(a) * r];
        },
        [many * 12, 12],
      );
      const around = (n: number, off: number, y: number, r: number, one: () => THREE.Object3D) =>
        Array.from({ length: n }, (_, i) => {
          const a = ((i + off) / n) * Math.PI * 2;
          const it = one();
          it.position.set(Math.sin(a) * r, y, Math.cos(a) * r);
          it.rotation.y = a;
          return it;
        });
      const gems = ["#d8243c", "#2a6fd8", "#22a060"];
      let i = 0;
      return [
        solid(shape, gold),
        ring(0.56, 0.7, 0.07, gold, 0.035),
        ring(0.58, 0.86, 0.025, gold, 0.02),
        ...around(many, 0, 1.13, 0.622, () =>
          mesh("sphere", [0.085, 0.085, 0.085], [0, 0, 0], gold),
        ),
        ...around(many, 0, 0.81, 0.587, () =>
          mesh("sphere", [0.1, 0.1, 0.05], [0, 0, 0], paint(gems[i++ % 3]!, "tiles")),
        ),
      ];
    }
    case "straw": {
      const straw = felt(hatColour, "straw");
      return [
        solid(turned(dome(R - 0.01, FOOT, 0.37, 1.9)), straw),
        brim(0.98, (a, k) => FOOT + 0.03 + k * k * 0.05 * Math.sin(a * 2 + 0.6), straw),
        ring(R - 0.01, FOOT + 0.04, 0.12, second, 0.018),
      ];
    }
    case "hood": {
      // Open before the face, in a bow that closes over the forehead.
      const spot = (u: number, v: number, out = 0): [number, number, number] => {
        const k = v * (Math.PI / 2);
        const y =
          v < 0.55
            ? -0.06 + (v / 0.55) * 0.66
            : 0.6 + 0.46 * Math.sin(((v - 0.55) / 0.45) * (Math.PI / 2));
        const wide =
          v < 0.55
            ? 0.53 + 0.05 * Math.sin(k * 1.8)
            : 0.58 * Math.cos(((v - 0.55) / 0.45) * (Math.PI / 2)) ** 0.8;
        const open = v < 0.5 ? 0.98 : 0.98 * Math.sqrt(Math.max(0, 1 - ((v - 0.5) / 0.22) ** 2));
        const a = open + u * (Math.PI * 2 - 2 * open);
        const back = Math.max(0, -Math.cos(a));
        return [
          Math.sin(a) * (wide + out),
          y + 0.05 * back * v,
          Math.cos(a) * (wide + out) - 0.1 * back * v * v,
        ];
      };
      const edge = [
        ...Array.from({ length: 16 }, (_, i) => spot(0, (i / 15) * 0.72, 0.005)),
        ...Array.from({ length: 16 }, (_, i) => spot(1, (1 - i / 15) * 0.72, 0.005)),
      ].map((q) => new THREE.Vector3(...q));
      const hem = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge), 60, 0.042, 8);
      return [solid(sheet(spot, [40, 26]), m), solid(hem, m)];
    }
    case "helmet": {
      const metal = paint(hatColour, "metal");
      const edge = paint(trim, "metal");
      const ridge = plate(
        (u, v) => {
          const a = u * Math.PI;
          const r = 1 + 0.13 * v;
          return [0, FOOT + 0.02 + Math.sin(a) * 0.45 * r, Math.cos(a) * R * r];
        },
        0,
        [24, 1],
      );
      const crest = group(
        ...[-0.05, -0.025, 0, 0.025, 0.05].map((x) => {
          const it = solid(ridge, felt(trim));
          it.position.x = x;
          it.scale.setScalar(1 - Math.abs(x) * 0.5);
          return it;
        }),
      );
      return [
        solid(turned(dome(R + 0.01, FOOT, 0.45, 1.1)), metal),
        crest,
        ring(R + 0.005, FOOT - 0.04, 0.11, edge, 0.025),
        mesh("box", [0.09, 0.14, 0.05], [0, FOOT - 0.05, R + 0.015], edge, 0.02),
        ...Array.from({ length: 12 }, (_, i) => {
          const a = ((i + 0.5) / 12) * Math.PI * 2;
          const s = [Math.sin(a) * (R + 0.03), FOOT + 0.015, Math.cos(a) * (R + 0.03)];
          return mesh("sphere", [0.045, 0.045, 0.045], s, metal);
        }),
      ];
    }
    case "chef": {
      const puff = turned(
        [
          [R - 0.04, FOOT + 0.14],
          [R + 0.02, FOOT + 0.24],
          [R + 0.11, FOOT + 0.36],
          [R + 0.14, FOOT + 0.48],
          [R + 0.09, FOOT + 0.6],
          [R - 0.06, FOOT + 0.68],
          [0.28, FOOT + 0.72],
          [0, FOOT + 0.72],
        ],
        (a, r, y) => {
          const k = r * (1 + 0.045 * Math.cos(a * 11) + 0.02 * Math.sin(a * 5));
          return [Math.sin(a) * k, y + 0.02 * Math.sin(a * 3), Math.cos(a) * k];
        },
        88,
      );
      return [solid(puff, m), ring(R - 0.01, FOOT - 0.02, 0.2, m, 0.02)];
    }
    case "peaked": {
      const gloss = paint("#15161c", "tiles");
      return [
        solid(
          turned([
            [R - 0.02, FOOT + 0.1],
            [R + 0.07, FOOT + 0.22],
            [R + 0.13, FOOT + 0.3],
            [R + 0.1, FOOT + 0.35],
            [0.36, FOOT + 0.4],
            [0, FOOT + 0.41],
          ]),
          m,
        ),
        ring(R - 0.01, FOOT - 0.01, 0.14, dark, 0.02),
        ring(R + 0.005, FOOT + 0.11, 0.025, felt(trim), 0.018),
        peak(gloss, 0.24, 0.1, FOOT + 0.03),
        badge(p, FOOT + 0.17, R + 0.075, -0.45, 0.24),
      ];
    }
    case "hard-hat": {
      const hard = paint(hatColour, "tiles");
      return [
        solid(turned(dome(R + 0.02, FOOT, 0.43, 1.15)), paint(hatColour, "plastic")),
        brim(0.68, (a, k) => FOOT + 0.02 - 0.02 * k + 0.0 * a, hard),
        peak(hard, 0.26, 0.04, FOOT + 0.03),
        ...[-0.13, 0, 0.13].map((x) => {
          const it = solid(
            new THREE.TorusGeometry(R * 0.985, 0.032, 8, 24, Math.PI),
            paint(hatColour, "plastic"),
          );
          it.rotation.y = Math.PI / 2;
          it.scale.y = 0.8 * (1 - Math.abs(x) * 0.35);
          it.position.set(x, FOOT + 0.02, 0);
          return it;
        }),
      ];
    }
    case "headband": {
      const tails = [-1, 1].map((s) => {
        const it = mesh("box", [0.12, 0.44, 0.03], [s * 0.09, 0.4, -R - 0.06], m, 0.012);
        it.rotation.set(-0.25, 0, s * 0.22);
        return it;
      });
      return [
        ring(R + 0.0, FOOT - 0.03, 0.14, m, 0.02),
        mesh("sphere", [0.16, 0.13, 0.1], [0, FOOT + 0.04, -R - 0.03], m),
        ...tails,
      ];
    }
    default:
      return [];
  }
}

function buckle(y: number, z: number) {
  const gold = paint(GOLD, "metal");
  return [
    ...[-0.07, 0.07].map((x) => mesh("box", [0.03, 0.17, 0.03], [x, y, z], gold, 0.01)),
    ...[-0.07, 0.07].map((dy) => mesh("box", [0.17, 0.03, 0.03], [0, y + dy, z], gold, 0.01)),
  ];
}
