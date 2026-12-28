/**
 * Writes src/people.json from a folder of public domain drawings (CC0), which is not kept here.
 * Each drawing comes as ink with holes in it. The holes are the skin, the clothes, and the things
 * people hold, so they are named here and coloured by the theme later.
 * Run it with the folder: npx tsx scripts/make-people.ts <people>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { depths, type Loop, loopsOf, write } from "./paths.ts";

const folder = process.argv[2];
if (!folder) throw new Error("give the folder of people");

type Named = Record<string, number[]>;
interface Source {
  loops: Loop[];
  fill: string;
}

/** The shapes of one drawing, moved to where its groups put them. */
function shapesIn(code: string): Source[] {
  const shapes: Source[] = [];
  const groups: { depth: number; x: number; y: number; fill?: string }[] = [];
  let depth = 0;
  for (const [text, tag, props] of code.matchAll(
    /createElement\("(g|path|svg)", (null|\{[^}]*\})|[()]/g,
  )) {
    if (text === ")") {
      depth--;
      while (groups.length && groups.at(-1)!.depth > depth) groups.pop();
      continue;
    }
    depth++;
    if (!tag || tag === "svg") continue;
    const move = /translate\(([-\d.]+)[ ,]*([-\d.]*)\)/.exec(props!);
    const group = {
      depth,
      x: Number(move?.[1] ?? 0),
      y: Number(move?.[2] || 0),
      fill: /fill: "?(#?\w+)/.exec(props!)?.[1],
    };
    if (tag === "g") {
      groups.push(group);
      continue;
    }
    const all = [...groups, group];
    const sum = (axis: "x" | "y") => all.reduce((total, g) => total + g[axis], 0);
    shapes.push({
      loops: loopsOf(/d: ["']([^"']*)/.exec(props!)![1]!, sum("x"), sum("y")),
      fill: all.findLast((g) => g.fill && g.fill !== "none")!.fill!,
    });
  }
  return shapes;
}

/** Fills under the ink, by name, and then the ink. */
function drawing(shapes: Source[], names: Named, under: [string, Loop[]][] = []) {
  const ink = shapes.filter((s) => /ink|strokeColor/.test(s.fill)).flatMap((s) => s.loops);
  // One by one, because a pocket lies inside a shirt and would cut a hole in it.
  const fills = [
    ...under,
    ...Object.entries(names).flatMap(([name, at]) =>
      at.map((i): [string, Loop[]] => [name, [ink[i]!]]),
    ),
  ];
  return {
    fills: fills.filter(([, loops]) => loops.length).map(([name, loops]) => [name, write(loops)]),
    ink: write(ink),
  };
}

const person = (file: string) =>
  shapesIn(readFileSync(`${folder}/${file}.js`, "utf8").replaceAll('"use strict"', ""));

/** A silhouette in skin colour, with clothes on top. Where it has gaps, the skin is named instead. */
function dressed(file: string, names: Named, extra?: [string, string], silhouette = "skin") {
  const shapes = person(file);
  const skin = shapes.filter((s) => s.fill === "backgroundColor").flatMap((s) => s.loops);
  const under: [string, Loop[]][] = [[silhouette, skin]];
  if (extra) under.push([extra[0], loopsOf(extra[1])]);
  return drawing(shapes, names, under);
}

const HEAD = 225;
const poses = {
  stand: dressed("pose/standing/ShirtPantsWB", {
    top: [1, 2, 3, 4, 7],
    shoe: [21, 22],
    light: [23, 24],
  }),
  jacket: dressed("pose/standing/BlazerPantsWB", { top: [1, 2, 6, 7], light: [3], shoe: [17, 18] }),
  rest: dressed("pose/standing/RestingWB", { top: [1, 2, 6], shoe: [12, 15] }),
  arms: dressed(
    "pose/standing/CrossedArmsWB",
    { top: [1, 6], shoe: [7], light: [8, 9] },
    // The outline of the right shoe is open, so it is no hole.
    ["shoe", "M540 2800L546 2736L574 2732L672 2688L726 2744L848 2826L848 2872L732 2852L540 2820Z"],
  ),
  explain: dressed("pose/standing/RoboDanceWB", {
    top: [1, 8],
    shoe: [20, 21],
    light: [23, 24],
  }),
  point: dressed("pose/standing/PointingFingerWB", { top: [1], light: [5, 6, 7] }),
  walk: dressed("pose/standing/WalkingWB", { top: [3, 6], shoe: [8, 13], light: [9, 14] }),
  wheelchair: dressed(
    "pose/sitting/Wheelchair",
    {
      skin: [3, 6, 36, 41],
      top: [1, 2, 11],
      cloth: [10, 12, 13],
      shoe: [40, 43],
      light: [7, 16, 18, 20, 23, 25, 29, 34, 37, 39, 44, 45, 46],
    },
    ["skin", "M385 430L368 495L392 590L510 625L620 600L590 525L545 440Z"],
    "edge",
  ),
};

const at = (file: string, names: Named, x = 0, y = 0) => {
  const move = ([px, py]: [number, number]): [number, number] => [px + HEAD + x, py + y];
  const shapes = person(file).map(({ loops, fill }) => ({
    fill,
    loops: loops.map(({ start, curves }) => ({
      start: move(start),
      curves: curves.map((c) => c.map(move) as Loop["curves"][number]),
    })),
  }));
  const skin = shapes.filter((s) => s.fill === "backgroundColor").flatMap((s) => s.loops);
  return { shapes, ...drawing(shapes, names, [["skin", skin]]) };
};
const hair = (name: string, names: Named = {}) => {
  const { fills, ink } = at(`hair/${name}`, names);
  return { fills, ink };
};

/** A face in parts: eyes that blink, a mouth that talks, and the rest. Holes in it are white. */
function face(name: string, eyes: number[], mouth: number[]) {
  const { shapes } = at(`face/${name}`, {}, 159, 186);
  const loops = shapes.flatMap((s) => s.loops);
  const holes = depths(loops).map((depth) => depth % 2 === 1);
  const part = (keep: (i: number) => boolean) => ({
    light: write(loops.filter((_, i) => keep(i) && holes[i])),
    ink: write(loops.filter((_, i) => keep(i))),
  });
  return {
    rest: part((i) => !eyes.includes(i) && !mouth.includes(i)),
    eyes: part((i) => eyes.includes(i)),
    mouth: part((i) => mouth.includes(i)),
  };
}

const people = {
  poses,
  hair: {
    afro: hair("Afro"),
    bun: hair("Bun"),
    long: hair("Long"),
    bob: hair("MediumShort"),
    short: hair("Short"),
    messy: hair("ShortVolumed"),
    quiff: hair("Pomp"),
    flat: hair("FlatTop"),
    scarf: hair("Hijab", { cloth: [1, 2], light: [4, 5] }),
    turban: hair("Turban", { cloth: [1] }),
    greyBun: hair("GrayBun", { grey: [1, 2] }),
    greyShort: hair("GrayShort", { grey: [1] }),
  },
  moods: {
    happy: face("Smile", [2, 3], [5]),
    laughing: face("SmileLol", [], [9, 10]),
    worried: face("Concerned", [2, 3], [5, 6, 7]),
    sad: face("Solemn", [], [4]),
    angry: face("VeryAngry", [], [3]),
    doubtful: face("Suspicious", [], [4, 5]),
    tired: face("Tired", [], [5]),
    determined: face("Driven", [2, 3], [5]),
    serious: face("Serious", [], [2]),
    "in love": face("LoveGrin", [], [5, 6]),
  },
  /** Mouths while talking, from nearly closed to wide open. */
  mouths: [
    face("ConcernedFear", [], [5, 6]).mouth,
    face("Explaining", [], [6, 7, 8]).mouth,
    face("SmileLol", [], [9, 10]).mouth,
  ],
  extras: {
    glasses: at("accessories/GlassRound", {}, 47, 241).ink,
    frames: at("accessories/GlassClubmaster", {}, 47, 241).ink,
    beard: at("facialHair/Full", {}, 123, 338).ink,
  },
};

const json = JSON.stringify(people);
writeFileSync(new URL("../src/people.json", import.meta.url), `${json}\n`);
console.log(`${Math.round(json.length / 1024)} KB`);
