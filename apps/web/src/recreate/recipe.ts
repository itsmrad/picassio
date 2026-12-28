import type { Recipe, RecipePart } from "@picassio/server/recipe";

/** What the person wants instead. */
export interface Mine {
  about: string;
  /** Keeps what happens in each shot, and changes only who and where. */
  sameStory: boolean;
  cast: Record<string, { words: string; pictures: string[] }>;
}
export type First = "pictures" | "shot" | "all";
export interface Recreation {
  id: string;
  name: string;
  status: "reading" | "ready" | "failed";
  progress: number;
  message: string | null;
  error: string | null;
  recipe: Recipe | null;
  mine: Mine;
  /** The most that each way to begin can cost, and what the whole video usually does. */
  costs: { pictures: number; shot: number; all: [low: number, high: number]; minutes: number };
  projectId: string | null;
  updatedAt: string;
}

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
