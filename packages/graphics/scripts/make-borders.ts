/**
 * Writes src/borders-india.json: the countries of the world with the borders India draws, as coarse as
 * the international map. The source is a public domain file of Natural Earth, 13 MB, which is not kept
 * here: ne_10m_admin_0_countries_ind.geojson from github.com/nvkelso/natural-earth-vector.
 * Run it with its path: npx tsx scripts/make-borders.ts <file>
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { FeatureCollection, MultiPolygon, Polygon, Position } from "geojson";
import { topology } from "topojson-server";
import { type Atlas, coarser, countries, FULL } from "../src/world.ts";

/** Names in the file that differ from the ones on the international map. */
const RENAMED: Record<string, string> = {
  "Republic of Korea": "South Korea",
  "Dem. Rep. Korea": "North Korea",
  "Republic of the Congo": "Congo",
  "Democratic Republic of the Congo": "DR Congo",
  "United States": "United States of America",
  "Fr. S. and Antarctic Lands": "Fr. S. Antarctic Lands",
  "North Macedonia": "Macedonia",
};
/** Square degrees. Smaller islands and holes are left out. */
const SMALLEST = 0.5;

const area = (ring: Position[]) =>
  Math.abs(
    ring.reduce((sum, [x, y], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length]!;
      return sum + (x! * y2! - x2! * y!) / 2;
    }, 0),
  );

const source: FeatureCollection<Polygon | MultiPolygon, { NAME: string }> = JSON.parse(
  readFileSync(process.argv[2]!, "utf8"),
);
const known = new Set(countries().map((country) => country.name));
const features = source.features.flatMap((country) => {
  const name = RENAMED[country.properties.NAME] ?? country.properties.NAME;
  if (!known.has(FULL[name] ?? name)) return [];
  const { geometry } = country;
  const pieces = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const largest = Math.max(...pieces.map((piece) => area(piece[0]!)));
  const coordinates = pieces
    .filter((piece) => area(piece[0]!) >= Math.min(SMALLEST, largest))
    .map((piece) => piece.filter((ring, i) => !i || area(ring) >= SMALLEST));
  return [
    {
      type: "Feature" as const,
      properties: { name },
      geometry: { type: "MultiPolygon" as const, coordinates },
    },
  ];
});
const full = topology({ countries: { type: "FeatureCollection", features } }, 1e4);
const { bbox: _, ...atlas } = coarser(full as unknown as Atlas, 0.25);
writeFileSync(new URL("../src/borders-india.json", import.meta.url), `${JSON.stringify(atlas)}\n`);
console.log(`${features.length} of ${known.size} countries`);
const missing = [...known].filter(
  (name) => !features.some(({ properties }) => (FULL[properties.name] ?? properties.name) === name),
);
console.log(`Not countries of their own on this map: ${missing.join(", ")}`);
