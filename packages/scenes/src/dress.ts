import * as THREE from "three";
import { canDraw, canvasOf, mixed } from "./drawn.ts";
import { BEASTS } from "./heads.ts";
import type { Person } from "./schema.ts";
import { hashOf } from "./sums.ts";
import { toy } from "./toy.ts";

type Clothes = Pick<
  Required<Person>,
  | "outfit"
  | "hat"
  | "hatColour"
  | "top"
  | "trim"
  | "legs"
  | "shoes"
  | "hair"
  | "hairColour"
  | "skin"
>;
/** A person with everything that nobody chose filled in. `seed` is their own, so that two people differ. */
export type Dressed = Omit<Person, keyof Clothes> & Clothes & { seed: number };

/** What tells a job, unless the story asks for something else. */
const JOBS: Partial<Record<Clothes["outfit"], Partial<Clothes>>> = {
  hoodie: { trim: "#f4f1ea", legs: "#2c3140" },
  baker: { hat: "chef", hatColour: "#f7f3ea", top: "#f7f3ea", trim: "#c8433a", legs: "#5a6472" },
  police: {
    ...{ hat: "peaked", hatColour: "#1d2c52", top: "#2b4a86", trim: "#e8b73a" },
    ...{ legs: "#1b2440", shoes: "#14151b" },
  },
  doctor: { top: "#f6f8f8", trim: "#3aa7a0", legs: "#3aa7a0", shoes: "#eef0ee" },
  teacher: { top: "#8a4b2c", trim: "#f3ead8", legs: "#5b5146", shoes: "#4a2d1c" },
  king: {
    ...{ hat: "crown", hatColour: "#e8b73a", top: "#a3182c", trim: "#e8b73a" },
    ...{ legs: "#4a2358", shoes: "#5a3418" },
  },
  builder: {
    ...{ hat: "hard-hat", hatColour: "#f5b81e", top: "#f2701d", trim: "#e6f04a" },
    ...{ legs: "#3f5a86", shoes: "#b07a3a" },
  },
  postman: {
    ...{ hat: "peaked", hatColour: "#24549c", top: "#2c65ba", trim: "#d63b32" },
    ...{ legs: "#28334e", shoes: "#1d1a1c" },
  },
  footballer: { top: "#d62f36", trim: "#ffffff", legs: "#f4f4f4", shoes: "#1a1a20" },
  grandma: {
    ...{ top: "#b46a9a", trim: "#f6ead8", legs: "#d9b79c", shoes: "#6a3f4c" },
    ...{ hair: "bun", hairColour: "#d4d2d0" },
  },
  gown: { top: "#c8a2e0", trim: "#f6f0ff", legs: "#6a3f9a", shoes: "#6a3f9a" },
  uniform: { top: "#2f6650", trim: "#e0b04a", legs: "#e8dcc4", shoes: "#3a2a20" },
  armour: { top: "#2f6f8f", trim: "#d8a63c", legs: "#4a5262", shoes: "#3a4150" },
  ninja: {
    ...{ hat: "headband", hatColour: "#c0242e", top: "#23242e", trim: "#c0242e" },
    ...{ legs: "#23242e", shoes: "#1a1a20" },
  },
};

const TROUSERS = ["#3d4f7a", "#5b4a3a", "#3a3f4a", "#7a6a4c", "#2f4a46", "#6b3b3a", "#8a8478"];
const SHOES = ["#2a211d", "#7a4a28", "#c9c3b6", "#b5342c", "#2c3a5c", "#4a4a50"];
const TOPS = [
  "#1f6f69",
  "#b8452f",
  "#2f5fae",
  "#d09a2a",
  "#6a3f8a",
  "#3f7a3a",
  "#b8506e",
  "#4a5668",
];
const HAIRS = ["#4a2416", "#1f1715", "#8a5a2c", "#c98a3a", "#6a2c18", "#2c2430"];

const beastOf = ({ head }: Person) => (head === "human" ? undefined : BEASTS[head]);

export function dressed(p: Person): Dressed {
  // By what they were given, so that they look the same in each shot and each film.
  const seed = hashOf(
    JSON.stringify([
      ...(beastOf(p) ? [p.head] : []),
      p.name,
      p.size,
      p.skin,
      p.hair,
      p.hairColour,
      p.beard,
      p.outfit,
      p.top,
      p.eyes,
    ]),
  );
  const pick = (list: string[], turn: number) => list[(seed >>> turn) % list.length]!;
  const beast = beastOf(p);
  const own = p.outfit ?? (beast ? "fur" : "coat");
  // Nobody with a face like ours goes without clothes.
  const outfit = own === "fur" && !beast ? "shirt" : own;
  const job = JOBS[outfit] ?? {};
  const top = p.top ?? job.top ?? pick(TOPS, 3);
  const isLong = outfit === "dress" || outfit === "robe" || outfit === "shawl";
  return {
    ...p,
    ...{ seed, outfit },
    skin: p.skin ?? beast?.colours[0] ?? "#f0b48a",
    hair: p.hair ?? job.hair ?? "short",
    hairColour: p.hairColour ?? beast?.colours[1] ?? job.hairColour ?? pick(HAIRS, 9),
    hat: p.hat ?? job.hat ?? "none",
    // A cap and a hoodie in one colour are a sign that is known from far away.
    hatColour: p.hatColour ?? job.hatColour ?? (outfit === "hoodie" ? top : "#7c2430"),
    top,
    trim: p.trim ?? job.trim ?? "#f6e6bd",
    // The trousers of a suit are of its cloth, and under a skirt are stockings.
    legs:
      p.legs ??
      job.legs ??
      (outfit === "suit" ? top : isLong ? mixed(top, "#1c1620", 0.55) : pick(TROUSERS, 5)),
    shoes: p.shoes ?? job.shoes ?? (outfit === "suit" ? "#1f1a1a" : pick(SHOES, 7)),
  };
}

const badges = new Map<string, THREE.Material>();
/** A letter on a round patch, or a gold star where a uniform has one. */
export function letterOn(p: Dressed, size: number): THREE.Object3D {
  const isUniform = p.hat === "peaked";
  if (!canDraw() || !(p.sign || isUniform)) return new THREE.Group();
  const key = [p.sign, p.trim, p.hatColour, isUniform].join();
  let m = badges.get(key);
  if (!m) {
    const { pen, picture } = canvasOf(128, 128);
    pen.translate(64, 64);
    pen.fillStyle = isUniform ? "#e8b73a" : p.trim;
    pen.beginPath();
    if (isUniform)
      for (let i = 0; i < 16; i++) {
        const r = i % 2 ? 44 : 60;
        pen.lineTo(Math.sin((i / 16) * Math.PI * 2) * r, -Math.cos((i / 16) * Math.PI * 2) * r);
      }
    else pen.arc(0, 0, 58, 0, Math.PI * 2);
    pen.fill();
    pen.fillStyle = isUniform ? "#7a4d10" : mixed(p.hatColour, "#0a0810", 0.12);
    if (p.sign) write(pen, p.sign, 0, 4, p.sign.length > 1 ? 62 : 84);
    else {
      pen.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 13 : 30;
        pen.lineTo(Math.sin((i / 10) * Math.PI * 2) * r, -Math.cos((i / 10) * Math.PI * 2) * r);
      }
      pen.fill();
    }
    m = toy({ colour: "#ffffff", picture, gloss: 20, shine: 0.2 });
    m.transparent = true;
    badges.set(key, m);
  }
  const made = new THREE.Mesh(new THREE.PlaneGeometry(size, size), m);
  made.position.z = 0;
  const it = new THREE.Group();
  it.add(made);
  return it;
}

export function write(
  pen: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
) {
  // Letters are drawn large and made small, because a pen in blocks knows no font under a pixel.
  pen.save();
  pen.translate(x, y);
  pen.scale(size / 100, size / 100);
  pen.font = '900 100px "Scene Sans", sans-serif';
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(text, 0, 0);
  pen.restore();
}
