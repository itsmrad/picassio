import { createCanvas } from "@napi-rs/canvas";
import { breakLines } from "@picassio/render";
import type { Film, FilmPlan } from "@picassio/scenes";
import type { SceneCamera } from "./browser.ts";
import { sizeAt } from "./film.ts";
import { finisher } from "./finished.ts";
import { type Heard, heardText, momentsOf } from "./seen.ts";

/** Models look at a picture of about this size without making it smaller. */
const LARGEST = 1568;
/** How high a frame is, so that as many shots as can be read fit in one picture. */
const HIGH: Record<Film["shape"], number> = { "9:16": 320, "4:5": 280, "1:1": 240, "16:9": 176 };
/** A few shots are shown larger. */
const FEW = 4;
const LARGER = 1.4;
const GAP = 4;
const TEXT = 17;
const LINE = 21;
const HEAD = 2 * LINE + 8;

export interface Looked {
  pictures: Buffer[];
  notes: string[];
  /** Why a shot is too dark to see, by its id. */
  dark: Map<string, string>;
}

/**
 * Shows each shot under the words that are spoken in it, before, at, and after what happens, with its
 * captions and sound words, as the viewer gets it.
 */
export async function storySheets(
  camera: SceneCamera,
  plan: FilmPlan,
  film: { title: string; label?: string },
  heard: Heard[][],
  chosen: number[],
  /** Called for each shot with its middle frame as a JPEG in base64, without words on it. */
  onShot: (shot: number, jpeg: string) => Promise<void> = async () => {},
): Promise<Looked> {
  const { shots, shape } = plan;
  const finish = finisher(plan, film);
  const high = Math.round(HIGH[shape] * (chosen.length <= FEW ? LARGER : 1));
  const size = sizeAt(shape, high);
  const [wide, tall] = [3 * (size.width + GAP) + GAP, size.height + HEAD + GAP];
  const columns = Math.max(1, Math.floor(LARGEST / wide));
  const each = columns * Math.max(1, Math.floor(LARGEST / tall));
  await camera.open(shots, size);
  const looked: Looked = { pictures: [], notes: [], dark: new Map() };
  const notes = new Set<string>();
  for (let from = 0; from < chosen.length; from += each) {
    const here = chosen.slice(from, from + each);
    const across = Math.min(columns, here.length);
    const sheet = createCanvas(across * wide, Math.ceil(here.length / columns) * tall);
    const pen = sheet.getContext("2d");
    pen.fillStyle = "#1b1b1f";
    pen.fillRect(0, 0, sheet.width, sheet.height);
    for (const [n, i] of here.entries()) {
      const shot = shots[i]!;
      const [x, y] = [(n % columns) * wide + GAP, Math.floor(n / columns) * tall];
      pen.font = `700 ${TEXT}px Montserrat, sans-serif`;
      pen.textBaseline = "top";
      pen.fillStyle = "#ffd84d";
      pen.fillText(shot.id, x, y + 6);
      const indent = pen.measureText(`${shot.id}  `).width;
      pen.fillStyle = "#ffffff";
      const lines = breakLines(
        heardText(heard[i]!),
        wide - 2 * GAP - indent,
        (text) => pen.measureText(text).width,
      );
      const shown = lines.length > 2 ? [lines[0]!, `${lines[1]} ...`] : lines;
      for (const [k, line] of shown.entries()) pen.fillText(line, x + indent, y + 6 + k * LINE);
      const dark: string[] = [];
      let middle = "";
      for (const [k, frame] of momentsOf(shot).entries()) {
        const one = await camera.sheet([{ shot: i, frame }], 1);
        for (const note of one.notes) notes.add(note);
        dark.push(...one.dark.map(({ why }) => why));
        if (k === 1) middle = one.picture;
        const picture = await finish(Buffer.from(one.picture, "base64"), shot.from + frame, size);
        const { width, height } = size;
        const at = [x + k * (width + GAP), y + HEAD] as const;
        pen.drawImage(picture, 0, 0, width, height, ...at, width, height);
      }
      await onShot(i, middle);
      // A lamp may go out in a shot, but most of it has to be seen.
      if (dark.length > 1) looked.dark.set(shot.id, dark[0]!);
    }
    looked.pictures.push(sheet.toBuffer("image/jpeg", 82));
  }
  looked.notes = [...notes];
  return looked;
}
