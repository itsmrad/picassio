import { HAN } from "./east-letters.ts";

/** Simplified Chinese, Traditional Chinese, Japanese, Korean. Each draws shared letters its own way. */
export type Region = "sc" | "tc" | "jp" | "kr";
const REGIONS: readonly Region[] = ["sc", "tc", "jp", "kr"];

export const EAST =
  /[\u3000-\u30ff\u3105-\u3129\u3131-\u318e\u4e00-\u9fff\uac00-\ud7a3\uff01-\uff9f]/;
const EACH = new RegExp(EAST, "g");

/** What the fonts have besides Han letters. scripts/east-fonts.py checks the same ranges. */
const OTHER: Record<Region, RegExp> = {
  sc: /[\u3000-\u3003\u3005-\u3020\uff01-\uff5e]/,
  tc: /[\u3000-\u3003\u3005-\u3020\uff01-\uff5e\u3105-\u3129]/,
  jp: /[\u3000-\u3003\u3005-\u3020\uff01-\uff5e\u3041-\u3096\u309b-\u30ff\uff61-\uff9f]/,
  kr: /[\u3000-\u3003\u3005-\u3020\uff01-\uff5e\u3131-\u318e\uac00-\ud7a3]/,
};
const han = Object.entries(HAN).map(
  ([region, bits]) => [region, Uint8Array.from(atob(bits), (c) => c.charCodeAt(0))] as const,
);
const hanOf = new Map<string, Uint8Array>(han);

function has(region: Region, letter: string): boolean {
  const at = letter.charCodeAt(0) - 0x4e00;
  if (at < 0 || at > 0x51ff) return OTHER[region].test(letter);
  return (((hanOf.get(region)?.[at >> 3] ?? 0) >> (at & 7)) & 1) === 1;
}

export const hasEastLetter = (letter: string) => REGIONS.some((region) => has(region, letter));

/**
 * The region whose font has the most letters of a text. "東京" alone could be Chinese or Japanese:
 * then it is `usual`, the region of the whole project.
 */
export function regionOf(text: string, usual?: Region): Region | undefined {
  const letters = text.match(EACH);
  if (!letters) return usual;
  const counts = REGIONS.map((region) => letters.filter((l) => has(region, l)).length);
  const best = REGIONS.filter((_, i) => counts[i] === Math.max(...counts));
  return usual && best.includes(usual) ? usual : best[0];
}

/** Regions whose fonts are needed for a text, in the order they are tried. */
export function regionsFor(text: string, region = regionOf(text)): Region[] {
  let left: string[] = text.match(EACH) ?? [];
  // Korean, and what a region's font lacks, is mostly written with the traditional letters.
  return [...new Set<Region>([region!, "tc", "jp", "sc", "kr"])].filter((r) => {
    const before = left.length;
    if (before) left = left.filter((l) => !has(r, l));
    return left.length < before;
  });
}
