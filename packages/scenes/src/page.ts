import { type FaceBox, judgeLight } from "./light.ts";
import type { PlannedShot } from "./plan.ts";
import type { Film } from "./schema.ts";
import { openStage } from "./stage.ts";

/** What the server calls in the browser that films. */
export interface FilmPage {
  open(shots: PlannedShot[], size: { width: number; height: number; shape: Film["shape"] }): void;
  /** One picture as a JPEG, in base64. */
  picture(shot: number, frame: number, quality: number): string;
  /**
   * Several pictures side by side with their names, and what is wrong with their light. The shots
   * that are too dark to see are told by themselves as well.
   */
  sheet(
    of: { shot: number; frame: number }[],
    columns: number,
  ): { picture: string; notes: string[]; dark: { shot: string; why: string }[] };
}

let shots: PlannedShot[] = [];
let stage: ReturnType<typeof openStage>;
const canvas = document.createElement("canvas");
document.body.append(canvas);
const asJpeg = (from: HTMLCanvasElement, quality: number) =>
  from.toDataURL("image/jpeg", quality).split(",")[1]!;
const pen = (width: number, height: number) => {
  const made = document.createElement("canvas");
  Object.assign(made, { width, height });
  return made.getContext("2d", { willReadFrequently: true })!;
};
const GAP = 6;

const page: FilmPage = {
  open(list, { width, height, shape }) {
    shots = list;
    stage = openStage(canvas, width, height, shape);
  },
  picture(shot, frame, quality) {
    stage.draw(shots[shot]!, frame / 24);
    return asJpeg(canvas, quality);
  },
  sheet(of, columns) {
    const { width, height } = canvas;
    const sheet = pen(columns * (width + GAP), Math.ceil(of.length / columns) * (height + GAP));
    const small = pen(Math.round(width / 3), Math.round(height / 3));
    sheet.font = `800 ${Math.round(height / 26)}px "Scene Sans", sans-serif`;
    sheet.textBaseline = "top";
    const notes = new Set<string>();
    const dark = new Map<string, string>();
    for (const [i, { shot, frame }] of of.entries()) {
      const one = shots[shot]!;
      const faces: FaceBox[] = stage.draw(one, frame / 24);
      const [x, y] = [(i % columns) * (width + GAP), Math.floor(i / columns) * (height + GAP)];
      sheet.drawImage(canvas, x, y);
      small.drawImage(canvas, 0, 0, small.canvas.width, small.canvas.height);
      const { data } = small.getImageData(0, 0, small.canvas.width, small.canvas.height);
      const judged = judgeLight(
        data,
        small.canvas.width,
        small.canvas.height,
        faces,
        one.mood === "scary" || one.mood === "underground",
      );
      for (const note of [...judged.notes, ...judged.dark]) notes.add(`shot ${one.id}: ${note}`);
      if (judged.dark[0]) dark.set(one.id, `shot ${one.id}: ${judged.dark[0]}`);
      const name = `${one.id} ${(frame / 24).toFixed(1)}s`;
      sheet.fillStyle = "#000c";
      sheet.fillRect(x, y, sheet.measureText(name).width + 14, height / 20);
      sheet.fillStyle = "#fff";
      sheet.fillText(name, x + 7, y + 4);
    }
    return {
      picture: asJpeg(sheet.canvas, 0.86),
      notes: [...notes],
      dark: [...dark].map(([shot, why]) => ({ shot, why })),
    };
  },
};
Object.assign(globalThis, { page });
