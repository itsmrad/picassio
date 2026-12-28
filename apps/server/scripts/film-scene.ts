/** Films a scene from a file, to look at it: tsx scripts/film-scene.ts film.json out-folder [frames each shot] [height] */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Film, planFilm, SHAPES } from "@picassio/scenes";
import { openCamera } from "../src/scenes/browser.ts";

const [file, out, each = "1", high = "1280"] = process.argv.slice(2);
const film = Film.parse(JSON.parse(await readFile(file!, "utf8")));
const { plan, problems } = planFilm(film);
if (problems.length) console.log(problems.join("\n"));
await mkdir(out!, { recursive: true });
const { width, height } = SHAPES[film.shape];
const size = {
  height: Number(high),
  width: Math.round((Number(high) * width) / height / 2) * 2,
  shape: film.shape,
};
const camera = await openCamera(
  { SCENES_SANDBOX: process.env.SCENES_NO_SANDBOX !== "1", SCENES_MEMORY_GB: 3 },
  new AbortController().signal,
);
await camera.open(plan.shots, size);
const only = process.env.ONLY?.split(",");
for (const [i, shot] of plan.shots.entries()) {
  if (only && !only.includes(shot.id)) continue;
  for (let k = 0; k < Number(each); k++) {
    const frame = Math.floor(((k + 0.5) / Number(each)) * shot.frames);
    const began = Date.now();
    const picture = await camera.picture(i, frame);
    await writeFile(join(out!, `${String(i).padStart(2, "0")}-${shot.id}-${k}.jpg`), picture);
    console.log(shot.id, frame, Date.now() - began, "ms");
  }
}
if (camera.problems.length) console.log([...new Set(camera.problems)].slice(0, 5).join("\n"));
await camera.close();
