/** A part of a picture, from 0 to 1: `top` and `bottom` from its top, `left` and `right` from its left. */
export interface Area {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * What each app leaves free of its own buttons and texts on a tall picture. Read on 28 December 2026:
 *
 * - instagram: "leave roughly 14% of the top, 35% of the bottom, and 6% on each side free"
 *   (facebook.com/business/ads-guide, video on Reels).
 * - youtube: keep out of "the top 10%, the bottom 25%, and the right-hand 10%"
 *   (business.google.com, Shorts ads).
 * - tiktok: the picture of the safe zone at ads.tiktok.com/help (In-Feed, standard). Its buttons begin at 0.85.
 *   For advertisements it wants 0.11 free at the left, and below 0.44 even 0.28 at the right, because very
 *   long phones cut off the sides. Large captions in the middle do not fit in that, so they do not keep to it.
 */
export const LEFT_FREE: Record<"instagram" | "youtube" | "tiktok", Area> = {
  instagram: { top: 0.14, bottom: 0.65, left: 0.06, right: 0.94 },
  youtube: { top: 0.1, bottom: 0.75, left: 0, right: 0.9 },
  tiktok: { top: 0.125, bottom: 0.656, left: 0, right: 0.85 },
};

/** What all of them leave free. */
export const FREE_IN_ALL: Area = {
  top: Math.max(...Object.values(LEFT_FREE).map((area) => area.top)),
  bottom: Math.min(...Object.values(LEFT_FREE).map((area) => area.bottom)),
  left: Math.max(...Object.values(LEFT_FREE).map((area) => area.left)),
  right: Math.min(...Object.values(LEFT_FREE).map((area) => area.right)),
};
