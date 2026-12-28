import { act, see, tell } from "./tell.ts";

const night = { mood: "moonlight" } as const;
const slot = "#f2c14e";

/** The bay where the sun takes coins. A coin with tooth marks is the turn. */
export const coins = tell(
  "make me a short story reel about a place where the sun costs money",
  {
    title: "The sun that takes coins",
    cast: {
      tilda: {
        kind: "person",
        size: 0.85,
        hair: "bun",
        hairColour: "#2a1d18",
        outfit: "coat",
        top: "#ef6c2f",
        trim: "#fff0d0",
        skin: "#a86b45",
      },
      oz: {
        kind: "person",
        size: 0.9,
        hair: "short",
        hat: "cap",
        hatColour: "#2f8fb8",
        outfit: "shirt",
        top: "#f6e6bd",
        skin: "#f0b48a",
        extras: ["freckles"],
      },
      mayor: {
        kind: "person",
        size: 1.05,
        hair: "long",
        hairColour: "#c9a24a",
        outfit: "suit",
        top: "#b03a5a",
        extras: ["earrings"],
      },
      gus: {
        kind: "person",
        size: 1,
        hair: "sides",
        hairColour: "#e6e6e0",
        beard: "long",
        outfit: "robe",
        top: "#4a5f8f",
      },
      bea: { kind: "person", size: 0.8, hair: "braids", outfit: "dress", top: "#5aa0d8" },
      tom: {
        kind: "person",
        size: 0.95,
        hair: "curls",
        outfit: "shirt",
        top: "#4fae6a",
        skin: "#8d5a3b",
      },
      dog: { kind: "animal", animal: "dog", size: 0.9, collar: "#d8344a" },
    },
    places: {
      bay: {
        from: "beach",
        props: [
          {
            ...{ prop: "built", id: "machine", at: [-0.2, 0, -1.6] },
            parts: [
              { shape: "box", size: [2.2, 3, 1], at: [0, 1.5, 0], colour: "#c94f3a" },
              { shape: "box", size: [2.4, 0.3, 1.2], at: [0, 3.1, 0], colour: "#f6e6bd" },
              {
                shape: "sphere",
                size: [1.3, 1.3, 0.5],
                at: [0, 2.2, 0.45],
                colour: slot,
                material: "glow",
              },
              { shape: "box", size: [0.7, 0.12, 0.1], at: [0, 1.1, 0.52], colour: "#20242c" },
              {
                shape: "box",
                size: [1, 0.5, 0.2],
                at: [0, 1.1, 0.5],
                colour: slot,
                material: "metal",
              },
              {
                shape: "cylinder",
                size: [0.3, 1, 0.3],
                at: [1.25, 1.6, 0],
                colour: "#3d4f7a",
                material: "metal",
              },
            ],
          },
          { prop: "table", id: "stand", at: [3, 0, 0.2] },
          { prop: "cup", id: "cup", at: [2.7, 1.1, 0.4] },
        ],
        people: {
          tilda: { at: [0, 1.6], facing: 0 },
          oz: { at: [1.8, 1.4], facing: -15 },
          mayor: { at: [-1.9, 1.2], facing: 15 },
          dog: { at: [-3.4, 1.4], facing: 30 },
          bea: { at: [-1.7, -0.4], facing: 15 },
          tom: { at: [1.9, -0.6], facing: -15 },
        },
      },
      behind: {
        ...{ from: "dungeon", mood: "cosy", wallColour: "#7a5a4a" },
        without: ["bars", "pillar"],
        props: [
          { prop: "lamp", id: "sun", at: [-1.6, 0, -1.4], size: 1.4 },
          { prop: "door", id: "door", at: [1.4, 0, -2.8], colour: "#c94f3a" },
          { prop: "chest", id: "chest", at: [0.4, 0, -1], colour: "#8a5733" },
        ],
        people: {
          gus: { at: [-1.4, 1.2], facing: 20 },
          tilda: { at: [1.1, 1.5], facing: -20 },
        },
      },
    },
    score: {
      tempo: 116,
      parts: [
        {
          shot: "s1a",
          play: ["pluck", "bass", "marimba"],
          chords: "D G A D",
          tune: "F#5 A5 D5 - G5 F#5 E5 -",
        },
        { shot: "s8a", play: ["bass"], chords: "Bm" },
        { shot: "s12a", play: ["box"], tune: "D5 - F#5 - A5 - F#5 -" },
        {
          shot: "s16a",
          play: ["marimba", "pluck", "strings", "bass"],
          chords: "D G A D",
          tune: "A5 F#5 D5 F#5 G5 B5 A5 -",
        },
      ],
    },
  },
  [
    [
      "narrator",
      "In Penny Bay, | the sun takes coins.",
      [
        see("bay", "mayor bea", "medium", {
          on: "mayor",
          angle: 0,
          does: [act("mayor", "reach", { to: "machine" })],
        }),
        see("bay", "mayor oz", "full", {
          angle: 0,
          sound: "chime",
          word: "CLINK",
          people: { mayor: { feeling: "happy" } },
          does: [act("mayor", "raise-arms"), act("machine", "jump")],
        }),
      ],
    ],
    [
      "narrator",
      "One coin | is one hour of light.",
      [
        see("bay", "oz", "close", {
          ...night,
          angle: 0,
          does: [act("oz", "look", { to: "machine" })],
        }),
        see("bay", "oz", "full", {
          angle: 15,
          word: "+1 hour",
          does: [act("oz", "raise-arms")],
          people: { oz: { feeling: "happy" } },
        }),
      ],
    ],
    [
      "narrator",
      "The mayor paid | for nine days of noon. | Nobody slept, | not even the dog.",
      [
        see("bay", "mayor", "medium", {
          angle: 10,
          height: "low",
          people: { mayor: { feeling: "evil" } },
          does: [act("mayor", "clap")],
        }),
        see("bay", "mayor", "wide", {
          angle: 0,
          word: "9 DAYS",
          does: [act("machine", "shake"), act("mayor", "raise-arms")],
        }),
        see("bay", "oz", "close", {
          angle: -10,
          people: { oz: { feeling: "sleepy" } },
          does: [act("oz", "shiver")],
        }),
        see("bay", "dog", "close", {
          angle: 0,
          people: { dog: { feeling: "sleepy" } },
          does: [act("dog", "stare"), act("dog", "shiver")],
        }),
      ],
    ],
    [
      "narrator",
      "I never had a coin. | I had a flashlight.",
      [
        see("bay", "tilda", "medium", { angle: 0, does: [act("tilda", "shrug")] }),
        see("bay", "tilda", "close", {
          ...night,
          angle: -20,
          people: { tilda: { holds: "flashlight" } },
          does: [act("tilda", "nod")],
        }),
      ],
    ],
    [
      "tilda",
      "Click.",
      [
        see("bay", "tilda bea", "full", {
          on: "tilda",
          ...night,
          angle: 10,
          height: "low",
          sound: "click",
          word: "CLICK",
          people: { tilda: { holds: "flashlight", feeling: "happy" } },
          does: [act("tilda", "feel", { feeling: "happy" })],
        }),
      ],
    ],
    [
      "narrator",
      "My friend Oz sold lemonade, | and he bit every coin | to see if it was real.",
      [
        see("bay", "oz tilda", "full", {
          angle: 0,
          people: { oz: { holds: "cup", feeling: "happy" } },
          does: [act("oz", "wave")],
        }),
        see("bay", "oz", "close", {
          angle: 10,
          word: "CRUNCH",
          sound: "tap",
          does: [act("oz", "cover-face"), act("oz", "nod")],
        }),
        see("bay", "tilda oz", "medium", {
          angle: 5,
          does: [act("oz", "point", { to: "machine" }), act("tilda", "laugh")],
        }),
      ],
    ],
    [
      "narrator",
      "One evening | the last coin went in, | and the sun went out.",
      [
        see("bay", "mayor oz tilda", "full", {
          angle: 0,
          mood: "golden",
          does: [act("oz", "look", { to: "machine" }), act("mayor", "point", { to: "machine" })],
        }),
        see("bay", "oz", "medium", {
          angle: -15,
          mood: "golden",
          people: { oz: { feeling: "sad" } },
          does: [act("oz", "reach", { to: "machine" })],
        }),
        see("bay", "mayor oz", "full", {
          ...night,
          angle: 0,
          sound: "thud-soft",
          people: { mayor: { feeling: "scared" }, oz: { feeling: "scared" } },
          does: [act("mayor", "shiver"), act("oz", "crouch")],
        }),
      ],
    ],
    [
      "narrator",
      "We gave it a button. | Dark.",
      [
        see("bay", "oz", "full", {
          ...night,
          angle: 10,
          does: [act("oz", "reach", { to: "machine" })],
        }),
        see("bay", "oz", "close", {
          ...night,
          angle: -10,
          word: "nope",
          does: [act("oz", "shake-head")],
        }),
      ],
    ],
    [
      "narrator",
      "We gave it soup. | Dark.",
      [
        see("bay", "tilda", "medium", {
          ...night,
          angle: 0,
          people: { tilda: { holds: "bowl" } },
          does: [act("tilda", "nod")],
        }),
        see("bay", "dog tilda", "full", {
          ...night,
          angle: 0,
          on: "dog",
          word: "nope",
          does: [act("dog", "shiver")],
        }),
      ],
    ],
    [
      "narrator",
      "The mayor gave it a speech. | Darker.",
      [
        see("bay", "mayor", "medium", {
          ...night,
          angle: 0,
          height: "low",
          people: { mayor: { feeling: "angry" } },
          does: [act("mayor", "raise-arms")],
        }),
        see("bay", "mayor", "close", {
          mood: "scary",
          angle: 15,
          word: "nope",
          people: { mayor: { feeling: "surprised" } },
          does: [act("mayor", "blink")],
        }),
      ],
    ],
    [
      "tilda",
      "Click.",
      [
        see("bay", "tilda", "medium", {
          ...night,
          angle: -10,
          height: "low",
          sound: "click",
          word: "CLICK",
          people: { tilda: { holds: "flashlight" } },
          does: [act("tilda", "feel", { feeling: "suspicious" })],
        }),
      ],
    ],
    [
      "narrator",
      "I walked behind the sun, | and there was a door.",
      [
        see("bay", "tilda", "full", {
          ...night,
          angle: 0,
          people: { tilda: { at: [-1.8, 0.2], facing: 30, holds: "flashlight" } },
          does: [act("tilda", "walk", { to: [-0.6, 1] })],
        }),
        see("behind", "tilda", "medium", {
          angle: 0,
          mood: "scary",
          people: {
            tilda: { at: [1.4, 0.4], facing: 0, holds: "flashlight", feeling: "surprised" },
          },
          does: [act("door", "open", { colour: "#05060a" }), act("tilda", "look", { to: "door" })],
        }),
      ],
      0.6,
    ],
    [
      "narrator",
      "Inside sat an old man | with one very large lamp.",
      [
        see("behind", "gus", "medium", {
          angle: 0,
          mood: "underground",
          people: { gus: { feeling: "sad" } },
          does: [act("gus", "look", { to: "camera" })],
        }),
        see("behind", "gus", "wide", {
          angle: 10,
          does: [act("sun", "flicker"), act("gus", "wave")],
        }),
      ],
    ],
    [
      "narrator",
      "And every coin we ever paid. | The top one | had tooth marks.",
      [
        see("behind", "", "medium", {
          on: "chest",
          angle: 10,
          height: "high",
          does: [act("chest", "open")],
        }),
        see("behind", "tilda", "close", {
          angle: 10,
          does: [act("tilda", "crouch"), act("tilda", "look", { to: "chest" })],
        }),
        see("behind", "tilda gus", "full", {
          angle: 0,
          word: "CRUNCH",
          sound: "tap",
          people: { tilda: { feeling: "surprised" } },
          does: [act("tilda", "point", { to: "chest" })],
        }),
      ],
    ],
    [
      "gus",
      "I never wanted coins. | I wanted somebody to knock.",
      [
        see("behind", "gus", "close", {
          angle: 5,
          people: { gus: { feeling: "sad" } },
          does: [act("gus", "shake-head")],
        }),
        see("behind", "gus tilda", "medium", {
          angle: 0,
          on: "gus",
          does: [act("gus", "feel", { feeling: "happy", at: 0.5 })],
        }),
      ],
    ],
    [
      "narrator",
      "So now we take turns.",
      [
        see("bay", "tilda oz", "full", {
          angle: 0,
          mood: "golden",
          people: { tilda: { feeling: "happy" }, oz: { feeling: "happy" } },
          does: [act("tilda", "wave"), act("oz", "raise-arms")],
        }),
      ],
    ],
    [
      "gus",
      "Click.",
      [
        see("behind", "gus", "medium", {
          angle: -10,
          height: "low",
          sound: "click",
          word: "CLICK",
          people: { gus: { feeling: "happy", holds: "flashlight" } },
          does: [act("sun", "light")],
        }),
      ],
    ],
    [
      "narrator",
      "What would you do | with one more hour | of sun?",
      [
        see("bay", "oz dog", "full", {
          angle: 0,
          on: "oz",
          people: { oz: { feeling: "happy" }, dog: { at: [3.4, 1.6] } },
          does: [act("oz", "dance")],
        }),
        see("bay", "tilda mayor", "full", {
          angle: 0,
          word: "+1 hour",
          does: [act("mayor", "clap"), act("tilda", "raise-arms")],
        }),
        see("bay", "tilda", "close", {
          angle: 0,
          people: { tilda: { facing: "camera", feeling: "happy" } },
          does: [act("tilda", "point", { to: "camera" })],
        }),
      ],
      0.7,
    ],
  ],
);
