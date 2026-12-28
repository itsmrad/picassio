import { createCanvas, type Image } from "@napi-rs/canvas";
import type { Canvas } from "@picassio/core";
import { registerFonts } from "@picassio/render/node";
import { keptShare } from "./rank.ts";

/** Small pictures on one large one, because a model pays for each picture that it is shown. */

export interface Cell {
  label: string;
  picture: Image;
  /** Which part fills the frame, from `lookOver`. */
  focus: number;
}

export const ACROSS = 6;
const SIZE = 224;
const GAP = 8;

/** One row for each shot. What the frame would cut off is dark. */
export function drawSheet(rows: Cell[][], frame: Pick<Canvas, "width" | "height">): Buffer {
  registerFonts();
  const step = SIZE + GAP;
  const canvas = createCanvas(ACROSS * step + GAP, rows.length * step + GAP);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = "bold 26px Inter";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  rows.forEach((cells, row) => {
    cells.forEach(({ label, picture, focus }, column) => {
      const left = GAP + column * step;
      const top = GAP + row * step;
      const ratio = Math.min(SIZE / picture.width, SIZE / picture.height);
      const width = picture.width * ratio;
      const height = picture.height * ratio;
      const x = left + (SIZE - width) / 2;
      const y = top + (SIZE - height) / 2;
      ctx.drawImage(picture, x, y, width, height);
      ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
      const lost = 1 - keptShare(picture, frame);
      if (picture.width / picture.height > frame.width / frame.height) {
        ctx.fillRect(x, y, width * lost * focus, height);
        ctx.fillRect(x + width * (1 - lost * (1 - focus)), y, width * lost * (1 - focus), height);
      } else {
        ctx.fillRect(x, y, width, height * lost * focus);
        ctx.fillRect(x, y + height * (1 - lost * (1 - focus)), width, height * lost * (1 - focus));
      }
      ctx.fillStyle = "#000000";
      ctx.fillRect(left, top, 54, 36);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, left + 27, top + 19);
    });
  });
  return canvas.toBuffer("image/jpeg", 80);
}
