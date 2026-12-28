import { createCanvas, loadImage } from "@napi-rs/canvas";

const GAP = 4;
const HEAD = 26;
/** Models look at a picture of about this size without making it smaller. */
const LARGEST = 1568;
/** How many pictures of a shot are looked at. */
export const PICTURES = 8;

export interface Row {
  id: string;
  duration: number;
  pictures: Buffer[];
}

/** Puts the pictures of each shot in rows, under its name and their seconds. */
export async function shotSheets(rows: Row[], isTall: boolean): Promise<Buffer[]> {
  const across = isTall ? PICTURES : PICTURES / 2;
  const wide = Math.floor((LARGEST - GAP) / across) - GAP;
  const high = Math.round(isTall ? (wide * 16) / 9 : (wide * 9) / 16);
  const tall = (PICTURES / across) * (high + GAP) + HEAD;
  const each = Math.floor(LARGEST / tall);
  const sheets: Buffer[] = [];
  for (let from = 0; from < rows.length; from += each) {
    const here = rows.slice(from, from + each);
    const sheet = createCanvas(LARGEST, here.length * tall);
    const pen = sheet.getContext("2d");
    pen.fillStyle = "#1b1b1f";
    pen.fillRect(0, 0, sheet.width, sheet.height);
    pen.font = "700 17px Montserrat, sans-serif";
    pen.textBaseline = "top";
    for (const [n, { id, duration, pictures }] of here.entries()) {
      pen.fillStyle = "#ffd84d";
      const times = pictures.map((_, i) => momentOf(duration, i).toFixed(1)).join("  ");
      pen.fillText(`${id}   ${times}`, GAP, n * tall + 5);
      for (const [i, picture] of pictures.entries()) {
        const x = GAP + (i % across) * (wide + GAP);
        const y = n * tall + HEAD + Math.floor(i / across) * (high + GAP);
        pen.drawImage(await loadImage(picture), x, y, wide, high);
      }
    }
    sheets.push(sheet.toBuffer("image/jpeg", 82));
  }
  return sheets;
}

export const momentOf = (duration: number, i: number) => (duration * (i + 0.05)) / PICTURES;
