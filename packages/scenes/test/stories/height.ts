import { act, see, tell } from "./tell.ts";

const nilo = { kind: "person", size: 1.3, hair: "short", hairColour: "#3a2416" } as const;
const pia = {
  ...({ kind: "person", hair: "braids", hairColour: "#b5482a", outfit: "dress" } as const),
  ...{ top: "#d8344a", trim: "#fff0d0", skin: "#f3c09a" },
};
const price = { prop: "gift", size: 0.9 };

/** The town where people pay with height. The presents that one friend gives are the turn. */
export const height = tell(
  "Make a funny story about a town where you pay with your height",
  {
    title: "The town that pays in inches",
    cast: {
      nilo: { ...nilo, outfit: "shirt", top: "#f2b51d", legs: "#2f4a8a", skin: "#c98a5c" },
      pia: { ...pia, size: 0.95 },
      "pia-small": { ...pia, size: 0.55 },
      "pia-tiny": { ...pia, size: 0.32 },
      baker: {
        kind: "person",
        size: 0.8,
        outfit: "apron",
        hat: "top",
        hatColour: "#ffffff",
        beard: "moustache",
        top: "#4d8f6a",
      },
      mayor: {
        kind: "person",
        size: 0.3,
        outfit: "suit",
        hat: "top",
        hatColour: "#20242c",
        beard: "full",
        hairColour: "#d9d4c8",
        top: "#5a2f7a",
      },
      gran: {
        kind: "person",
        size: 0.6,
        outfit: "shawl",
        hair: "bun",
        hairColour: "#d9d4c8",
        top: "#7a4f9a",
        extras: ["glasses"],
      },
      mouse: { kind: "animal", animal: "mouse", size: 0.7, colour: "#8d8578" },
    },
    places: {
      shop: {
        ...{ from: "shop", mood: "day" },
        props: [{ prop: "lantern", id: "lantern", at: [0.4, 3.5, 1.4] }],
        people: {
          nilo: { at: [0.4, 1.4], facing: 0 },
          pia: { at: [-1.7, 1.4], facing: 20 },
          baker: { at: [2.4, 1.2], facing: -15, feeling: "happy" },
          gran: { at: [-3.2, 1.6], facing: 25 },
        },
      },
      square: {
        ...{ from: "village", mood: "day" },
        props: [
          { prop: "car", id: "car", at: [-0.4, 0, -2.8] },
          { prop: "cup", id: "cup", at: [1.5, 0, 1.2], size: 3.4 },
          { prop: "tower", id: "castle", at: [6, 0, -12], colour: "#b9b0a0", size: 0.7 },
        ],
        people: {
          nilo: { at: [-1, 1], facing: 15 },
          pia: { at: [1.2, 1], facing: -20 },
          "pia-small": { at: [1, 1], facing: 0 },
          "pia-tiny": { at: [0.6, 1.6], facing: 0 },
          mayor: { at: [0.2, 2], facing: 10, feeling: "happy" },
          gran: { at: [-0.2, -1], facing: 0, feeling: "happy" },
          mouse: { at: [-0.7, 1.7], facing: 60 },
          baker: { at: [-3, 0.6], facing: 30 },
        },
      },
      room: {
        ...{ from: "bedroom", mood: "cosy" },
        props: [
          { ...price, id: "one", at: [0.4, 0, -0.6], colour: "#3f8fd0" },
          { ...price, id: "two", at: [1.4, 0, -0.7], colour: "#e0a100" },
          { ...price, id: "three", at: [0.9, 0.85, -0.65], colour: "#d8344a" },
        ],
        people: {
          nilo: { at: [-0.9, 1.2], facing: 20 },
          pia: { at: [1.6, 1.2], facing: -20 },
          "pia-tiny": { at: [1.2, 1.5], facing: -10 },
        },
      },
    },
    score: {
      tempo: 132,
      parts: [
        {
          shot: "s1a",
          play: ["marimba", "pluck", "bass"],
          chords: "C F G C",
          tune: "E5 G5 - C5 F5 A5 - G5",
        },
        { shot: "s13a" },
        {
          shot: "s15a",
          play: ["marimba", "pluck", "bass"],
          chords: "C G Am F",
          tune: "G5 E5 C5 E5 A5 - G5 -",
        },
      ],
    },
  },
  [
    [
      "narrator",
      "In Little Wick, | you pay with height.",
      [
        see("shop", "baker", "medium", { move: "push", angle: 0, does: [act("baker", "wave")] }),
        see("shop", "baker nilo", "full", {
          angle: 0,
          does: [act("baker", "reach", { to: "nilo" })],
        }),
      ],
    ],
    [
      "narrator",
      "One soup | costs one inch.",
      [
        see("shop", "gran", "medium", {
          angle: 10,
          people: { gran: { holds: "bowl", feeling: "happy" } },
        }),
        see("shop", "gran", "full", {
          angle: -10,
          word: "-1",
          does: [act("gran", "grow", { times: 0.8 })],
        }),
      ],
    ],
    [
      "narrator",
      "The mayor | bought a castle. | Now he sleeps | in a teacup.",
      [
        see("square", "mayor", "close", {
          height: "low",
          angle: 0,
          does: [act("mayor", "raise-arms")],
        }),
        see("square", "mayor baker gran", "wide", {
          on: "mayor",
          height: "low",
          angle: 0,
          does: [act("mayor", "point", { to: "castle" })],
        }),
        see("square", "mayor nilo", "full", {
          angle: -10,
          height: "high",
          does: [act("nilo", "look", { to: "mayor" })],
        }),
        see("square", "mayor", "full", {
          angle: 20,
          word: "zzz",
          people: { mayor: { feeling: "sleepy" } },
          does: [act("cup", "shake")],
        }),
      ],
    ],
    [
      "narrator",
      "Me? | I never buy anything.",
      [
        see("shop", "nilo", "medium", {
          height: "low",
          angle: 0,
          does: [act("nilo", "point", { to: "nilo" })],
        }),
        see("shop", "nilo baker", "full", {
          angle: -15,
          does: [act("nilo", "shake-head"), act("baker", "feel", { feeling: "sad" })],
        }),
      ],
    ],
    [
      "nilo",
      "Bonk.",
      [
        see("shop", "nilo", "close", {
          angle: 10,
          word: "BONK",
          sound: "tap",
          hit: true,
          does: [act("lantern", "shake"), act("nilo", "feel", { feeling: "surprised" })],
        }),
      ],
    ],
    [
      "narrator",
      "But Pia, my best friend, | pays for everyone.",
      [
        see("shop", "pia", "medium", {
          angle: -10,
          does: [act("pia", "wave")],
          people: { pia: { feeling: "happy" } },
        }),
        see("shop", "pia gran baker", "full", {
          angle: 0,
          does: [act("pia", "reach", { to: "gran" })],
        }),
      ],
    ],
    [
      "narrator",
      "Every birthday | she brings me a present, | and every birthday | I bend down further.",
      [
        see("room", "nilo pia", "full", {
          angle: 5,
          people: { nilo: { feeling: "happy" } },
          does: [act("pia", "wave")],
        }),
        see("room", "pia", "medium", {
          angle: 15,
          people: { pia: { holds: "gift", feeling: "happy" } },
          word: "for you!",
        }),
        see("square", "pia-small", "full", {
          angle: 0,
          people: { "pia-small": { holds: "gift", feeling: "happy" } },
          does: [act("pia-small", "nod")],
        }),
        see("square", "nilo", "medium", {
          angle: 25,
          height: "low",
          does: [act("nilo", "crouch"), act("nilo", "feel", { feeling: "surprised" })],
        }),
      ],
    ],
    [
      "narrator",
      "On Friday | a mouse told her | to move.",
      [
        see("square", "pia-tiny", "close", {
          angle: -20,
          height: "low",
          people: { "pia-tiny": { feeling: "surprised" } },
        }),
        see("square", "mouse pia-tiny", "full", {
          angle: 0,
          on: "pia-tiny",
          height: "eye",
          does: [act("mouse", "jump")],
        }),
        see("square", "mouse", "close", { angle: 25, word: "MOVE", does: [act("mouse", "nod")] }),
      ],
    ],
    [
      "narrator",
      "I pulled her arms. | Nothing.",
      [
        see("square", "nilo pia-tiny", "full", {
          angle: 10,
          does: [act("nilo", "crouch"), act("nilo", "reach", { to: "pia-tiny" })],
        }),
        see("square", "pia-tiny", "close", {
          angle: -15,
          word: "0",
          does: [act("pia-tiny", "shake-head")],
        }),
      ],
    ],
    [
      "narrator",
      "I put her in the sun | like a tomato. | Nothing.",
      [
        see("square", "pia-tiny baker gran nilo", "wide", {
          on: "pia-tiny",
          angle: 0,
          height: "high",
          mood: "golden",
        }),
        see("square", "nilo pia-tiny", "full", {
          angle: 20,
          mood: "golden",
          does: [act("nilo", "look", { to: "pia-tiny" }), act("nilo", "shrug")],
        }),
        see("square", "pia-tiny baker gran nilo", "close", {
          on: "pia-tiny",
          angle: 15,
          mood: "golden",
          word: "0",
          people: { "pia-tiny": { feeling: "angry" } },
          does: [act("pia-tiny", "shake-head")],
        }),
      ],
    ],
    [
      "narrator",
      "I fed her ten soups. | They cost her | ten inches.",
      [
        see("shop", "nilo", "medium", {
          angle: -10,
          people: { nilo: { holds: "bowl", feeling: "happy" } },
          does: [act("nilo", "nod")],
        }),
        see("room", "pia", "full", {
          angle: 0,
          word: "-10",
          sound: "thud-soft",
          does: [act("pia", "grow", { times: 0.4 })],
        }),
        see("room", "pia-tiny", "wide", {
          angle: 10,
          height: "high",
          does: [act("pia-tiny", "cover-face")],
        }),
      ],
    ],
    [
      "nilo",
      "Bonk.",
      [
        see("shop", "nilo", "medium", {
          angle: -20,
          word: "BONK",
          sound: "tap",
          hit: true,
          does: [act("lantern", "shake")],
          people: { nilo: { feeling: "sad" } },
        }),
      ],
    ],
    [
      "narrator",
      "Then I looked | at my presents.",
      [
        see("room", "nilo", "close", {
          angle: 10,
          move: "push",
          people: { nilo: { feeling: "sad" } },
          does: [act("nilo", "look", { to: "camera" })],
        }),
        see("room", "nilo", "wide", {
          brightness: 1.8,
          angle: -20,
          height: "high",
          does: [act("nilo", "walk", { to: [-0.5, 1.8] })],
        }),
      ],
      0.5,
    ],
    [
      "narrator",
      "Every price tag | said the same word. | Pia.",
      [
        see("room", "", "close", {
          on: "three",
          angle: 0,
          move: "push",
          does: [act("three", "shake")],
        }),
        see("room", "nilo", "close", {
          angle: -10,
          does: [act("nilo", "feel", { feeling: "surprised" })],
        }),
        see("room", "pia-tiny", "medium", {
          angle: 0,
          word: "PIA",
          people: { "pia-tiny": { feeling: "happy" } },
          does: [act("pia-tiny", "wave")],
        }),
      ],
    ],
    [
      "narrator",
      "So I took them all back.",
      [
        see("shop", "nilo baker", "full", {
          angle: 10,
          people: { nilo: { holds: "gift", feeling: "angry" } },
          does: [act("nilo", "reach", { to: "baker" })],
        }),
      ],
    ],
    [
      "narrator",
      "And Pia grew, | and grew, | until something went...",
      [
        see("square", "pia-tiny", "wide", {
          angle: 0,
          word: "+3",
          does: [act("pia-tiny", "grow", { times: 1.7 })],
        }),
        see("square", "pia-small", "wide", {
          angle: -20,
          height: "low",
          word: "+9",
          does: [act("pia-small", "grow", { times: 1.6 })],
        }),
        see("shop", "pia nilo", "medium", {
          angle: 0,
          on: "nilo",
          does: [act("nilo", "look", { to: "pia" })],
        }),
      ],
    ],
    [
      "pia",
      "Bonk.",
      [
        see("shop", "pia", "close", {
          angle: 0,
          word: "BONK",
          sound: "tap",
          hit: true,
          people: { pia: { at: [0.4, 1.4], facing: 0, feeling: "happy" } },
          does: [act("lantern", "shake")],
        }),
      ],
    ],
    [
      "narrator",
      "What present of yours | would you give back?",
      [
        see("room", "nilo pia", "full", {
          angle: 0,
          people: { nilo: { feeling: "happy" }, pia: { feeling: "happy" } },
          does: [act("pia", "laugh")],
        }),
        see("room", "nilo", "close", {
          angle: 0,
          people: { nilo: { facing: "camera", holds: "gift" } },
          does: [act("nilo", "look", { to: "camera" })],
        }),
      ],
      0.7,
    ],
  ],
);
