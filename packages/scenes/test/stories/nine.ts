import { act, see, tell } from "./tell.ts";

const blue = { mood: "moonlight" } as const;
const stops = (...names: string[]) => names.map((who) => act(who, "stare"));

/** The street that stops each night. A friend who always waves is the turn. */
export const nine = tell(
  "Make a creepy story for halloween, blocky 3D, something people will comment on",
  {
    title: "At nine my street stops",
    cast: {
      sam: {
        kind: "person",
        size: 0.9,
        hair: "short",
        hairColour: "#1f1a1a",
        outfit: "coat",
        top: "#d8433a",
        trim: "#f6e6bd",
        skin: "#a86b45",
      },
      lio: {
        kind: "person",
        size: 0.9,
        hair: "spikes",
        hairColour: "#c9a24a",
        outfit: "shirt",
        top: "#3fa88f",
        skin: "#f3c09a",
      },
      baker: {
        kind: "person",
        size: 1.05,
        outfit: "apron",
        top: "#e9e2d0",
        beard: "moustache",
        hair: "sides",
      },
      bride: {
        kind: "person",
        size: 0.98,
        outfit: "dress",
        top: "#ffffff",
        hair: "long",
        hairColour: "#7a3f1f",
      },
      groom: {
        kind: "person",
        size: 1.05,
        outfit: "suit",
        top: "#20242c",
        hair: "short",
        hat: "top",
        hatColour: "#20242c",
      },
      gran: {
        kind: "person",
        size: 0.85,
        outfit: "shawl",
        hair: "bun",
        hairColour: "#dcdcdc",
        top: "#6a4f9a",
        extras: ["glasses"],
      },
      visitor: {
        kind: "person",
        size: 1.25,
        outfit: "robe",
        top: "#17181d",
        hat: "hood",
        hatColour: "#17181d",
        hair: "none",
        skin: "#c9ccd4",
        legs: "#17181d",
      },
      cat: { kind: "animal", animal: "cat", size: 0.8, colour: "#2a2a30" },
    },
    places: {
      street: {
        ...{ from: "street", mood: "neon", weather: "none" },
        props: [{ prop: "clock", id: "clock", at: [0, 1, -4.3], size: 1.6 }],
        people: {
          sam: { at: [0, 1.6], facing: 0 },
          lio: { at: [1.8, 1.4], facing: -10 },
          baker: { at: [-2, 1], facing: 15 },
          gran: { at: [3.3, 0.4], facing: -20 },
          bride: { at: [-0.9, 0.6], facing: 20 },
          groom: { at: [0.9, 0.6], facing: -20 },
          cat: { at: [-3.4, 1.8], facing: 40 },
          visitor: { at: [-1.6, -0.9], facing: 10 },
        },
      },
    },
    score: {
      tempo: 100,
      parts: [
        {
          shot: "s1a",
          play: ["box", "pluck"],
          chords: "Dm Bb Gm A",
          tune: "D5 F5 A5 F5 E5 D5 C#5 -",
        },
        { shot: "s8a", play: ["pluck", "heart"], chords: "Dm Gm" },
        { shot: "s12a", play: ["strings", "heart"], chords: "Dm Bb", rise: true },
        { shot: "s14b" },
        { shot: "s17a", play: ["box", "heart"], chords: "Dm", tune: "D5 - A5 - F5 - - -" },
      ],
    },
  },
  [
    [
      "narrator",
      "At nine o'clock, | my whole street stops.",
      [
        see("street", "baker gran lio", "full", {
          angle: 0,
          on: "baker",
          does: [act("lio", "jump", { at: 0 }), act("baker", "walk", { to: [-1, 1.8] })],
        }),
        see("street", "baker lio gran", "full", {
          ...blue,
          angle: 0,
          word: "9:00",
          sound: "bell",
          does: [act("lio", "raise-arms", { for: 3 }), ...stops("baker", "gran")],
        }),
      ],
    ],
    [
      "narrator",
      "For one minute, | nobody moves.",
      [
        see("street", "gran", "close", {
          ...blue,
          angle: 10,
          move: "push",
          much: 2,
          does: stops("gran"),
        }),
        see("street", "baker", "medium", {
          ...blue,
          angle: -10,
          move: "around",
          people: { baker: { holds: "bowl" } },
          does: stops("baker"),
        }),
      ],
    ],
    [
      "narrator",
      "Once a whole wedding stopped, | one inch before the kiss.",
      [
        see("street", "bride groom", "full", {
          ...blue,
          angle: 25,
          move: "right",
          much: 2,
          sound: "bell",
          does: stops("bride", "groom"),
        }),
        see("street", "bride groom", "medium", {
          ...blue,
          angle: 0,
          move: "push",
          word: "1 inch",
          people: {
            bride: { at: [-0.8, 0.8], facing: 50 },
            groom: { at: [0.8, 0.8], facing: -50 },
          },
          does: stops("bride", "groom"),
        }),
      ],
    ],
    [
      "narrator",
      "I do not stop. | I never have.",
      [
        see("street", "sam", "medium", {
          ...blue,
          angle: 0,
          height: "low",
          does: [act("sam", "shake-head")],
        }),
        see("street", "sam gran", "full", {
          ...blue,
          angle: 0,
          on: "sam",
          people: { sam: { feeling: "happy" } },
          does: [act("sam", "dance"), ...stops("gran")],
        }),
      ],
    ],
    [
      "sam",
      "Sixty seconds. | All mine.",
      [
        see("street", "sam", "close", {
          ...blue,
          angle: 10,
          word: "60",
          people: { sam: { feeling: "happy" } },
          does: [act("sam", "nod")],
        }),
        see("street", "sam gran lio", "wide", {
          ...blue,
          on: "sam",
          angle: 0,
          people: { sam: { feeling: "happy" } },
          does: [act("sam", "dance"), ...stops("gran", "lio")],
        }),
      ],
    ],
    [
      "narrator",
      "I eat the baker's soup. | I count the people. | Fourteen, | every night.",
      [
        see("street", "sam baker", "full", {
          ...blue,
          angle: 0,
          people: { sam: { holds: "bowl", at: [-0.2, 1.4] } },
          does: [act("sam", "nod"), ...stops("baker")],
        }),
        see("street", "sam lio gran", "full", {
          ...blue,
          angle: 0,
          on: "sam",
          does: [act("sam", "point", { to: "gran" }), ...stops("gran", "lio")],
        }),
        see("street", "sam", "close", {
          ...blue,
          angle: -10,
          word: "14",
          does: [act("sam", "nod")],
        }),
        see("street", "cat", "medium", { ...blue, angle: 0, move: "push", does: stops("cat") }),
      ],
    ],
    [
      "narrator",
      "My friend Lio | always stops | while he waves at me.",
      [
        see("street", "lio", "medium", {
          angle: 0,
          people: { lio: { feeling: "happy" } },
          does: [act("lio", "wave")],
        }),
        see("street", "lio", "close", {
          ...blue,
          angle: 10,
          word: "9:00",
          sound: "bell",
          people: { lio: { feeling: "happy" } },
          does: [act("lio", "stare")],
        }),
        see("street", "lio sam", "full", {
          ...blue,
          angle: 0,
          people: { lio: { feeling: "happy" } },
          does: [act("lio", "wave", { for: 3 }), act("sam", "look", { to: "lio" })],
        }),
      ],
    ],
    [
      "narrator",
      "I wanted to wake him. | I shouted. | Nothing.",
      [
        see("street", "sam lio", "medium", {
          ...blue,
          angle: 0,
          on: "sam",
          does: [act("sam", "turn", { to: "lio" })],
        }),
        see("street", "sam", "close", {
          ...blue,
          angle: -10,
          word: "HEY!",
          people: { sam: { feeling: "angry" } },
          does: [act("sam", "raise-arms")],
        }),
        see("street", "lio", "close", {
          ...blue,
          angle: 0,
          move: "push",
          people: { lio: { feeling: "happy" } },
          does: [act("lio", "stare")],
        }),
      ],
    ],
    [
      "narrator",
      "I shook him. | Nothing. | I told his mother's secret. | Nothing.",
      [
        see("street", "sam lio", "full", {
          ...blue,
          angle: 10,
          does: [act("sam", "reach", { to: "lio" }), act("lio", "shiver")],
        }),
        see("street", "lio", "medium", {
          ...blue,
          angle: 15,
          word: "...",
          people: { lio: { feeling: "happy" } },
          does: [act("lio", "stare")],
        }),
        see("street", "sam lio", "medium", {
          ...blue,
          angle: -5,
          on: "sam",
          people: { sam: { feeling: "evil" } },
          does: [act("sam", "look", { to: "lio" })],
        }),
        see("street", "lio", "close", {
          ...blue,
          angle: -10,
          move: "push",
          people: { lio: { feeling: "happy" } },
          word: "...",
          does: [act("lio", "stare")],
        }),
      ],
    ],
    [
      "sam",
      "Sixty seconds. | All mine.",
      [
        see("street", "sam", "medium", {
          ...blue,
          angle: 0,
          height: "high",
          people: { sam: { feeling: "sad" } },
          does: [act("sam", "sit")],
        }),
        see("street", "sam gran baker", "wide", {
          on: "sam",
          ...blue,
          angle: 20,
          people: { sam: { feeling: "sad" } },
          does: [act("sam", "sit")],
        }),
      ],
    ],
    [
      "narrator",
      "Last night | I counted again.",
      [
        see("street", "sam", "full", {
          ...blue,
          angle: 15,
          does: [act("sam", "point", { to: "camera" })],
        }),
        see("street", "sam gran baker", "medium", {
          ...blue,
          angle: -15,
          on: "sam",
          does: [act("sam", "look", { to: "gran" })],
        }),
      ],
    ],
    [
      "narrator",
      "Thirteen. | Fourteen.",
      [
        see("street", "gran", "medium", {
          ...blue,
          angle: 0,
          word: "13",
          move: "push",
          does: stops("gran"),
        }),
        see("street", "lio", "medium", {
          ...blue,
          angle: 10,
          word: "14",
          people: { lio: { feeling: "happy" } },
          does: [act("lio", "wave", { for: 3 })],
        }),
      ],
      0.4,
    ],
    [
      "sam",
      "Fifteen.",
      [
        see("street", "sam", "close", {
          mood: "scary",
          angle: 0,
          word: "15",
          move: "crash",
          people: { sam: { feeling: "scared" } },
          does: [act("sam", "shiver")],
        }),
      ],
      0.5,
    ],
    [
      "narrator",
      "And then I understood. | Lio was never | waving at me.",
      [
        see("street", "sam lio", "full", {
          mood: "scary",
          angle: 0,
          on: "sam",
          does: [act("sam", "turn", { to: "lio" })],
        }),
        see("street", "lio", "close", {
          mood: "scary",
          angle: 0,
          move: "push",
          people: { lio: { feeling: "happy" } },
          does: [act("lio", "wave", { for: 3 })],
        }),
        see("street", "sam visitor", "full", {
          mood: "scary",
          angle: 0,
          hit: true,
          sound: "hit-deep",
          people: { sam: { at: [0.6, 1.8], feeling: "scared" }, visitor: { glow: "#ffd23f" } },
          does: [act("visitor", "wave", { for: 3 })],
        }),
      ],
      0.4,
    ],
    [
      "narrator",
      "It waved back.",
      [
        see("street", "visitor", "close", {
          mood: "scary",
          angle: 0,
          move: "push",
          people: { visitor: { glow: "#ffd23f", feeling: "evil" } },
          does: [act("visitor", "wave", { for: 3 })],
        }),
      ],
      0.4,
    ],
    [
      "narrator",
      "So tonight, at nine, | count the people | in your street.",
      [
        see("street", "sam", "medium", {
          ...blue,
          angle: 0,
          people: { sam: { facing: "camera", feeling: "scared" } },
          does: [act("sam", "point", { to: "camera" })],
        }),
        see("street", "baker lio gran", "full", {
          ...blue,
          angle: 0,
          move: "left",
          much: 2,
          does: [act("lio", "wave", { for: 3 }), ...stops("baker", "gran")],
        }),
        see("street", "sam", "full", {
          mood: "scary",
          angle: -10,
          does: [act("sam", "look", { to: "camera" })],
          people: { sam: { feeling: "scared" } },
        }),
      ],
    ],
    [
      "narrator",
      "How many moved?",
      [
        see("street", "sam", "close", {
          mood: "scary",
          angle: 0,
          move: "push",
          people: { sam: { facing: "camera", feeling: "scared" } },
          does: [act("sam", "blink", { at: 0.2 })],
        }),
      ],
      0.7,
    ],
  ],
);
