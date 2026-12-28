import { act, see, show, tell } from "./tell.ts";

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
        size: 1,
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
        props: [{ prop: "lantern", id: "lantern", at: [0.4, 4, 1.4] }],
        people: {
          nilo: { at: [0.4, 1.4], facing: 0 },
          pia: { at: [-1.7, 1.4], facing: 20 },
          baker: { at: [2.4, 1.2], facing: -15, feeling: "happy" },
          gran: { at: [-3.2, 1.6], facing: 25 },
        },
      },
      square: {
        ...{ from: "square", mood: "day" },
        props: [
          { prop: "cup", id: "cup", at: [-3.2, 0, 1.4], size: 3.4 },
          { prop: "apple", id: "tomato", at: [3.6, 0, 1.2], size: 2.4 },
          { prop: "tower", id: "castle", at: [2.9, 0, -2.4], colour: "#b9b0a0", size: 0.42 },
        ],
        people: {
          nilo: { at: [-1, 1], facing: 15 },
          pia: { at: [1.2, 1], facing: -20 },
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
        see("shop", "baker gran", "medium", {
          angle: 0,
          people: {
            baker: { at: [1, 1.4], facing: "gran", holds: "bowl" },
            gran: { at: [-0.6, 1.4], facing: 25, feeling: "surprised" },
          },
          does: [act("gran", "grow", { times: 0.6, at: 0 }), act("baker", "reach", { to: "gran" })],
          effects: [show("word", "gran", { text: "-40", at: 0.2 })],
        }),
        see("shop", "baker gran", "full", {
          angle: 30,
          people: {
            baker: { at: [1, 1.4], facing: "gran", holds: "bowl" },
            gran: { at: [-0.6, 1.4], facing: "baker" },
          },
          does: [act("baker", "give", { to: "gran", for: 1 })],
        }),
      ],
    ],
    [
      "narrator",
      "One soup | costs one inch.",
      [
        see("shop", "gran baker", "medium", {
          ...{ on: "gran", angle: 10 },
          people: { gran: { holds: "bowl", feeling: "happy" } },
          does: [act("gran", "drink", { thing: "bowl", for: 0.9 })],
        }),
        see("shop", "gran baker", "full", {
          ...{ on: "gran", angle: -10 },
          does: [act("gran", "grow", { times: 0.8 })],
          effects: [show("word", "gran", { text: "-1" })],
        }),
      ],
    ],
    [
      "narrator",
      "The mayor | bought a castle. | Now he sleeps | in a teacup.",
      [
        see("square", "mayor", "close", {
          ...{ height: "low", angle: 0 },
          does: [act("mayor", "feel", { feeling: "grinning" })],
        }),
        see("square", "mayor", "wide", {
          ...{ on: "mayor", height: "low", angle: 0 },
          people: { mayor: { at: [1.2, 0.6], facing: 10, feeling: "happy" } },
          does: [act("mayor", "point", { to: "castle" })],
          effects: [show("word", "castle", { text: "-60" })],
        }),
        see("square", "mayor nilo", "full", {
          ...{ on: "mayor", angle: 100, height: 16 },
          people: { mayor: { at: [-2, 2.2], facing: "cup", feeling: "sleepy" } },
          does: [
            act("mayor", "climb", { to: "cup", for: 1 }),
            act("nilo", "look", { to: "mayor" }),
          ],
        }),
        see("square", "mayor", "full", {
          ...{ on: "cup", angle: 0, height: "high" },
          people: { mayor: { at: [-3.2, 1.4], up: 0.72, facing: 0, feeling: "sleepy" } },
          does: [act("cup", "shake")],
          effects: [show("zzz", "mayor")],
        }),
      ],
    ],
    [
      "narrator",
      "Me? | I never buy anything.",
      [
        see("shop", "nilo gran", "medium", {
          ...{ on: "nilo", height: "low", angle: 0 },
          does: [act("nilo", "shrug")],
        }),
        see("shop", "nilo baker", "full", {
          angle: -15,
          people: { baker: { holds: "cookie", facing: "nilo" } },
          does: [act("baker", "reach", { to: "nilo" }), act("nilo", "shake-head")],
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
        see("shop", "pia gran", "medium", {
          ...{ on: "pia", angle: -10 },
          does: [act("pia", "wave")],
          people: { pia: { feeling: "happy" } },
        }),
        see("shop", "pia gran baker", "medium", {
          angle: 0,
          people: {
            pia: { at: [0, 1.4], facing: "gran" },
            gran: { at: [-1.5, 1.4], facing: "pia", feeling: "happy" },
            baker: { at: [1.6, 1] },
          },
          does: [
            act("pia", "give", { thing: "bowl", to: "gran", for: 1 }),
            act("pia", "grow", { times: 0.9, at: 0.5 }),
          ],
          effects: [show("word", "pia", { text: "-1", at: 0.5 })],
        }),
      ],
    ],
    [
      "narrator",
      "Every birthday | she brings me a present, | and every birthday | I bend down further.",
      [
        see("room", "nilo pia", "full", {
          angle: 5,
          people: {
            nilo: { feeling: "happy" },
            pia: { holds: "gift", facing: "nilo", at: [2.6, 1.2] },
          },
          does: [act("pia", "walk", { to: [1.2, 1.2] })],
        }),
        see("room", "pia nilo", "full", {
          ...{ angle: 0 },
          people: {
            pia: { holds: "gift", feeling: "happy", at: [1.2, 1.2], facing: "nilo" },
            nilo: { facing: "pia" },
          },
          does: [act("pia", "give", { to: "nilo", for: 1 })],
        }),
        see("square", "pia nilo", "full", {
          angle: 0,
          people: {
            pia: { size: 0.6, holds: "gift", feeling: "happy", at: [0.7, 1.2], facing: "nilo" },
            nilo: { facing: "pia" },
          },
          does: [act("pia", "give", { to: "nilo", for: 1 })],
        }),
        see("square", "nilo pia", "full", {
          angle: 5,
          people: {
            pia: { size: 0.6, feeling: "happy", at: [0.7, 1.2], facing: "nilo" },
            nilo: { facing: "pia" },
          },
          does: [
            act("nilo", "crouch"),
            act("nilo", "put-down", { thing: "gift", to: [-2, 0, 1.9] }),
          ],
        }),
      ],
    ],
    [
      "narrator",
      "On Friday | a mouse told her | to move.",
      [
        see("square", "pia", "close", {
          ...{ angle: -20, height: "low" },
          people: { pia: { size: 0.34, at: [0.5, 1.6], feeling: "surprised" } },
          does: [act("pia", "look", { to: "mouse" })],
        }),
        see("square", "mouse pia", "full", {
          angle: 0,
          people: {
            mouse: { at: [-0.9, 1.6], facing: "pia" },
            pia: { size: 0.34, at: [0.5, 1.6], facing: "mouse" },
          },
          does: [act("mouse", "nod"), act("pia", "look", { to: "mouse" })],
        }),
        see("square", "mouse pia", "full", {
          ...{ on: "mouse", angle: 35 },
          people: {
            mouse: { at: [-0.9, 1.6], facing: "pia" },
            pia: { size: 0.34, at: [0.5, 1.6], facing: "mouse" },
          },
          does: [act("mouse", "nod")],
          effects: [show("word", "mouse", { text: "psst!" })],
        }),
      ],
    ],
    [
      "narrator",
      "I pulled her arms. | Nothing.",
      [
        see("square", "nilo pia", "full", {
          angle: 10,
          people: {
            nilo: { facing: "pia" },
            pia: { size: 0.34, at: [0.5, 1.6], facing: "nilo", feeling: "surprised" },
          },
          does: [act("nilo", "pull", { thing: "pia", for: 1.2 })],
        }),
        see("square", "pia nilo", "close", {
          ...{ on: "pia", angle: -15 },
          does: [act("pia", "shake-head")],
          effects: [show("word", "pia", { text: "+0" })],
        }),
      ],
    ],
    [
      "narrator",
      "I put her in the sun | like a tomato. | Nothing.",
      [
        see("square", "pia nilo", "full", {
          ...{ angle: 0, mood: "golden" },
          people: { nilo: { facing: "pia" }, pia: { size: 0.34, at: [0.5, 1.6], facing: 0 } },
          does: [act("nilo", "point", { to: [3, 7, 0] })],
        }),
        see("square", "pia gran", "full", {
          ...{ on: "pia", angle: 5, mood: "golden" },
          people: {
            pia: { size: 0.34, at: [2.7, 1.5], facing: "tomato", feeling: "suspicious" },
            gran: { at: [1.4, 0.8], facing: "pia" },
          },
          does: [act("gran", "laugh"), act("tomato", "spin")],
        }),
        see("square", "pia baker gran nilo", "close", {
          ...{ on: "pia", angle: 15, mood: "golden" },
          people: { pia: { size: 0.34, at: [0.5, 1.6], feeling: "angry" } },
          does: [act("pia", "shake-head")],
          effects: [show("word", "pia", { text: "+0" })],
        }),
      ],
    ],
    [
      "narrator",
      "I fed her ten soups. | They cost her | ten inches.",
      [
        see("shop", "nilo pia", "full", {
          angle: 0,
          people: {
            nilo: { at: [-0.8, 1.4], facing: "pia", holds: "bowl" },
            pia: { at: [0.9, 1.4], facing: "nilo", feeling: "surprised" },
          },
          does: [act("nilo", "give", { to: "pia", for: 1.1 })],
        }),
        see("shop", "pia nilo", "full", {
          ...{ on: "pia", angle: 10, sound: "thud-soft" },
          people: { nilo: { at: [-0.8, 1.4], facing: "pia" }, pia: { at: [0.9, 1.4] } },
          does: [act("pia", "grow", { times: 0.6 })],
          effects: [show("word", "pia", { text: "-10" })],
        }),
        see("shop", "pia nilo", "medium", {
          ...{ on: "pia", angle: 10, height: "high" },
          people: {
            nilo: { at: [-0.8, 1.4], facing: "pia", feeling: "shocked" },
            pia: { at: [0.9, 1.4], facing: "nilo", feeling: "angry" },
          },
          does: [
            act("pia", "stare"),
            act("nilo", "look", { to: "pia" }),
            act("nilo", "shiver", { at: 0.2 }),
          ],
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
          ...{ angle: 10, move: "push" },
          people: { nilo: { feeling: "sad" } },
          does: [act("nilo", "look", { to: [2, 3.4, 3] })],
        }),
        see("room", "nilo", "full", {
          ...{ brightness: 1.5, angle: -20 },
          people: { nilo: { at: [-1.4, 0.8], facing: "three" } },
          does: [act("nilo", "walk", { to: [-0.6, 0.2] })],
        }),
      ],
      0.5,
    ],
    [
      "narrator",
      "Every price tag | said the same word. | Pia.",
      [
        see("room", "", "close", {
          ...{ on: "three", angle: 0, move: "push" },
          does: [act("three", "shake")],
          effects: [show("word", "three", { text: "1 inch" })],
        }),
        see("room", "nilo", "medium", {
          angle: -10,
          people: { nilo: { at: [-0.6, 0.6], facing: 20, holds: "gift" } },
          does: [act("nilo", "feel", { feeling: "shocked" }), act("nilo", "shiver", { at: 0.2 })],
        }),
        see("room", "", "close", {
          ...{ on: "two", angle: 5, move: "crash" },
          does: [act("two", "shake")],
          effects: [show("sign", "two", { text: "PAID BY: PIA" })],
        }),
      ],
    ],
    [
      "narrator",
      "So I took them all back.",
      [
        see("shop", "nilo baker", "full", {
          angle: 10,
          people: {
            nilo: { at: [0.2, 1.4], holds: "gift", feeling: "angry", facing: "baker" },
            baker: { at: [1.9, 1.3], facing: "nilo", feeling: "surprised" },
          },
          does: [act("nilo", "give", { to: "baker", for: 1 })],
        }),
      ],
    ],
    [
      "narrator",
      "And Pia grew, | and grew, | until something went...",
      [
        see("square", "pia", "wide", {
          angle: 0,
          does: [act("pia", "grow", { times: 2.4 })],
          effects: [show("word", "pia", { text: "+3" })],
        }),
        see("square", "pia", "wide", {
          angle: -20,
          does: [act("pia", "grow", { times: 2 })],
          effects: [show("word", "pia", { text: "+9" })],
        }),
        see("shop", "pia nilo", "medium", {
          angle: 0,
          people: {
            nilo: { at: [-1.1, 1.4], facing: "pia", feeling: "surprised" },
            pia: { at: [0.4, 1.4], facing: 0, feeling: "happy" },
          },
          does: [act("pia", "grow", { times: 1.25 }), act("nilo", "look", { to: "pia" })],
        }),
      ],
    ],
    [
      "pia",
      "Bonk.",
      [
        see("shop", "pia nilo", "medium", {
          ...{ on: "pia", angle: 0 },
          word: "BONK",
          sound: "tap",
          hit: true,
          people: {
            pia: { at: [0.4, 1.4], facing: 0, feeling: "happy" },
            nilo: { at: [-1.1, 1.4], facing: "pia", feeling: "happy" },
          },
          does: [act("lantern", "shake")],
        }),
      ],
    ],
    [
      "narrator",
      "What present of yours | would you give back?",
      [
        see("room", "nilo", "medium", {
          angle: 0,
          people: { nilo: { holds: "gift", feeling: "happy" } },
          does: [act("nilo", "look", { to: "camera" }), act("nilo", "shrug", { at: 0.3 })],
        }),
        see("room", "nilo pia", "medium", {
          angle: 40,
          people: {
            nilo: { at: [-0.5, 1.2], facing: "pia", feeling: "happy" },
            pia: { at: [0.9, 1.2], facing: "nilo", feeling: "happy" },
          },
          does: [act("pia", "hug", { to: "nilo" })],
        }),
      ],
      0.7,
    ],
  ],
);
