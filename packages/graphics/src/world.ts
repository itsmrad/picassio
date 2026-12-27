import { feature, mesh, neighbors } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import land from "world-atlas/countries-110m.json" with { type: "json" };
import india from "./borders-india.json" with { type: "json" };
import { nearest } from "./icons.ts";
import { type Point, simplify } from "./shapes.ts";
import type { Box } from "./stage.ts";
import { cut } from "./template.ts";

/**
 * Country outlines from Natural Earth. "international" draws borders as they are controlled in
 * practice, "india" as the government of India draws them: see scripts/make-borders.ts.
 * shortcut: small islands and city states are missing at this scale, use the 50m file for them.
 */

/** Whole names for the short ones on the map. */
export const FULL: Record<string, string> = {
  "W. Sahara": "Western Sahara",
  "United States of America": "United States",
  "Dem. Rep. Congo": "DR Congo",
  "Dominican Rep.": "Dominican Republic",
  "Falkland Is.": "Falkland Islands",
  "Fr. S. Antarctic Lands": "French Southern Lands",
  "Côte d'Ivoire": "Ivory Coast",
  "Central African Rep.": "Central African Republic",
  "Eq. Guinea": "Equatorial Guinea",
  "Solomon Is.": "Solomon Islands",
  "N. Cyprus": "Northern Cyprus",
  "Bosnia and Herz.": "Bosnia and Herzegovina",
  Macedonia: "North Macedonia",
  "S. Sudan": "South Sudan",
};
const ALIASES: Record<string, string> = {
  USA: "United States",
  US: "United States",
  America: "United States",
  "United States of America": "United States",
  UK: "United Kingdom",
  Britain: "United Kingdom",
  "Great Britain": "United Kingdom",
  UAE: "United Arab Emirates",
  "Czech Republic": "Czechia",
  "Democratic Republic of the Congo": "DR Congo",
  "Republic of the Congo": "Congo",
  "Côte d'Ivoire": "Ivory Coast",
  Eswatini: "eSwatini",
  Burma: "Myanmar",
  Türkiye: "Turkey",
  "East Timor": "Timor-Leste",
  Holland: "Netherlands",
};

export interface Country {
  name: string;
  /** Every piece of land, with holes, on the flat map. */
  shapes: { rings: Point[][]; box: Box; size: number }[];
  /** Around its main land, without far islands. */
  box: Box;
  /** The middle of its largest piece. */
  centre: Point;
  /** The countries it has a border with. */
  touches: string[];
}

/** Longitude and latitude on a flat map where shapes look natural up to the far north. */
export function project(lon: number, lat: number): Point {
  const held = Math.max(-85, Math.min(85, lat));
  return {
    x: (lon * Math.PI) / 180,
    y: -1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * ((held * Math.PI) / 180))),
  };
}

export function around(points: Point[]): Box {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export const corners = (box: Box): Point[] => [
  { x: box.x, y: box.y },
  { x: box.x + box.w, y: box.y + box.h },
];

function measure(ring: Point[]) {
  let area = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [a, b] = [ring[i]!, ring[i + 1]!];
    const cross = a.x * b.y - b.x * a.y;
    area += cross / 2;
    x += (a.x + b.x) * cross;
    y += (a.y + b.y) * cross;
  }
  return { size: Math.abs(area), centre: { x: x / (6 * area), y: y / (6 * area) } };
}

/** A ring that crosses the date line runs on past 180 degrees instead of jumping back. */
function unrolled(ring: number[][]): Point[] {
  let turn = 0;
  const points = ring.map(([lon, lat], i) => {
    const before = ring[i - 1]?.[0] ?? lon!;
    if (lon! - before > 180) turn -= 360;
    else if (lon! - before < -180) turn += 360;
    return project(lon! + turn, lat!);
  });
  const past = points.some((p) => p.x < -Math.PI - 0.01);
  return past ? points.map((p) => ({ x: p.x + 2 * Math.PI, y: p.y })) : points;
}

export type Atlas = Topology<{ countries: GeometryCollection<{ name: string }> }>;

export interface World {
  countries: Country[];
  /** Lines between two countries, without the coasts. */
  borders: Point[][];
}

/** Simplified outlines, from the finest to the coarsest, each with its error in degrees. */
const LEVELS = [0, 0.1, 0.2, 0.4];
const ATLASES = { international: land, india };
export type Borders = keyof typeof ATLASES;
const worlds = new Map<string, World>();

/** The map in just enough detail for a scale in pixels per unit. Borders shared by two countries stay shared. */
export function worldAt(scale: number, view: Borders = "international", slack = 2.5): World {
  const level =
    LEVELS.findLast((degrees) => ((degrees * Math.PI) / 180) * scale <= slack) ?? LEVELS[0]!;
  const key = `${view} ${level}`;
  let world = worlds.get(key);
  if (!world) {
    const atlas = coarser(ATLASES[view] as unknown as Atlas, level);
    world = { countries: read(atlas), borders: bordersOf(atlas) };
    worlds.set(key, world);
  }
  return world;
}

export function coarser(atlas: Atlas, degrees: number): Atlas {
  if (!degrees || !atlas.transform) return atlas;
  const tolerance = degrees / atlas.transform.scale[0];
  const arcs = atlas.arcs.map((arc) => {
    let [x, y] = [0, 0];
    const points = arc.map(([dx, dy]): [number, number] => {
      x += dx!;
      y += dy!;
      return [x, y];
    });
    return simplify(points, tolerance).map(([px, py], i, kept) =>
      i ? [px - kept[i - 1]![0], py - kept[i - 1]![1]] : [px, py],
    );
  });
  return { ...atlas, arcs };
}

function bordersOf(atlas: Atlas): Point[][] {
  return mesh(atlas, atlas.objects.countries, (a, b) => a !== b).coordinates.map((border) =>
    border.map(([lon, lat]) => project(lon!, lat!)),
  );
}

function read(topology: Atlas): Country[] {
  const { features } = feature(topology, topology.objects.countries);
  const nameOf = (i: number) => FULL[features[i]!.properties.name] ?? features[i]!.properties.name;
  const beside = neighbors(topology.objects.countries.geometries);
  return features.flatMap(({ geometry, properties }, i) => {
    const pieces =
      geometry?.type === "Polygon"
        ? [geometry.coordinates]
        : geometry?.type === "MultiPolygon"
          ? geometry.coordinates
          : [];
    const shapes = pieces.map((piece) => {
      const rings = piece.map(unrolled);
      return { rings, box: around(rings[0]!), ...measure(rings[0]!) };
    });
    if (!shapes.length || properties.name === "Antarctica") return [];
    const main = shapes.reduce((a, b) => (b.size > a.size ? b : a));
    const near = shapes.filter(
      (shape) => shape.size > main.size * 0.2 && Math.abs(shape.centre.x - main.centre.x) < Math.PI,
    );
    return [
      {
        name: nameOf(i),
        touches: beside[i]!.map(nameOf),
        shapes,
        box: around(near.flatMap((shape) => corners(shape.box))),
        centre: main.centre,
      },
    ];
  });
}

export const countries = (view?: Borders): Country[] => worldAt(Number.MAX_VALUE, view).countries;

const names = land.objects.countries.geometries
  .map(({ properties: { name } }) => FULL[name] ?? name)
  .filter((name) => name !== "Antarctica")
  .sort();
export const COUNTRY_NAMES = [...new Set([...names, ...Object.keys(ALIASES)])] as [
  string,
  ...string[],
];

export const countryCalled = (name: string, view?: Borders): Country | undefined =>
  countries(view).find((country) => country.name === (ALIASES[name] ?? name));

export const noSuchCountry = (name: string) =>
  `there is no country called "${cut(name)}" on this map. Close to it: ${nearest(cut(name), COUNTRY_NAMES).join(", ")}. For a small one, leave country out and give \`at\``;
