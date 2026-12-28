import { contrast, isDark, mix } from "./color.ts";
import { goldOf, type Land, ring, shadow, solid } from "./scenery.ts";
import { circle, curvePoints, type Point, trace } from "./shapes.ts";
import type { Stage } from "./stage.ts";

/** What can move through a landscape. Each is about 2 units tall around its middle and faces right. */
interface Thing {
  /** Turns as it goes, and shows amounts by its size. */
  rolls?: boolean;
  /** Goes through the air, this many of its sizes above the ground. */
  flies?: number;
  /** Free air between it and the ground, in the same measure. */
  clear?: number;
  /** How far it reaches back. 1.1 for what rolls and 2 for the others, unless given. */
  tail?: number;
  /** Smaller than the others, when it is long. */
  size?: number;
  /** Steam rises from it and stays behind. */
  steams?: boolean;
  /** Goes through water. */
  floats?: boolean;
  draw(s: Stage, land: Land, r: number, turn: number): void;
}

const scaled = (r: number, pairs: [number, number][]): Point[] =>
  pairs.map(([x, y]) => ({ x: x * r, y: y * r }));

/** The dark side of a ball stays below while the ball turns. */
function ballShade(s: Stage, land: Land, r: number) {
  const outer = ring(0, 0, r, r, 40).slice(0, 21);
  const inner = curvePoints(
    { x: -r, y: 0 },
    { x: -r * 0.55, y: r * 0.75 },
    { x: r * 0.5, y: r * 0.72 },
    { x: r, y: 0 },
  );
  shadow(s, [...outer, ...inner], land, land.place === "snow" ? 0.13 : 0.2);
}

function turned(s: Stage, turn: number, draw: () => void) {
  s.ctx.save();
  s.ctx.rotate(turn);
  draw();
  s.ctx.restore();
}

function wheel(s: Stage, land: Land, x: number, y: number, r: number, turn: number) {
  const { ctx } = s;
  ctx.fillStyle = land.dark;
  circle(ctx, x, y, r);
  ctx.fill();
  ctx.fillStyle = land.light;
  circle(ctx, x, y, r * 0.5);
  ctx.fill();
  ctx.strokeStyle = land.dark;
  ctx.lineWidth = r * 0.16;
  ctx.beginPath();
  for (const a of [turn, turn + Math.PI / 2]) {
    ctx.moveTo(x - Math.cos(a) * r * 0.5, y - Math.sin(a) * r * 0.5);
    ctx.lineTo(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5);
  }
  ctx.stroke();
}

const things = {
  snowball: {
    rolls: true,
    draw(s, land, r, turn) {
      const { ctx } = s;
      const lumps = ring(0, 0, r, r, 36).map((p, i) => {
        const bump = 1 + 0.022 * Math.sin(i * 2.3) + 0.018 * Math.sin(i * 1.1);
        return { x: p.x * bump, y: p.y * bump };
      });
      turned(s, turn, () => {
        solid(s, lumps, land.light, land);
        // Dents and packed snow, which show that it turns.
        ctx.strokeStyle = mix(land.light, land.sky, 0.38);
        ctx.lineCap = "round";
        ctx.lineWidth = r * 0.05;
        for (const [a, far, length] of [
          [0.4, 0.62, 0.5],
          [1.9, 0.4, 0.7],
          [2.9, 0.74, 0.34],
          [4.1, 0.55, 0.5],
          [5.3, 0.78, 0.36],
        ] as const) {
          ctx.beginPath();
          ctx.arc(0, 0, r * far, a, a + length);
          ctx.stroke();
        }
      });
      ballShade(s, land, r);
    },
  },
  boulder: {
    rolls: true,
    draw(s, land, r, turn) {
      const stone = mix(land.dark, land.light, isDark(land.sky) ? 0.5 : 0.3);
      const corners = ring(0, 0, r, r, 9).map((p, i) => {
        const bump = [1, 0.9, 1.02, 0.93, 1, 0.88, 1.01, 0.95, 0.9][i]!;
        return { x: p.x * bump, y: p.y * bump };
      });
      turned(s, turn, () => {
        solid(s, corners, stone, land);
        s.ctx.fillStyle = mix(stone, land.light, 0.22);
        trace(s.ctx, [corners[5]!, corners[6]!, corners[7]!, { x: 0, y: -r * 0.2 }], true);
        s.ctx.fill();
        s.ctx.fillStyle = mix(stone, land.dark, 0.4);
        trace(s.ctx, [corners[1]!, corners[2]!, { x: 0, y: -r * 0.2 }], true);
        s.ctx.fill();
      });
      ballShade(s, land, r);
    },
  },
  ball: {
    rolls: true,
    draw(s, land, r, turn) {
      const { ctx, colors } = s;
      // On pale paper a pale part would look like a hole.
      const pale = contrast(land.light, land.sky) < 1.3 ? colors.accent2 : land.light;
      turned(s, turn, () => {
        solid(s, ring(0, 0, r, r, 40), pale, land);
        ctx.fillStyle = colors.accent;
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, r * 0.97, a, a + Math.PI / 3);
          ctx.fill();
        }
        ctx.fillStyle = pale;
        circle(ctx, 0, 0, r * 0.16);
        ctx.fill();
      });
      ballShade(s, land, r);
    },
  },
  coin: {
    rolls: true,
    draw(s, land, r, turn) {
      const { ctx } = s;
      const gold = goldOf(s);
      solid(s, ring(0, 0, r, r, 40), gold, land);
      turned(s, turn, () => {
        ctx.strokeStyle = mix(gold, land.dark, 0.35);
        ctx.lineWidth = r * 0.07;
        circle(ctx, 0, 0, r * 0.78);
        ctx.stroke();
        const star = ring(0, 0, 1, 1, 10).map((p, i) => {
          const far = r * (i % 2 ? 0.24 : 0.52);
          return { x: p.x * far, y: p.y * far };
        });
        ctx.fillStyle = mix(gold, land.dark, 0.35);
        trace(ctx, star, true);
        ctx.fill();
      });
      ballShade(s, land, r);
    },
  },
  car: {
    draw(s, land, r, turn) {
      const { colors, ctx } = s;
      const body = scaled(r, [
        [-1.7, 0.62],
        [-1.75, -0.1],
        [-1.2, -0.22],
        [-0.75, -0.9],
        [0.45, -0.9],
        [0.95, -0.2],
        [1.65, -0.02],
        [1.75, 0.62],
      ]);
      solid(s, body, colors.accent, land);
      ctx.fillStyle = mix(land.sky, land.light, 0.6);
      for (const pane of [
        [
          [-0.95, -0.22],
          [-0.62, -0.72],
          [-0.2, -0.72],
          [-0.2, -0.22],
        ],
        [
          [-0.05, -0.22],
          [-0.05, -0.72],
          [0.36, -0.72],
          [0.7, -0.22],
        ],
      ] as [number, number][][]) {
        trace(ctx, scaled(r, pane), true);
        ctx.fill();
      }
      shadow(
        s,
        scaled(r, [
          [-1.74, 0.25],
          [1.72, 0.25],
          [1.75, 0.62],
          [-1.7, 0.62],
        ]),
        land,
      );
      for (const x of [-1, 1.02]) wheel(s, land, x * r, r * 0.64, r * 0.36, turn);
    },
  },
  train: {
    tail: 4.6,
    size: 0.82,
    steams: true,
    draw(s, land, r, turn) {
      const { colors, ctx } = s;
      const car = (from: number, to: number, color: string) => {
        const box: [number, number][] = [
          [from, 0.55],
          [from, -0.75],
          [to, -0.75],
          [to, 0.55],
        ];
        solid(s, scaled(r, box), color, land);
        ctx.fillStyle = mix(land.sky, land.light, 0.6);
        for (let x = from + 0.22; x < to - 0.4; x += 0.52)
          ctx.fillRect(x * r, -0.5 * r, 0.34 * r, 0.42 * r);
        ctx.fillStyle = land.dark;
        ctx.fillRect(from * r, 0.45 * r, (to - from) * r, 0.12 * r);
      };
      car(-4.5, -2.75, mix(colors.accent, land.light, 0.3));
      car(-2.6, -0.85, mix(colors.accent, land.light, 0.3));
      ctx.fillStyle = land.dark;
      ctx.fillRect(-2.8 * r, 0.3 * r, 0.3 * r, 0.12 * r);
      ctx.fillRect(-0.9 * r, 0.3 * r, 0.3 * r, 0.12 * r);
      const engine: [number, number][] = [
        [-0.7, 0.55],
        [-0.7, -0.95],
        [0.05, -0.95],
        [0.05, -0.35],
        [1.55, -0.35],
        [1.75, 0.05],
        [1.75, 0.55],
      ];
      ctx.fillStyle = land.dark;
      ctx.fillRect(1.0 * r, -0.95 * r, 0.3 * r, 0.7 * r);
      solid(s, scaled(r, engine), colors.accent, land);
      ctx.fillStyle = mix(land.sky, land.light, 0.6);
      ctx.fillRect(-0.5 * r, -0.72 * r, 0.36 * r, 0.42 * r);
      for (const x of [-4.1, -3.15, -2.2, -1.25, -0.35, 0.45, 1.25])
        wheel(s, land, x * r, 0.68 * r, 0.3 * r, turn);
      // Steam that leaves the chimney and stays behind.
      for (let i = 0; i < 5; i++) {
        const age = (s.realMs / 1500 + i / 5) % 1;
        ctx.fillStyle = mix(land.sky, land.light, 0.75 * (1 - age));
        circle(ctx, (1.15 - age * 2) * r, (-1.12 - age * 0.5) * r, (0.13 + age * 0.22) * r);
        ctx.fill();
      }
    },
  },
  ship: {
    floats: true,
    draw(s, land, r) {
      const { colors, ctx } = s;
      ctx.fillStyle = land.dark;
      ctx.fillRect(-0.05 * r, -1.75 * r, 0.1 * r, 2 * r);
      const sail = curvePoints(
        { x: 0.12 * r, y: -1.7 * r },
        { x: 0.95 * r, y: -1.3 * r },
        { x: 1.25 * r, y: -0.6 * r },
        { x: 1.3 * r, y: -0.12 * r },
      );
      solid(s, [...sail, { x: 0.12 * r, y: -0.12 * r }], land.light, land);
      const back = curvePoints(
        { x: -0.12 * r, y: -1.45 * r },
        { x: -0.45 * r, y: -1.1 * r },
        { x: -0.95 * r, y: -0.6 * r },
        { x: -1.1 * r, y: -0.12 * r },
      );
      solid(
        s,
        [...back, { x: -0.12 * r, y: -0.12 * r }],
        mix(land.light, colors.accent, 0.35),
        land,
      );
      solid(
        s,
        scaled(r, [
          [-1.6, 0.05],
          [1.75, 0.05],
          [1.2, 0.85],
          [-1.2, 0.85],
        ]),
        colors.accent,
        land,
      );
      ctx.fillStyle = land.light;
      ctx.fillRect(-1.42 * r, 0.24 * r, 2.95 * r, 0.1 * r);
    },
  },
  plane: {
    flies: 2.55,
    size: 0.9,
    clear: 1.15,
    tail: 1.95,
    draw(s, land, r) {
      const { colors, ctx } = s;
      const far: [number, number][] = [
        [0.3, -0.1],
        [-0.35, -0.85],
        [-0.7, -0.85],
        [-0.3, -0.1],
      ];
      solid(s, scaled(r, far), mix(colors.accent, land.dark, 0.25), land);
      const body = [
        ...curvePoints(
          { x: -1.7 * r, y: -0.12 * r },
          { x: -0.8 * r, y: -0.36 * r },
          { x: 1.2 * r, y: -0.42 * r },
          { x: 1.75 * r, y: 0.06 * r },
        ),
        ...curvePoints(
          { x: 1.75 * r, y: 0.06 * r },
          { x: 1.3 * r, y: 0.4 * r },
          { x: -0.4 * r, y: 0.36 * r },
          { x: -1.7 * r, y: 0 },
        ),
      ];
      const tail: [number, number][] = [
        [-1.72, -0.05],
        [-1.95, -0.75],
        [-1.6, -0.75],
        [-1.1, -0.15],
      ];
      solid(s, scaled(r, tail), colors.accent, land);
      solid(s, body, land.light, land);
      ctx.fillStyle = land.dark;
      for (let x = -0.75; x < 1.1; x += 0.3) {
        circle(ctx, x * r, -0.08 * r, 0.06 * r);
        ctx.fill();
      }
      const near: [number, number][] = [
        [0.45, 0.12],
        [-0.45, 1.05],
        [-0.85, 1.05],
        [-0.35, 0.12],
      ];
      solid(s, scaled(r, near), colors.accent, land);
    },
  },
  balloon: {
    flies: 2.2,
    tail: 1.15,
    draw(s, land, r) {
      const { colors, ctx } = s;
      const skin = [
        ...ring(0, -0.35 * r, 1.05 * r, 1.05 * r, 40).slice(17),
        ...ring(0, -0.35 * r, 1.05 * r, 1.05 * r, 40).slice(0, 4),
        { x: 0.26 * r, y: 0.98 * r },
        { x: -0.26 * r, y: 0.98 * r },
      ];
      ctx.strokeStyle = land.dark;
      ctx.lineWidth = 0.04 * r;
      ctx.beginPath();
      for (const side of [-1, 1]) {
        ctx.moveTo(side * 0.24 * r, 0.95 * r);
        ctx.lineTo(side * 0.17 * r, 1.4 * r);
      }
      ctx.stroke();
      solid(s, skin, colors.accent, land);
      ctx.fillStyle = mix(colors.accent, land.light, 0.7);
      for (const [a, b] of [
        [-0.62, -0.22],
        [0.22, 0.62],
      ] as const) {
        const edge = (x: number) => {
          const bend = curvePoints(
            { x: x * 0.3 * r, y: 0.98 * r },
            { x: x * 1.35 * r, y: 0.4 * r },
            { x: x * 1.45 * r, y: -0.9 * r },
            { x: x * 0.2 * r, y: -1.4 * r },
          );
          return bend;
        };
        trace(ctx, [...edge(a), ...edge(b).reverse()], true);
        ctx.fill();
      }
      const basket: [number, number][] = [
        [-0.22, 1.36],
        [0.22, 1.36],
        [0.17, 1.72],
        [-0.17, 1.72],
      ];
      solid(s, scaled(r, basket), land.wood, land);
    },
  },
} satisfies Record<string, Thing>;

export type ThingName = keyof typeof things;
export const THING_NAMES = Object.keys(things) as [ThingName, ...ThingName[]];
export const THINGS: Record<ThingName, Thing> = things;
