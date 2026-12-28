import { HAN, MORE_HAN, SIGNS } from "./east-letters.ts";

/** Simplified Chinese, Traditional Chinese, Japanese, Korean. Each draws shared letters its own way. */
export type Region = "sc" | "tc" | "jp" | "kr";
const REGIONS: readonly Region[] = ["sc", "tc", "jp", "kr"];

export const EAST = new RegExp(
  `[\\u3000-\\u30ff\\u3105-\\u3129\\u3131-\\u318e\\uac00-\\ud7a3\\uff01-\\uff9f\\p{Script=Han}${SIGNS}]`,
  "u",
);
const EACH = new RegExp(EAST, "gu");

/** What the fonts have besides Han letters. scripts/east-fonts.py checks the same ranges. */
const other = (more = "") =>
  new RegExp(`[\\u3000-\\u3003\\u3005-\\u3020\\uff01-\\uff5e${SIGNS}${more}]`);
const OTHER: Record<Region, RegExp> = {
  sc: other(),
  tc: other("\\u3105-\\u3129"),
  jp: other("\\u3041-\\u3096\\u309b-\\u30ff\\uff61-\\uff9f"),
  kr: other("\\u3131-\\u318e\\uac00-\\ud7a3"),
};
const bitsOf = (region: Region) => Uint8Array.from(atob(HAN[region]), (c) => c.charCodeAt(0));
const HAN_BITS = { sc: bitsOf("sc"), tc: bitsOf("tc"), jp: bitsOf("jp"), kr: bitsOf("kr") };

function has(region: Region, letter: string): boolean {
  const at = letter.codePointAt(0)! - 0x4e00;
  if (at >= 0 && at <= 0x51ff) return (((HAN_BITS[region][at >> 3] ?? 0) >> (at & 7)) & 1) === 1;
  return OTHER[region].test(letter) || MORE_HAN[region].includes(letter);
}

export const hasEastLetter = (letter: string) => REGIONS.some((region) => has(region, letter));

/** Everyday letters in Japan. The Traditional Chinese font has them too, but there they are rare. */
const JAPANESE = /[伝俵唄埼扱捗繰豊銃雰]/u;

/**
 * The region whose font has the most letters of a text. "東京" alone could be Chinese or Japanese:
 * then it is `usual`, the region of the whole project.
 */
export function regionOf(text: string, usual?: Region): Region | undefined {
  const letters = text.match(EACH);
  if (!letters) return usual;
  const counts = REGIONS.map((region) => letters.filter((l) => has(region, l)).length);
  const best = REGIONS.filter((_, i) => counts[i] === Math.max(...counts));
  if (usual && best.includes(usual)) return usual;
  return best.includes("jp") && JAPANESE.test(text) ? "jp" : best[0];
}

/** The letters each region's font draws in a text, with the regions in the order they are tried. */
export function lettersFor(text: string, region = regionOf(text)): Map<Region, string> {
  let left: string[] = text.match(EACH) ?? [];
  const found = new Map<Region, string>();
  // Korean, and what a region's font lacks, is mostly written with the traditional letters.
  for (const r of new Set<Region>([region!, "tc", "jp", "sc", "kr"])) {
    if (!left.length) break;
    const letters = left.filter((l) => has(r, l));
    if (letters.length) found.set(r, letters.join(""));
    left = left.filter((l) => !has(r, l));
  }
  return found;
}
