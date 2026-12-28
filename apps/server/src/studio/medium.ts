import type { Medium } from "../style/recipe.ts";
import { type Film, NARRATOR, type Scene, type Shot } from "./plan.ts";

/**
 * Words for the models that make pictures and clips. Code writes them, so that every shot of a video
 * starts from the same description, and only what happens in it differs.
 *
 * Nobody has compared results from real models yet. The words say what each medium is made of,
 * because a model that hears only its name falls back to a smooth, average look.
 */
interface Words {
  /** What a single picture is, and what it is made of. */
  picture: string;
  /** What would give it away. */
  without: string;
  /** How things move in it. */
  motion: string;
}

const WORDS: Record<Exclude<Medium, "screen" | "graphics">, Words> = {
  filmed: {
    picture:
      "A frame from a video that somebody filmed with a phone: natural skin with pores, ordinary clothes with creases, real clutter, slightly uneven exposure",
    without: "No studio gloss, no smooth skin, no posed smile",
    motion:
      "Natural weight and timing, small unplanned movements, blinking, a slightly unsteady hand",
  },
  "real-looking": {
    picture:
      "A photographic frame from a film: real materials, natural skin with pores, light that comes from things in the scene",
    without: "No drawn lines, no plastic skin, no cartoon proportions",
    motion: "Natural weight and timing, small movements of eyes, hands, and cloth",
  },
  "3d-cartoon": {
    picture:
      "A frame from a 3D animated film: rounded characters with large expressive eyes, soft skin that lets a little light through, detailed cloth and hair, soft light from a large source",
    without: "No photographic people, no drawn outlines",
    motion:
      "Lively cartoon acting: a small wind-up before each move, a little stretch, and a soft settle",
  },
  "blocky-3d": {
    picture:
      "A frame from a simple 3D game with toy-like characters built only from plain blocks: a block for the head, one for the body, one straight block for each arm and leg, with a flat face printed on the front of the head, hard edges, smooth plastic, simple game light",
    without: "No fingers, no elbows or knees, no rounded bodies, no real skin or cloth",
    motion:
      "Stiff game movement: arms and legs swing as whole blocks from the shoulder and hip, the body turns as one piece, and the printed face changes from one flat face to another",
  },
  "low-poly": {
    picture:
      "A simple 3D render made of few large flat faces, each in one plain colour, with visible hard edges and no textures",
    without: "No smooth curves, no fine detail, no photographic surfaces",
    motion: "Simple, clean movement of whole shapes. The flat faces never melt or round off",
  },
  clay: {
    picture:
      "A photograph of a stop-motion set: characters modelled by hand from clay, with fingerprints, small dents, and slightly uneven edges, in a tiny set of card, wood, and paint, under small studio lamps",
    without: "No computer-smooth surfaces, no real skin, no drawn lines",
    motion:
      "Stop-motion: twelve poses a second, each held for a moment, with tiny jumps in the clay between them. Never a smooth glide",
  },
  puppet: {
    picture:
      "A photograph of hand puppets on a small stage: felt and wool with visible stitches, button or glass eyes, simple built scenery, warm stage light",
    without: "No real skin, no computer-smooth surfaces",
    motion:
      "Moved by a hand from below: the head bobs, the mouth opens and shuts as one flap, the arms are loose",
  },
  anime: {
    picture:
      "A frame of hand-drawn Japanese-style animation: thin clean ink lines, flat colours with one hard-edged tone of shadow, painted background with more detail than the figures",
    without: "No 3D shading, no soft gradients on skin, no photographic texture",
    motion:
      "Limited drawn animation: the figure holds still while hair, cloth, eyes, or mouth move, with few drawings a second. The lines stay clean and flat",
  },
  "cartoon-2d": {
    picture:
      "A frame of a flat 2D cartoon: bold outlines of even width, simple shapes, flat bright colours, a plain background",
    without: "No 3D shading, no photographic texture, no fine detail",
    motion: "Snappy cartoon movement between strong poses, with outlines that stay even",
  },
  comic: {
    picture:
      "One panel of a printed comic: inked lines of changing width, solid blacks, flat colours with visible print dots",
    without: "No speech balloons, no photographic texture, no 3D shading",
    motion:
      "Almost still, like a panel that comes alive: only one or two things move, and the ink stays as drawn",
  },
  pixel: {
    picture:
      "Pixel art: a coarse grid of large square pixels, few colours, no smoothing between them, like a scene from an old console game",
    without: "No smooth lines, no gradients, no photographic texture",
    motion:
      "A few repeated frames, moving in whole pixels. The grid stays fixed and never blurs or shifts",
  },
  painting: {
    picture:
      "A painting on canvas: visible brush strokes, layers of paint, soft and hard edges mixed, colours that blend where they meet",
    without: "No photographic detail, no clean outlines",
    motion:
      "Slow movement, as if the painting breathed: light, water, cloth, and hair. The strokes stay on the canvas",
  },
  gameplay: {
    picture:
      "A frame of play from an invented 3D video game, seen from behind or beside the player's character, with game light and simple repeated scenery",
    without: "No score, no buttons, no menus, no photographic people",
    motion:
      "Steady game movement: the character runs or turns at an even speed and the camera follows at a fixed distance",
  },
  mixed: {
    picture: "A frame from a short video",
    without: "Nothing in it changes from one way of making pictures to another",
    motion: "Movement that suits what each thing is made of",
  },
};

/** A video of moving words is what the studio makes from a brief, and nobody can film a program that does not exist. */
export const canMake = (medium: Medium): medium is keyof typeof WORDS => medium in WORDS;
const wordsFor = (medium: Medium) => (canMake(medium) ? WORDS[medium] : WORDS.mixed);

const sentences = (...parts: (string | false | undefined)[]) =>
  parts.flatMap((part) => (part ? [`${part.trim().replace(/[.\s]+$/, "")}.`] : [])).join(" ");

const NO_TEXT = "No writing, letters, numbers, logos, or watermarks anywhere";

type Member = Film["cast"][number];
type Place = Film["places"][number];

/** The picture that shows every later shot what somebody looks like. */
export const castPrompt = ({ medium, look }: Film, { look: person, pictures }: Member) => {
  const { picture, without } = wordsFor(medium);
  return [
    sentences(picture, look.rendering),
    sentences(
      `One character, alone: ${person}`,
      pictures.length > 0 &&
        "It is the one in the pictures given, made in this medium. Keep what makes them easy to recognise: shape, face, hair, colours, and clothes",
      "Four views of the same character side by side: the whole figure from the front, from the side, and from behind, all the same height, and the face from close by",
      "Standing upright, arms a little away from the body, a calm face, the same clothes and colours in every view",
      "Plain light grey background, soft even light, everything sharp",
    ),
    sentences(without, "Nobody else", NO_TEXT),
  ].join("\n");
};

/** The same for a place. It is empty, so that nobody from it walks into a shot. */
export const placePrompt = ({ medium, look }: Film, { look: place }: Place) => {
  const { picture, without } = wordsFor(medium);
  return [
    sentences(picture, look.rendering),
    sentences(`An empty place: ${place}`, "A wide view that shows where everything stands"),
    sentences(look.lighting, look.colours, look.background, look.imperfections),
    sentences(without, "No people, animals, or characters", NO_TEXT),
  ].join("\n");
};

export interface Seen {
  cast: Member[];
  place?: Place;
}
/** Who and what is in a shot, in the order in which their pictures are handed over. */
export function seenIn(film: Film, { cast, place }: Shot): Seen {
  return {
    cast: cast.flatMap((id) => film.cast.filter((c) => c.id === id)),
    place: film.places.find((p) => p.id === place),
  };
}

/** How prompts call somebody: "calm-friend" in the script is "calm friend" here. */
export const nameOf = (id: string) => id.replaceAll("-", " ");
export const PLACE_NAME = "The place";

/** Says who is who. */
const introduce = ({ cast, place }: Seen) => [
  ...cast.map((member) =>
    sentences(
      `${nameOf(member.id)}: ${member.look}`,
      "Keep the shape, face, colours, clothes, and proportions exactly as in the picture given, but not its background or its pose",
    ),
  ),
  ...(place
    ? [
        sentences(
          `${PLACE_NAME}: ${place.look}`,
          "It is the same place as in the picture given, seen from where this shot needs it",
        ),
      ]
    : []),
];

/**
 * Tells a model which picture is whom.
 * shortcut: every model gets the same words, use the roles of a request once it has them.
 */
export const numbered = (names: string[], prompt: string) =>
  names.length
    ? `${names.map((n, i) => `Image ${i + 1} shows ${n}.`).join(" ")}\n${prompt}`
    : prompt;

/** The first picture of a shot. It is made from the pictures of who and what is in it. */
export function framePrompt(film: Film, scene: Scene): string {
  const { medium, look } = film;
  const { picture, without } = wordsFor(medium);
  const shot = scene.shot!;
  const seen = seenIn(film, shot);
  const all = seen.cast.length;
  return [
    sentences(picture, look.rendering),
    sentences(`The shot: ${shot.framing}`, `What happens: ${scene.show}`),
    ...introduce(seen),
    sentences(
      look.lighting,
      look.lens,
      look.colours,
      !seen.place && look.background,
      look.imperfections,
    ),
    sentences(
      without,
      all ? `Exactly ${all === 1 ? "one character" : `${all} characters`}, each shown once` : "",
      "One single picture that fills the frame, without borders or panels",
      NO_TEXT,
    ),
  ].join("\n");
}

export const OLD_PICTURE = "the picture to change";

/** Changes a picture that is nearly right. The old one comes first, then who and what is in it. */
export function changePrompt(film: Film, scene: Scene, note: string): string {
  const { picture, without } = wordsFor(film.medium);
  return [
    sentences(`Change ${OLD_PICTURE}: ${note}`, "Keep everything else in it as it is"),
    ...introduce(seenIn(film, scene.shot!)),
    sentences(`It stays ${picture[0]!.toLowerCase()}${picture.slice(1)}`, without, NO_TEXT),
  ].join("\n");
}

/**
 * How a shot moves. It starts from its picture, so the look needs few words. `known` says that the
 * pictures of the characters are handed over too, for those who turn round or come closer.
 */
export function clipPrompt(film: Film, scene: Scene, known: boolean): string {
  const { medium } = film;
  const { motion } = wordsFor(medium);
  const { camera, says, cast: seen } = scene.shot!;
  const speakers = [...new Set(says.map((s) => s.who))].filter(
    (who) => who !== NARRATOR && seen.includes(who),
  );
  const names = speakers.map(nameOf);
  return [
    sentences(scene.show, `Camera: ${camera}`),
    ...(known ? introduce({ cast: seenIn(film, scene.shot!).cast }) : []),
    sentences(motion),
    sentences(
      names.length > 0 &&
        `Speaking, with a moving mouth: ${names.join(", then ")}. Everyone else keeps their mouth shut`,
      !names.length && seen.length > 0 && "Nobody speaks, and all mouths stay shut",
    ),
    sentences(
      "One shot without a cut",
      "Everyone keeps their shape, face, colours, and clothes from the first moment to the last, and nobody new appears",
      NO_TEXT,
    ),
  ].join("\n");
}
