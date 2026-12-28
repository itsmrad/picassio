/** Where a face is in a picture, from 0 to 1 across and down. */
export interface FaceBox {
  who: string;
  x: number;
  y: number;
  half: number;
}

/** Below this, a phone in daylight shows black. */
const SEEN = 60;

/** Finds faces that are too dark or burnt out, and pictures with nothing to see, in a small copy. */
export function judgeLight(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  faces: FaceBox[],
  isDarkOnPurpose: boolean,
): { notes: string[]; dark: string[] } {
  const bright = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    return pixels[at]! * 0.299 + pixels[at + 1]! * 0.587 + pixels[at + 2]! * 0.114;
  };
  const area = (x0: number, y0: number, x1: number, y1: number) => {
    let [sum, burnt, seen, count] = [0, 0, 0, 0];
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(height, y1); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, x1); x++) {
        const v = bright(x, y);
        sum += v;
        if (v > 246) burnt++;
        if (v > SEEN) seen++;
        count++;
      }
    }
    const of = (what: number) => what / Math.max(1, count);
    return { mean: of(sum), burnt: of(burnt), seen: of(seen) };
  };
  const [found, dark]: string[][] = [[], []];
  const all = area(0, 0, width, height);
  if (all.seen < (isDarkOnPurpose ? 0.1 : 0.2))
    dark!.push(
      'the picture is nearly black. Show it closer, with a lamp in it, or give the shot "brightness" 1.8.',
    );
  if (all.burnt > 0.2) found!.push('large parts are burnt out. Give the shot "brightness" 0.8.');
  for (const { who, x, y, half } of faces) {
    const face = area(
      (x - half) * width,
      y * height - half * width,
      (x + half) * width,
      y * height + half * width,
    );
    if (face.mean < 38)
      dark!.push(
        `the face of ${who} is too dark. Move them nearer to a lamp, or give the shot "brightness" 1.4.`,
      );
    // Eyes and teeth are white, but not half of a face.
    if (face.burnt > 0.3)
      found!.push(
        `the face of ${who} is burnt out. Move them away from the lamp, or give the shot "brightness" 0.8.`,
      );
  }
  return { notes: found!, dark: dark! };
}
