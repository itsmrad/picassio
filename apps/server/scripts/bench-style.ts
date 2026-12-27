/**
 * Films the same footage with and without a style, and measures how close each comes to videos
 * whose style is known:
 *   node scripts/bench-style.ts <folder> [fast] [calm]
 */
import { mkdirSync } from "node:fs";
import { analyse } from "../src/style/analyse.ts";
import { ffmpeg, plainFootage, prove } from "../test/style/proof.ts";
import { CALM, FAST, makeReference, spoken } from "../test/style/references.ts";

const [dir = "bench-style", ...only] = process.argv.slice(2);
const REFERENCES = {
  fast: { plan: FAST, canvas: { width: 1080, height: 1920, fps: 30 as const } },
  calm: { plan: CALM, canvas: { width: 1920, height: 1080, fps: 24 as const } },
};

for (const [name, { plan, canvas }] of Object.entries(REFERENCES)) {
  if (only.length && !only.includes(name)) continue;
  const folder = `${dir}/${name}`;
  mkdirSync(folder, { recursive: true });
  const reference = await makeReference(folder, "reference", plan);
  const said = spoken(plan);
  const transcribe = said.length ? async () => said : undefined;
  const { measures } = await analyse(reference, { ffmpeg, transcribe });
  const { before, after, notes, parts } = await prove(
    folder,
    name,
    measures,
    await plainFootage(folder, canvas),
  );
  console.log(`${name}: ${before.total} without the style, ${after.total} with it`);
  const was = new Map(before.fields.map((f) => [f.key, f.distance]));
  for (const { key, distance } of after.fields) {
    console.log(`  ${key.padEnd(26)} ${was.get(key) ?? "-"} -> ${distance}`);
  }
  for (const p of parts) console.log(`  ${p.name}: ${p.result}. ${p.why ?? ""}`);
  for (const note of notes) console.log(`  note: ${note}`);
}
