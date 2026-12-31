import { type Canvas, createCanvas, type Image } from "@napi-rs/canvas";
import { registerFonts } from "@picassio/render/node";
import type { Size } from "../media/picture.ts";

/** One JPEG with pictures side by side, left to right, then down, each with its number in the corner. */
export async function numbered(
  pictures: (Image | Canvas)[],
  { size, columns, first }: { size: Size; columns: number; first: number },
): Promise<Buffer> {
  registerFonts();
  const [w, h] = [size.width + 6, size.height + 6];
  const canvas = createCanvas(
    Math.min(columns, pictures.length) * w,
    Math.ceil(pictures.length / columns) * h,
  );
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = '20px "Inter"';
  for (const [i, picture] of pictures.entries()) {
    const [x, y] = [(i % columns) * w, Math.floor(i / columns) * h];
    ctx.drawImage(picture, x, y);
    ctx.fillStyle = "#fff";
    ctx.fillRect(x, y, 36, 26);
    ctx.fillStyle = "#000";
    ctx.fillText(String(first + i), x + 6, y + 20);
  }
  return canvas.encode("jpeg", 85);
}
