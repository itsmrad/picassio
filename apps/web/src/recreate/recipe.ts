import type { Recipe, RecipePart } from "@picassio/server/recipe";

/** What the person wants instead. */
export interface Mine {
  about: string;
  /** Keeps what happens in each shot, and changes only who and where. */
  sameStory: boolean;
  cast: Record<string, Player>;
}
export interface Player {
  words: string;
  /** Ids of the person's own pictures. */
  pictures: string[];
  /** The person said that they may use the pictures. */
  allowed: boolean;
}
export const NOTHING_YET: Mine = { about: "", sameStory: false, cast: {} };
export const NOBODY_YET: Player = { words: "", pictures: [], allowed: false };
export type First = "pictures" | "shot" | "all";

export const LOOK = {
  rendering: "How it is made",
  lighting: "Light",
  colours: "Colours",
  lens: "Camera",
  background: "Background",
  imperfections: "Small flaws",
} satisfies Record<keyof Recipe["look"], string>;

const SURE_FROM = 0.7;
/** The parts to ask the person about. */
export const guesses = ({ sure }: Recipe) =>
  (Object.keys(sure) as RecipePart[]).filter(
    (part) => sure[part].unclear || sure[part].sure < SURE_FROM,
  );

/** The shot on screen at a moment. */
export const shotAt = (recipe: Recipe, ms: number) =>
  recipe.shots.find((shot) => ms < shot.endMs) ?? recipe.shots.at(-1)!;

/** "calm-friend" becomes "Calm friend". */
export const nameOf = (id: string) => {
  const words = id.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
