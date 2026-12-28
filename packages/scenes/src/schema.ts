import { z } from "zod";

/**
 * A film as data. Nothing in it is ever run: the stage reads it and draws. Lengths are in blocks: a
 * grown person is 3 high. x goes to the right, y up, z towards the viewer. Times are seconds.
 */

export const MAX_SECONDS = 180;
export const MAX_SHOTS = 80;
const MAX_PARTS = 200;

const Name = z.string().regex(/^[a-zA-Z][\w-]{0,30}$/, "use a short name such as ivy or old_lamp");
export const Colour = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a colour such as #e0a100");
const place = z.number().min(-60).max(60);
const Point = z.tuple([place, place, place]);
const Spot = z.tuple([place, place]);
const time = z.number().min(0).max(MAX_SECONDS);
const degrees = z.number().min(-360).max(360);
/** One or more words that are spoken, such as "hat" or "the last hat". It begins on the first of them. */
const On = z.string().min(1).max(80);

export const MATERIALS = [
  ...(["plastic", "wood", "cloth", "metal", "glass", "glow", "snow"] as const),
  ...(["stone", "brick", "grass", "tiles", "plaster"] as const),
] as const;

export const Part = z.strictObject({
  shape: z.enum(["box", "cylinder", "cone", "sphere", "ring"]).default("box"),
  /** Width, height, depth. */
  size: z
    .tuple([z.number(), z.number(), z.number()])
    .refine((s) => s.every((n) => n > 0 && n <= 80), {
      error: "each side must be over 0 and at most 80",
    }),
  /** The middle of it. */
  at: Point,
  turn: z.tuple([degrees, degrees, degrees]).optional(),
  colour: Colour,
  material: z.enum(MATERIALS).default("plastic"),
});
export type Part = z.infer<typeof Part>;

export const HAIR = [
  "none",
  "short",
  "fringe",
  "braids",
  "long",
  "bun",
  "spikes",
  "curls",
  "sides",
  ...(["ponytail", "pigtails", "bob", "wavy", "side-part", "slicked"] as const),
  ...(["bowl", "afro", "dreads", "mohawk", "topknot", "buzz"] as const),
] as const;
export const HATS = [
  "none",
  "beanie",
  "cap",
  "witch",
  "top",
  "crown",
  "straw",
  "hood",
  "helmet",
  "chef",
  "peaked",
  "hard-hat",
  "headband",
] as const;
export const BEARDS = ["none", "full", "long", "moustache", "goatee"] as const;
export const OUTFITS = [
  ...(["coat", "shirt", "dress", "robe", "suit", "apron", "shawl"] as const),
  ...(["hoodie", "baker", "police", "doctor", "teacher", "king"] as const),
  ...(["builder", "postman", "footballer", "grandma", "ninja"] as const),
  /** Nothing but its own fur, feathers, or metal. */
  "fur",
] as const;
export const EXTRAS = [
  ...(["glasses", "blush", "freckles", "scarf", "backpack", "cape", "earrings"] as const),
  ...(["horns", "fangs", "scar", "wings", "pointed-ears"] as const),
] as const;

const figure = {
  /** Shown to people, and used for the colour of what they say. */
  name: z.string().min(1).max(40).optional(),
  /** 1 is a grown person, 0.75 a child. */
  size: z.number().min(0.2).max(4).default(1),
  eyes: Colour.default("#6b3d1c"),
};

/** Whose head somebody has. All but the first have fur, feathers, or metal: `skin` is its colour, `hairColour` that of the belly. */
export const HEADS = [
  ...(["human", "dog", "cat", "wolf", "fox", "bear", "rabbit", "cow", "pig"] as const),
  ...(["horse", "mouse", "bird", "monkey", "dinosaur", "robot"] as const),
] as const;
export const Person = z.strictObject({
  kind: z.literal("person"),
  ...figure,
  /** Their own, or that of an animal or a robot on a body with two legs and two hands. */
  head: z.enum(HEADS).default("human"),
  /** Small heads with drawn faces, or large ones with eyes that stand out. */
  look: z.enum(["classic", "big-head"]).default("classic"),
  // Without a colour or a hat they get what goes with the outfit, and people differ: see `dress.ts`.
  skin: Colour.optional(),
  hair: z.enum(HAIR).optional(),
  hairColour: Colour.optional(),
  beard: z.enum(BEARDS).default("none"),
  hat: z.enum(HATS).optional(),
  hatColour: Colour.optional(),
  outfit: z.enum(OUTFITS).optional(),
  top: Colour.optional(),
  trim: Colour.optional(),
  legs: Colour.optional(),
  shoes: Colour.optional(),
  /** A letter or a number, large on the chest and small on the cap. */
  sign: z.string().min(1).max(2).optional(),
  extras: z.array(z.enum(EXTRAS)).max(6).default([]),
});
export type Person = z.infer<typeof Person>;

export const ANIMALS = [
  "dog",
  "cat",
  "wolf",
  "fox",
  "bear",
  "rabbit",
  "cow",
  "pig",
  "horse",
  "mouse",
  "bird",
  "monkey",
  "dinosaur",
] as const;
export const Animal = z.strictObject({
  kind: z.literal("animal"),
  ...figure,
  animal: z.enum(ANIMALS),
  /** Without them, those of such an animal in a picture book. */
  colour: Colour.optional(),
  belly: Colour.optional(),
  collar: Colour.optional(),
});
export type Animal = z.infer<typeof Animal>;

/** Anything else that acts: a robot, a ghost, a talking pumpkin. It moves as one piece. */
export const Built = z.strictObject({
  kind: z.literal("built"),
  ...figure,
  parts: z.array(Part).min(1).max(MAX_PARTS),
  /** Where its eyes are, each with a size. Without them it has no face. */
  face: z
    .strictObject({
      at: Point,
      eye: z.number().min(0.02).max(3).default(0.22),
      apart: z.number().min(0).max(6).default(0.6),
    })
    .optional(),
});
export type Built = z.infer<typeof Built>;

export const Figure = z.discriminatedUnion("kind", [Person, Animal, Built]);
export type Figure = z.infer<typeof Figure>;

export const MOODS = [
  ...([
    "cosy",
    "scary",
    "moonlight",
    "day",
    "golden",
    "grey",
    "neon",
    "red",
    "underground",
    "evening",
    "warm",
  ] as const),
] as const;
export const GROUNDS = [
  "grass",
  "snow",
  "sand",
  "dirt",
  "road",
  "stone",
  "wood",
  "tiles",
  "water",
  "paving",
  "cobbles",
] as const;
export const WEATHER = ["none", "snow", "rain", "fog", "leaves", "embers", "dust"] as const;

const Look = {
  mood: z.enum(MOODS).optional(),
  /** Changes to the mood. */
  key: Colour.optional(),
  rim: Colour.optional(),
  brightness: z.number().min(0.3).max(2.5).optional(),
  weather: z.enum(WEATHER).optional(),
};

export const Prop = z.strictObject({
  /** A ready one, or "built" with parts. */
  prop: z.string().min(1).max(30),
  /** Needed only when an action or a camera speaks of it. */
  id: Name.optional(),
  /** Where its foot stands. */
  at: Point.default([0, 0, 0]),
  /** Degrees around the upright. 0 looks at the viewer. */
  turn: degrees.default(0),
  size: z.number().min(0.05).max(12).default(1),
  colour: Colour.optional(),
  /** Written on a sign, a book, or a gravestone. */
  text: z.string().max(40).optional(),
  parts: z.array(Part).min(1).max(MAX_PARTS).optional(),
});
export type Prop = z.infer<typeof Prop>;

const Facing = z.union([degrees, z.string().max(31)]);
export const FEELINGS = [
  ...([
    "calm",
    "happy",
    "sad",
    "scared",
    "angry",
    "surprised",
    "suspicious",
    "sleepy",
    "evil",
  ] as const),
  ...(["shocked", "crying", "smug", "dizzy", "grinning"] as const),
] as const;
const Standing = z.strictObject({
  /** x and z. */
  at: Spot.optional(),
  /** How high the floor is under them. */
  up: z.number().min(-5).max(40).optional(),
  /** Degrees, or whom or what they look towards: a name, "camera", or "away". 0 looks at the viewer. */
  facing: Facing.optional(),
  pose: z.enum(["stand", "sit", "crouch", "lie"]).optional(),
  feeling: z.enum(FEELINGS).optional(),
  /** A prop in their right hand. */
  holds: z.string().max(30).optional(),
  /** Eyes that shine in this colour. */
  glow: Colour.optional(),
  hidden: z.boolean().optional(),
  /** How many times as large as in the cast. It stays so, as after a "grow". */
  size: z.number().min(0.1).max(8).optional(),
});
export type Standing = z.infer<typeof Standing>;

export const Place = z.strictObject({
  /** A ready place to start from. Without it, an empty one. */
  from: z.string().max(30).optional(),
  /** Walls and a ceiling, or the open air. */
  inside: z.boolean().optional(),
  ground: z.enum(GROUNDS).optional(),
  groundColour: Colour.optional(),
  /** Of a room: width, height, depth. The back wall is at z = -3. */
  room: z
    .tuple([z.number().min(3).max(40), z.number().min(3).max(20), z.number().min(4).max(60)])
    .optional(),
  wall: z.enum(["wood", "plaster", "brick", "stone", "tiles"]).optional(),
  wallColour: Colour.optional(),
  ...Look,
  props: z.array(Prop).max(80).default([]),
  /** Ids of props of the ready place to leave out. */
  without: z.array(z.string().max(31)).max(40).default([]),
  /** Many of one kind around the middle, such as trees. */
  scatter: z
    .array(
      z.strictObject({
        prop: z.string().max(30),
        count: z.number().int().min(1).max(80),
        nearest: z.number().min(2).max(50).default(6),
        farthest: z.number().min(3).max(60).default(22),
        size: z.number().min(0.1).max(8).default(1),
        colour: Colour.optional(),
      }),
    )
    .max(6)
    .default([]),
  /** Where everybody is, unless a shot says otherwise. */
  people: z.record(Name, Standing).default({}),
  /** How many others are there and do what one does in this place. 0 is an empty place. */
  crowd: z.number().int().min(0).max(24).optional(),
  /** What is written on the signs, boards, and screens of the ready place, by their names. */
  words: z.record(z.string().max(31), z.string().max(40)).optional(),
  /** An endless course, on which everybody runs who is given no way to face: `run/course.ts`. */
  course: z.strictObject({ name: z.string().min(1).max(40), runner: Name }).optional(),
});
export type Place = z.infer<typeof Place>;

export const DEEDS = [
  ...([
    "walk",
    "run",
    "turn",
    "look",
    "point",
    "reach",
    "wave",
    "nod",
    "shake-head",
    "jump",
  ] as const),
  ...([
    "fall",
    "sit",
    "stand",
    "crouch",
    "raise-arms",
    "cover-face",
    "shiver",
    "knock",
    "clap",
  ] as const),
  ...([
    "shrug",
    "laugh",
    "feel",
    "blink",
    "stare",
    "glow",
    "appear",
    "vanish",
    "grow",
    "dance",
  ] as const),
  ...([
    "open",
    "close",
    "shake",
    "move",
    "tip",
    "spin",
    "light",
    "dark",
    "flicker",
    "try-handle",
  ] as const),
  // Those in which a body, a thing, and the place change together: `deeds/table.ts`.
  ...([
    ...(["dig", "bury", "pick-up", "put-down", "give", "take", "throw", "catch"] as const),
    ...(["eat", "drink", "push", "pull", "hit", "kick", "hug", "climb"] as const),
    ...(["pour", "write", "type", "hide", "peek", "trip", "faint", "sneak", "carry"] as const),
  ] as const),
] as const;
export const Deed = z.strictObject({
  /** A figure, or the id of a prop. */
  who: Name,
  do: z.enum(DEEDS),
  /** Seconds from the start of the shot, or from the word. */
  at: time.default(0),
  on: On.optional(),
  for: z.number().min(0.05).max(MAX_SECONDS).optional(),
  /** Where they go or look: a name, "camera", degrees for turn, or a point. */
  to: z.union([Spot, Point, degrees, z.string().max(31)]).optional(),
  /** What they do it with, or to: the id of a prop, or the name of a ready prop. */
  thing: z.string().max(31).optional(),
  feeling: z.enum(FEELINGS).optional(),
  colour: Colour.optional(),
  /** For grow: how many times as large. For open: how far, where 0.15 is a crack and 1 is wide open. */
  times: z.number().min(0.05).max(8).optional(),
});
export type Deed = z.infer<typeof Deed>;

export const SIZES = ["eyes", "close", "medium", "full", "wide", "place"] as const;
export const MOVES = [
  "still",
  "push",
  "pull",
  "left",
  "right",
  "up",
  "down",
  "around",
  "crash",
  "glide",
] as const;
export const Camera = z.strictObject({
  /** One or more names, a prop, or a point. Without it, everybody in the shot. */
  on: z.union([Name, z.array(Name).min(1).max(8), Point]).optional(),
  /** "place" is the usual one: from above the heads, with a wide lens, the place and its people. */
  size: z.enum(SIZES).default("place"),
  /** Degrees around the subject. 0 is in front of the face, 90 their left side, 180 behind. */
  angle: degrees.default(20),
  /** Looks up at them from below, or down from above. A number is degrees upwards. Without it, what suits the size. */
  height: z.union([z.enum(["low", "eye", "high", "top"]), z.number().min(-60).max(89)]).optional(),
  move: z.enum(MOVES).default("still"),
  /** 1 is usual, 2 twice as far. */
  much: z.number().min(0).max(4).default(1),
  /** In millimetres: 24 bends and shows more, 85 is flat and close. Without it, what suits the size. */
  lens: z.number().min(14).max(135).optional(),
  /** The world leans, for unease. */
  lean: z.number().min(-45).max(45).default(0),
  /** A hand that holds the camera. 0 is a stand. */
  shake: z.number().min(0).max(3).default(0.3),
  /** Blurs what is far behind the subject. */
  blur: z.number().min(0).max(3).optional(),
  /** To place it by hand instead: where it stands, first and last, and where it looks. */
  from: Point.optional(),
  to: Point.optional(),
  look: Point.optional(),
  lookTo: Point.optional(),
  /** Whose shoulder stands at the edge of the picture. */
  over: Name.optional(),
  /** A fast cut to a thing or a face, and back. */
  glimpse: z
    .strictObject({
      on: z.union([Name, Point]),
      at: time,
      for: z.number().min(0.2).max(3).default(0.6),
      size: z.enum(SIZES).default("close"),
    })
    .optional(),
});
export type Camera = z.infer<typeof Camera>;

export const Line = z.strictObject({
  /** A figure, or "narrator". Their mouth moves when they are in the picture. */
  who: Name,
  text: z.string().min(1).max(300),
  at: time.default(0),
  /** The sound file with these words. Without it, the length is guessed from the words. */
  voice: z.string().max(80).optional(),
  /** Heard from another place, so no mouth moves. */
  unseen: z.boolean().default(false),
});
export type Line = z.infer<typeof Line>;

/**
 * What is told over the whole film, in whole sentences. Its parts follow each other, one for each
 * change of speaker, and shots hang on its words, so nobody has to speak in pieces.
 */
export const Told = z.strictObject({
  /** "narrator", or one of the cast. */
  who: Name.default("narrator"),
  /** *This* is a stressed word. It stands out in the captions. */
  text: z.string().min(1).max(1500),
  /** Silence before it, in seconds. */
  pause: z.number().min(0).max(10).default(0.1),
  voice: z.string().max(80).optional(),
  unseen: z.boolean().default(false),
});
export type Told = z.infer<typeof Told>;

export const Noise = z.strictObject({
  /** The name of a sound that is ready, or a file. */
  sound: z.string().min(1).max(80),
  at: time.default(0),
  on: On.optional(),
  /** Large letters on the picture, such as CRASH. */
  word: z.string().max(14).optional(),
  /** The whole picture trembles with it. */
  hit: z.boolean().default(false),
  quieter: z.number().min(0).max(40).default(0),
});

/** Drawn in the picture. What is not a word belongs to a deed: earth to digging, a splash to a fall. */
export const EFFECTS = [
  ...(["word", "sign", "earth", "splash", "smoke", "sparks", "tears", "sweat"] as const),
  ...(["speed-lines", "zzz", "bulb"] as const),
] as const;
export const Effect = z.strictObject({
  show: z.enum(EFFECTS),
  /** Whom or what it belongs to: a name, or a point. */
  to: z.union([Name, Point]).optional(),
  /** Seconds from the start of the shot, or from the word. */
  at: time.default(0),
  /** A word that is spoken in the shot. It begins with it. */
  on: z.string().min(1).max(80).optional(),
  for: z.number().min(0.1).max(20).optional(),
  /** Of a word, such as +1, and of a sign, such as 1 HOUR LATER or DAY: 12. */
  text: z.string().min(1).max(30).optional(),
  colour: Colour.optional(),
});
export type Effect = z.infer<typeof Effect>;

/** What is drawn on the board between two who explain something: `two/board.ts`. */
export const Board = z.strictObject({
  title: z.string().max(40).optional(),
  /** The one number or word that counts, and a line under it. */
  big: z.string().max(14).optional(),
  small: z.string().max(48).optional(),
  bars: z
    .array(z.strictObject({ label: z.string().min(1).max(14), value: z.number().min(0) }))
    .min(2)
    .max(5)
    .optional(),
  /** What is written on a bar, around its number, such as "₹" before it. */
  unit: z.string().max(6).optional(),
  list: z.array(z.string().min(1).max(28)).min(1).max(4).optional(),
  /** It is new in this shot, and is drawn while they speak. */
  isNew: z.boolean().default(true),
});
export type Board = z.infer<typeof Board>;

export const Shot = z.strictObject({
  id: Name,
  place: Name,
  /** The words of the narration that it begins with. It lasts until the next shot that has some. */
  on: On.optional(),
  /** Without it, as long as what is said. */
  seconds: z.number().min(0.3).max(30).optional(),
  camera: Camera.prefault({}),
  people: z.record(Name, Standing).default({}),
  /** Only these people are there. Without it, all of the place and of this shot. */
  only: z.array(Name).max(12).optional(),
  does: z.array(Deed).max(40).default([]),
  says: z.array(Line).max(6).default([]),
  sounds: z.array(Noise).max(8).default([]),
  ...Look,
  effects: z.array(Effect).max(6).default([]),
  board: Board.optional(),
});
export type Shot = z.infer<typeof Shot>;

export const INSTRUMENTS = [
  "box",
  "piano",
  "marimba",
  "pluck",
  "bass",
  "strings",
  "heart",
] as const;
export const Score = z.strictObject({
  /** Beats a minute. */
  tempo: z.number().min(50).max(190).default(96),
  parts: z
    .array(
      z.strictObject({
        /** It begins with this shot, and goes on until the next part. */
        shot: Name,
        /** One for each bar, again and again, such as "Dm Bb Gm A". "-" is a silent bar. */
        chords: z.string().max(200).default(""),
        /** Two notes for each beat, again and again, such as "D5 A5 F5 -". */
        tune: z.string().max(600).default(""),
        play: z.array(z.enum(INSTRUMENTS)).max(5).default(["box", "pluck"]),
        loud: z.number().min(0).max(2).default(1),
        /** Grows until the next part, and breaks off there. */
        rise: z.boolean().default(false),
      }),
    )
    .min(1)
    .max(24),
});
export type Score = z.infer<typeof Score>;

/** Ways to tell a story. `ways` says what each of them is. */
export const WAY_NAMES = ["town", "quiet", "run", "two"] as const;

export const Film = z.strictObject({
  title: z.string().min(1).max(80),
  way: z.enum(WAY_NAMES).optional(),
  /** Small at the top of the picture, such as PART 1. */
  label: z.string().max(40).optional(),
  shape: z.enum(["9:16", "16:9", "1:1", "4:5"]).default("9:16"),
  narration: z.array(Told).max(24).optional(),
  /** Words a minute of the narration. A voice that is slower is played faster, up to a quarter. */
  pace: z.number().min(80).max(260).optional(),
  /** Music that our code plays. */
  score: Score.optional(),
  /** A file with music instead. */
  music: z.string().max(80).optional(),
  /** A post with the first words, which opens a story told over a run. */
  card: z
    .strictObject({ name: z.string().min(1).max(26), text: z.string().min(1).max(200) })
    .optional(),
  cast: z.record(Name, Figure).refine((c) => Object.keys(c).length <= 16, "at most 16 figures"),
  places: z.record(Name, Place).refine((p) => Object.keys(p).length <= 12, "at most 12 places"),
  shots: z.array(Shot).min(1).max(MAX_SHOTS),
});
export type Film = z.infer<typeof Film>;
export type FilmInput = z.input<typeof Film>;
