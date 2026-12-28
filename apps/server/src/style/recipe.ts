import { z } from "zod";
import { CutKind, FIELDS } from "./fields.ts";

/**
 * What kind of video a reference is, so that a new one of the same kind can be made: what its world
 * is made of, who is in it, and what each shot does. How it is edited is in `fields.ts`.
 * It describes kinds, never a brand, a name, or a real person.
 */

export const MEDIUMS = {
  filmed: "Filmed",
  "real-looking": "Made to look filmed",
  "3d-cartoon": "3D cartoon",
  "blocky-3d": "Blocky 3D",
  "low-poly": "Simple 3D with flat faces",
  clay: "Clay",
  puppet: "Puppets",
  anime: "Anime",
  "cartoon-2d": "2D cartoon",
  comic: "Comic",
  pixel: "Pixel art",
  painting: "Painting",
  gameplay: "Gameplay",
  screen: "Screen recording",
  graphics: "Text and graphics",
  mixed: "Mixed",
} as const;
export type Medium = keyof typeof MEDIUMS;
export const Medium = z.enum(Object.keys(MEDIUMS) as [Medium, ...Medium[]]);

export const Layout = z.enum(["full", "split-top-bottom", "split-side", "inset"]);
export const NARRATOR = "narrator";

const line = (max: number) => z.string().trim().min(1).max(max);
/** Empty when there is nothing to say. */
const maybe = (max: number) => z.string().trim().max(max).default("");
const ms = z.number().int().min(0);
const share = z.number().min(0).max(1);
/** Short, because steps of making the video are named after them. */
export const LONGEST_ID = 20;
const id = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/)
  .max(LONGEST_ID)
  .refine((name) => name !== NARRATOR, "The narrator is not one of the characters.");

/** All in words that a picture model can use. */
export const RecipeLook = z.object({
  rendering: line(400),
  lighting: maybe(300),
  lens: maybe(300),
  colours: maybe(300),
  background: maybe(300),
  /** What keeps it from looking too clean, such as grain or a shaking hand. */
  imperfections: maybe(300),
});

export const CastMember = z.object({
  id,
  /** What they do in the story: "the one who is fooled". */
  role: line(120),
  look: line(800),
  /** How they sound. Empty when they never speak. */
  voice: maybe(300),
  /** The shot that shows them best. */
  bestShot: z.string().optional(),
});

export const Place = z.object({ id, look: line(800), bestShot: z.string().optional() });

export const RecipeShot = z.object({
  /** `s01`, in the order they are shown. */
  id: z.string().regex(/^s\d{2,4}$/),
  startMs: ms,
  endMs: ms,
  framing: line(200),
  camera: line(200),
  /** Whether something in the picture moves. Without it, a picture with a slow zoom is enough. */
  moves: z.boolean(),
  cast: z.array(id).max(12),
  place: id.optional(),
  action: line(600),
  /** Who says what, in order. `who` is one of the cast, or "narrator". */
  says: z
    .array(z.object({ who: z.string(), words: line(2000) }))
    .max(20)
    .default([]),
  /** Lettering that is not a caption. */
  text: maybe(400),
  sound: maybe(200),
  /** How this shot comes in. */
  into: CutKind,
  layout: Layout,
  /** What the other part shows when the layout is not full. */
  beside: maybe(400),
});
export type RecipeShot = z.infer<typeof RecipeShot>;

/** The formula without the story, so that another story fits it. */
export const Format = z.object({
  hook: line(400),
  beats: z
    .array(z.object({ name: line(80), share }))
    .min(1)
    .max(12),
  turn: maybe(400),
  ending: line(400),
  /** The end leads back into the start. */
  loops: z.boolean(),
});

/** The parts a person can correct, and that the reader is more or less sure of. */
export const RECIPE_PARTS = [
  "kind",
  "medium",
  "look",
  "cast",
  "places",
  "format",
  "shots",
  "narrator",
  "music",
] as const;
export const RecipePart = z.enum(RECIPE_PARTS);
export type RecipePart = z.infer<typeof RecipePart>;

const Sure = z.object({
  sure: share,
  /** The moment that shows it. */
  atMs: ms.optional(),
  /** What is not clear, for the person. */
  unclear: maybe(300),
});

export const Recipe = z
  .object({
    version: z.literal(1),
    kind: line(300),
    medium: Medium,
    aspect: FIELDS["format.aspect"].schema,
    durationMs: ms,
    look: RecipeLook,
    cast: z.array(CastMember).max(12),
    places: z.array(Place).max(20),
    format: Format,
    shots: z.array(RecipeShot).min(1).max(400),
    narrator: z.object({
      present: z.boolean(),
      /** Two-letter code. Empty when nobody speaks. */
      language: maybe(10),
      manner: maybe(300),
      wordsPerMin: z.number().min(0).max(500).optional(),
    }),
    music: z.object({
      present: z.boolean(),
      mood: maybe(200),
      bpm: z.number().min(40).max(220).optional(),
    }),
    sure: z.record(RecipePart, Sure),
  })
  .superRefine((recipe, context) => {
    const wrong = (message: string, ...path: Array<string | number>) =>
      context.addIssue({ code: "custom", message, path });
    const cast = new Set(recipe.cast.map((c) => c.id));
    const places = new Set(recipe.places.map((p) => p.id));
    const shots = new Set(recipe.shots.map((s) => s.id));
    if (cast.size < recipe.cast.length) wrong("Two characters have the same id.", "cast");
    if (places.size < recipe.places.length) wrong("Two places have the same id.", "places");
    if (shots.size < recipe.shots.length) wrong("Two shots have the same id.", "shots");
    for (const part of ["cast", "places"] as const) {
      recipe[part].forEach(({ bestShot }, i) => {
        if (bestShot && !shots.has(bestShot)) wrong(`No shot "${bestShot}".`, part, i, "bestShot");
      });
    }
    recipe.shots.forEach((shot, i) => {
      if (shot.endMs <= shot.startMs) wrong("A shot must end after it starts.", "shots", i);
      if (i && shot.startMs < recipe.shots[i - 1]!.endMs)
        wrong("Shots must follow each other.", "shots", i);
      if (shot.endMs > recipe.durationMs) wrong("A shot ends after the video.", "shots", i);
      if (shot.place && !places.has(shot.place)) wrong(`No place "${shot.place}".`, "shots", i);
      for (const who of [...shot.cast, ...shot.says.map((s) => s.who)]) {
        if (who !== NARRATOR && !cast.has(who))
          wrong(
            `Shot ${shot.id} still has "${who}", who is not one of the characters.`,
            "shots",
            i,
          );
      }
    });
    const total = recipe.format.beats.reduce((sum, beat) => sum + beat.share, 0);
    if (Math.abs(total - 1) > 0.05) wrong("The parts of the story must add up to 1.", "format");
  });
export type Recipe = z.infer<typeof Recipe>;

/** What a person sends to correct a recipe. Each part replaces the whole part. */
export const RecipeChange = z
  .strictObject({
    kind: Recipe.shape.kind,
    medium: Recipe.shape.medium,
    look: Recipe.shape.look,
    cast: Recipe.shape.cast,
    places: Recipe.shape.places,
    format: Recipe.shape.format,
    shots: Recipe.shape.shots,
    narrator: Recipe.shape.narrator,
    music: Recipe.shape.music,
  })
  .partial();
export type RecipeChange = z.infer<typeof RecipeChange>;

/** Puts in what a person corrected, which is certain from then on. Says what is wrong, if anything. */
export function correct(recipe: Recipe, change: RecipeChange) {
  const next = { ...recipe, ...change, sure: { ...recipe.sure } };
  for (const part of RECIPE_PARTS) {
    if (change[part] !== undefined) next.sure[part] = { sure: 1, unclear: "" };
  }
  // Somebody or somewhere that was taken out also leaves the shots. Their words need a new speaker.
  if (!change.shots) {
    const cast = new Set(next.cast.map((c) => c.id));
    const places = new Set(next.places.map((p) => p.id));
    next.shots = recipe.shots.map(({ place, ...shot }) => ({
      ...shot,
      ...(place && places.has(place) && { place }),
      cast: shot.cast.filter((name) => cast.has(name)),
    }));
  }
  return Recipe.safeParse(next);
}
