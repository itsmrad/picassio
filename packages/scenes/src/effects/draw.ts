import * as THREE from "three";
import type { Acting } from "../act.ts";
import { faceOf } from "../animals.ts";
import { posed, type View } from "../camera.ts";
import { canvasOf } from "../drawn.ts";
import type { Film } from "../schema.ts";
import { clamp, ease, seeded, spring } from "../sums.ts";
import { toy } from "../toy.ts";
import { bitsOf, COUNT, type InPlace, isInPlace } from "./bits.ts";
import { type Box, headsAt, linesOf, roomFor, spotOf } from "./room.ts";
import type { PlannedEffect } from "./times.ts";

/** What flies in the place, and what is drawn on the picture. Nothing here is see-through but edges. */
export interface Effects {
  /** Stands among the people. */
  root: THREE.Group;
  /** Lies on the finished picture, which goes from 0 to 1 upwards and from 0 to `aspect` across. */
  over: THREE.Scene;
  show(t: number, view: View): void;
}

const INK = "#14101c";
const COLOURS: Record<InPlace, string> = {
  ...{ earth: "#6e4a2c", splash: "#6fc4f2", smoke: "#8d8a92" },
  ...{ sparks: "#ffc23a", tears: "#7fd0ff", sweat: "#9fdcff" },
};

export function buildEffects(acting: Acting, shape: Film["shape"], aspect: number): Effects {
  const root = new THREE.Group();
  const over = new THREE.Scene();
  const written: { effect: PlannedEffect; box: Box }[] = [];
  const all = (acting.shot.effects ?? []).map((effect, i) => {
    const before = [root.children.length, over.children.length] as const;
    const show = built(effect, i);
    const own = [...root.children.slice(before[0]), ...over.children.slice(before[1])];
    return { effect, show, own };
  });
  function built(effect: PlannedEffect, i: number) {
    const name = `${acting.shot.id}/${effect.show}${i}`;
    if (isInPlace(effect.show)) return flying(effect, effect.show, name);
    if (effect.show === "speed-lines") return speedLines(name);
    if (effect.show === "zzz") return sleeps(effect);
    if (effect.show === "bulb") return bulb(effect);
    return lettering(effect, i);
  }

  function flying(effect: PlannedEffect, show: InPlace, name: string) {
    const isRound = show !== "earth" && show !== "sparks";
    const shapeOf = isRound ? new THREE.SphereGeometry(0.5, 10, 8) : new THREE.BoxGeometry(1, 1, 1);
    const colour = effect.colour ?? COLOURS[show];
    const paint =
      show === "sparks"
        ? new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(2.6) })
        : toy({ colour, ...(isRound && show !== "smoke" && { gloss: 90, shine: 1 }) });
    const pieces = Array.from({ length: COUNT[show] }, () => new THREE.Mesh(shapeOf, paint));
    const own = new THREE.Group();
    own.add(...pieces);
    root.add(own);
    const who = typeof effect.to === "string" ? effect.to : Object.keys(acting.shot.cast)[0];
    const isOnFace = show === "tears" || show === "sweat";
    return (l: number, t: number, view: View) => {
      if (isOnFace) {
        const figure = who && acting.shot.cast[who];
        if (!figure) return;
        own.visible = !view.gone.includes(who);
        const { yaw, head } = posed(acting, who, t, view.eye);
        const turn = yaw + head[0];
        const half = faceOf(figure).face;
        const [x, y, z] = acting.face(who, t);
        // The face of a person is on the front of the head, and that of an animal further out.
        const out = (figure.kind === "person" ? half * 1.02 : 0.1) * figure.size;
        own.position.set(x + Math.sin(turn) * out, y, z + Math.cos(turn) * out);
        own.rotation.set(head[1], turn, 0, "YXZ");
        own.scale.setScalar((half / 0.43) * figure.size);
      } else {
        own.position.set(...spotOf(effect, acting));
        const figure = who && acting.shot.cast[who];
        if (figure && show === "earth") {
          own.rotation.y = acting.stand(who, t).yaw;
          own.scale.setScalar(Math.min(1, figure.size));
        }
      }
      for (const [i, { at, size, turn }] of bitsOf({ show, for: effect.for }, l, name).entries()) {
        pieces[i]!.position.set(...at);
        pieces[i]!.scale.set(...size);
        pieces[i]!.rotation.set(...turn);
      }
    };
  }

  /** A drawing on the picture. `x` and `y` are parts of it from its top left, `high` too. */
  function sticker(wide: number, high: number, draw: (pen: CanvasRenderingContext2D) => void) {
    const { pen, picture } = canvasOf(wide, high);
    draw(pen);
    const made = new THREE.Mesh(
      new THREE.PlaneGeometry(wide / high, 1),
      new THREE.MeshBasicMaterial({
        ...{ map: picture, transparent: true, depthTest: false, depthWrite: false },
        toneMapped: false,
      }),
    );
    over.add(made);
    return (x: number, y: number, size: number, tilt = 0, across = 1) => {
      made.visible = size > 0.001;
      made.position.set(x * aspect, 1 - y, 0);
      made.scale.set(Math.max(size, 0.001) * across, Math.max(size, 0.001), 1);
      made.rotation.z = (-tilt * Math.PI) / 180;
    };
  }
  /** Comes in too large, settles, and goes at once. */
  function pop(l: number, long: number) {
    return spring(l / 0.17) * (1 - ease((l - long + 0.1) / 0.1));
  }

  function lettering(effect: PlannedEffect, i: number) {
    const during = ({ at, for: long }: PlannedEffect) =>
      at < effect.at + effect.for && effect.at < at + long;
    const taken = written.filter((one) => during(one.effect)).map(({ box }) => box);
    const lines = linesOf(effect);
    const isSign = effect.show === "sign";
    const box = roomFor(effect, acting, shape, taken, i);
    written.push({ effect, box });
    const { x, y, letters, tilt } = box;
    const PX = 150;
    const font = (size: number) => `900 ${size}px "Scene Sans", sans-serif`;
    const ruler = canvasOf(8, 8).pen;
    const widest = Math.max(
      ...lines.map((line, n) => {
        ruler.font = font(lines.length > 1 && !n ? PX * 0.5 : PX);
        return ruler.measureText(line).width;
      }),
    );
    const [wide, high] = [widest + PX * 0.9, PX * (lines.length > 1 ? 2.2 : 1.6)];
    const put = sticker(wide, high, (pen) => {
      pen.textAlign = "center";
      pen.textBaseline = "middle";
      pen.lineJoin = "round";
      if (isSign) {
        const slant = PX * 0.18;
        pen.fillStyle = INK;
        pen.beginPath();
        pen.moveTo(slant, 0);
        pen.lineTo(wide, 0);
        pen.lineTo(wide - slant, high);
        pen.lineTo(0, high);
        pen.fill();
        pen.fillStyle = effect.colour ?? "#ffd23e";
        pen.fillRect(slant * 0.4, high - 9, wide - slant * 1.4, 9);
      }
      for (const [n, line] of lines.entries()) {
        const isSmall = lines.length > 1 && !n;
        pen.font = font(isSmall ? PX * 0.5 : PX);
        const at = lines.length > 1 ? (isSmall ? high * 0.2 : high * 0.63) : high * 0.52;
        if (!isSign) {
          pen.strokeStyle = INK;
          pen.lineWidth = PX * 0.3;
          pen.strokeText(line, wide / 2, at);
        }
        pen.fillStyle = isSign
          ? isSmall
            ? (effect.colour ?? "#ffd23e")
            : "#ffffff"
          : (effect.colour ?? "#ffffff");
        pen.fillText(line, wide / 2, at);
      }
    });
    const size = (letters * high) / PX;
    return (l: number) => {
      const k = pop(l, effect.for);
      // A sign opens to its sides, and a word jumps at us.
      if (isSign) put(x, y, k > 0.01 ? size : 0, 0, clamp(k, 0.01, 1.2));
      else put(x, y, size * k, tilt * (1 + (1 - clamp(l / 0.17)) * 2));
    };
  }

  function speedLines(name: string) {
    const many = 26;
    const spots = new THREE.BufferAttribute(new Float32Array(many * 9), 3);
    const shapeOf = new THREE.BufferGeometry().setAttribute("position", spots);
    const made = new THREE.Mesh(
      shapeOf,
      new THREE.MeshBasicMaterial({ color: "#ffffff", side: THREE.DoubleSide, depthTest: false }),
    );
    made.frustumCulled = false;
    over.add(made);
    return (_: number, t: number, view: View) => {
      // They jump twelve times a second, all round the edge, and point to the middle of what matters.
      const random = seeded(`${name}${Math.floor(t * 12)}`);
      const heads = headsAt(acting, t, shape);
      const head = heads.find(({ id }) => id === view.on) ?? heads[0];
      const [cx, cy] = [(head?.x ?? 0.5) * aspect, 1 - (head?.y ?? 0.45) - 0.05];
      for (let i = 0; i < many; i++) {
        const turn = ((i + random() * 0.8) / many) * Math.PI * 2;
        const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
        // From the edge of the picture inwards, and never over the one in the middle.
        const edge = Math.min(
          Math.abs(((cos > 0 ? aspect : 0) - cx) / (cos || 1e-6)),
          Math.abs(((sin > 0 ? 1 : 0) - cy) / (sin || 1e-6)),
        );
        const clear = Math.max((head?.high ?? 0.2) * 0.95, edge * (0.62 + random() * 0.24));
        const thick = 0.004 + random() * 0.007;
        const [far, near] = [edge + 0.05, Math.min(edge + 0.04, clear)];
        spots.setXYZ(i * 3, cx + cos * near, cy + sin * near, 0);
        spots.setXYZ(i * 3 + 1, cx + cos * far - sin * thick, cy + sin * far + cos * thick, 0);
        spots.setXYZ(i * 3 + 2, cx + cos * far + sin * thick, cy + sin * far - cos * thick, 0);
      }
      spots.needsUpdate = true;
    };
  }

  /** Where the head of somebody ends, on the picture. */
  function headOf(to: PlannedEffect["to"], t: number) {
    const heads = headsAt(acting, t, shape);
    return (
      heads.find(({ id }) => id === to) ?? heads[0] ?? { x: 0.5, y: 0.4, wide: 0.2, high: 0.15 }
    );
  }

  function sleeps({ to, for: long, colour = "#ffffff" }: PlannedEffect) {
    const letters = [0, 1, 2].map(() =>
      sticker(200, 200, (pen) => {
        pen.font = '900 170px "Scene Sans", sans-serif';
        pen.textAlign = "center";
        pen.textBaseline = "middle";
        pen.lineJoin = "round";
        Object.assign(pen, { strokeStyle: INK, lineWidth: 34, fillStyle: colour });
        pen.strokeText("Z", 100, 106);
        pen.fillText("Z", 100, 106);
      }),
    );
    return (l: number, t: number) => {
      const { x, y, wide, high } = headOf(to, t);
      const side = x > 0.6 ? -1 : 1;
      for (const [i, put] of letters.entries()) {
        const k = (l / 2 + i / 3) % 1;
        const isThere = l > ((3 - i) % 3) * 0.55 && l < long;
        const size = Math.min(0.085, high * 0.55) * (0.45 + k * 0.75);
        put(
          x + side * (wide * 0.5 + k * 0.17 + Math.sin(k * 7) * 0.012),
          y - high * (0.3 + k * 0.75),
          isThere ? size * spring(k * 6) * (1 - ease((k - 0.85) / 0.15)) : 0,
          side * (10 - k * 25),
        );
      }
    };
  }

  function bulb({ to, for: long, colour = "#ffd84a" }: PlannedEffect) {
    const put = sticker(320, 360, (pen) => {
      Object.assign(pen, { lineJoin: "round", lineCap: "round", strokeStyle: INK });
      const rays = (width: number, tone: string) => {
        Object.assign(pen, { lineWidth: width, strokeStyle: tone });
        for (let i = 0; i < 7; i++) {
          const turn = Math.PI + (i / 6) * Math.PI;
          pen.beginPath();
          pen.moveTo(160 + Math.cos(turn) * 112, 160 + Math.sin(turn) * 112);
          pen.lineTo(160 + Math.cos(turn) * 142, 160 + Math.sin(turn) * 142);
          pen.stroke();
        }
      };
      rays(26, INK);
      rays(13, colour);
      Object.assign(pen, { lineWidth: 15, strokeStyle: INK });
      pen.beginPath();
      pen.arc(160, 160, 84, Math.PI * 0.72, Math.PI * 2.28);
      pen.lineTo(196, 268);
      pen.lineTo(124, 268);
      pen.closePath();
      pen.fillStyle = colour;
      pen.stroke();
      pen.fill();
      pen.fillStyle = "#fff6c9";
      pen.beginPath();
      pen.ellipse(130, 128, 16, 28, 0.5, 0, 7);
      pen.fill();
      pen.fillStyle = "#b9bcc6";
      pen.beginPath();
      pen.rect(126, 270, 68, 56);
      pen.stroke();
      pen.fill();
      pen.lineWidth = 7;
      pen.beginPath();
      pen.moveTo(126, 298);
      pen.lineTo(194, 292);
      pen.stroke();
    });
    return (l: number, t: number) => {
      const { x, y, wide, high } = headOf(to, t);
      const size = clamp(high * 0.75, 0.07, 0.13);
      const above = y - high * 0.5 - size * 0.55;
      // Without room above the head it lights up beside it.
      const isIn = above - size / 2 > 0.03;
      const side = x > 0.5 ? -1 : 1;
      put(
        isIn ? x : x + side * (wide * 0.5 + (size * 0.5) / aspect),
        isIn ? above : Math.max(0.03 + size / 2, y - high * 0.4),
        size * pop(l, long),
        Math.sin(l * 9) * 4 * Math.exp(-l * 3),
      );
    };
  }

  return {
    ...{ root, over },
    show(t, view) {
      for (const { effect, show, own } of all) {
        const l = t - effect.at;
        const after = effect.show === "earth" || effect.show === "splash" ? 0.8 : 0;
        const isOn = l >= 0 && l < effect.for + after;
        for (const it of own) it.visible = isOn;
        if (isOn) show(l, t, view);
      }
    },
  };
}
