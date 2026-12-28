import { act, see, tell } from "./tell.ts";

const wet = { weather: "rain", mood: "grey" } as const;

/** The village where it rains only on rude people. The umbrella and the good manners are the turn. */
export const rude = tell(
  "a 40 second funny 3d story about good manners, for kids",
  {
    title: "It only rains on rude people",
    cast: {
      wim: {
        kind: "person",
        size: 0.8,
        hair: "fringe",
        hairColour: "#e0c070",
        outfit: "coat",
        top: "#f2c21d",
        legs: "#3d4f7a",
        extras: ["scarf"],
      },
      olga: {
        kind: "person",
        size: 0.85,
        hair: "braids",
        hairColour: "#7a2f1f",
        outfit: "apron",
        top: "#d8534a",
        extras: ["freckles"],
      },
      baker: {
        kind: "person",
        size: 1.05,
        hair: "bun",
        hairColour: "#7a2f1f",
        outfit: "apron",
        top: "#e9e2d0",
      },
      mayor: {
        kind: "person",
        size: 1.05,
        hair: "sides",
        beard: "moustache",
        hat: "top",
        hatColour: "#20242c",
        outfit: "suit",
        top: "#2f5f4a",
      },
      cow: { kind: "animal", animal: "cow", size: 0.9, colour: "#f1ece2", belly: "#e7b7ae" },
      gran: {
        kind: "person",
        size: 0.85,
        hair: "bun",
        hairColour: "#dcdcdc",
        outfit: "shawl",
        top: "#6a4f9a",
        extras: ["glasses"],
      },
    },
    places: {
      green: {
        ...{ from: "village", mood: "day" },
        without: ["well"],
        props: [{ prop: "well", id: "spring", at: [0.2, 0, -1.6] }],
        people: {
          wim: { at: [0, 1.4], facing: 0 },
          olga: { at: [1.8, 1.4], facing: -15 },
          baker: { at: [-1.9, 1.3], facing: 15 },
          mayor: { at: [2.4, 0.2], facing: -20 },
          gran: { at: [-3, 0], facing: 25 },
        },
      },
      field: {
        ...{ from: "meadow", mood: "golden", groundColour: "#a88a4a" },
        people: {
          wim: { at: [0, 1.4], facing: 0 },
          olga: { at: [1.7, 1.5], facing: -15 },
          cow: { at: [-2, 0.4], facing: 20 },
          mayor: { at: [-1.8, 1.4], facing: 15 },
          gran: { at: [3, 0.4], facing: -20 },
          baker: { at: [-3.2, 0.4], facing: 20 },
        },
      },
    },
    score: {
      tempo: 120,
      parts: [
        {
          shot: "s1a",
          play: ["marimba", "pluck"],
          chords: "G C D G",
          tune: "D5 G5 B5 G5 C5 E5 D5 -",
        },
        { shot: "s7a", play: ["pluck", "bass"], chords: "Em C", tune: "-" },
        { shot: "s13a", play: ["strings"], chords: "Em D", rise: true },
        {
          shot: "s14c",
          play: ["marimba", "pluck", "bass", "strings"],
          chords: "G C D G",
          tune: "G5 B5 D6 B5 C6 A5 G5 -",
        },
      ],
    },
  },
  [
    [
      "narrator",
      "In Lower Mumble, | it only rains | on rude people.",
      [
        see("green", "baker mayor", "full", {
          angle: 0,
          on: "baker",
          ...wet,
          does: [act("mayor", "cover-face", { at: 0 }), act("baker", "point", { to: "mayor" })],
          people: { baker: { feeling: "angry" }, mayor: { at: [0.4, 1.2] } },
        }),
        see("green", "mayor", "medium", {
          angle: 10,
          people: { mayor: { feeling: "surprised" } },
          does: [act("mayor", "raise-arms")],
        }),
        see("green", "baker gran mayor", "medium", {
          on: "baker",
          ...wet,
          angle: -10,
          word: "SPLASH",
          people: { baker: { feeling: "surprised" } },
          does: [act("baker", "cover-face", { at: 0.4 })],
        }),
      ],
    ],
    [
      "narrator",
      "One rude word, | one minute of rain.",
      [
        see("green", "gran", "medium", {
          angle: 0,
          people: { gran: { feeling: "angry" } },
          word: "PIG!",
          does: [act("gran", "point", { to: "camera" })],
        }),
        see("green", "gran baker mayor", "wide", {
          on: "gran",
          ...wet,
          angle: -25,
          word: "1 min",
          does: [act("gran", "shiver")],
          people: { gran: { feeling: "sad" } },
        }),
      ],
    ],
    [
      "narrator",
      "The mayor called | the whole village potatoes. | He was wet until Easter.",
      [
        see("green", "mayor", "close", {
          height: "low",
          angle: 0,
          people: { mayor: { feeling: "angry" } },
          does: [act("mayor", "laugh")],
        }),
        see("green", "baker olga gran", "full", {
          angle: 0,
          height: "high",
          people: {
            baker: { feeling: "surprised" },
            olga: { feeling: "surprised" },
            gran: { feeling: "angry" },
          },
          does: [act("olga", "cover-face")],
        }),
        see("green", "mayor", "full", {
          ...wet,
          angle: 20,
          word: "EASTER",
          people: { mayor: { feeling: "sad" } },
          does: [act("mayor", "shiver")],
        }),
      ],
    ],
    [
      "narrator",
      "So we all became nice. | I was the nicest. | I was never wet, | not once.",
      [
        see("green", "gran baker olga", "full", {
          angle: 0,
          people: {
            gran: { feeling: "happy" },
            baker: { feeling: "happy" },
            olga: { feeling: "happy" },
          },
          does: [act("gran", "wave"), act("baker", "nod")],
        }),
        see("green", "wim", "medium", {
          angle: 0,
          height: "low",
          people: { wim: { feeling: "happy" } },
          does: [act("wim", "wave")],
        }),
        see("field", "wim cow", "full", {
          angle: 0,
          people: { wim: { feeling: "happy" } },
          does: [act("wim", "nod")],
        }),
        see("field", "wim", "close", {
          angle: 15,
          word: "0 min",
          people: { wim: { feeling: "happy" } },
          does: [act("wim", "shake-head")],
        }),
      ],
    ],
    [
      "wim",
      "Thank you kindly!",
      [
        see("green", "wim", "medium", {
          angle: -15,
          people: { wim: { feeling: "happy" } },
          does: [act("wim", "nod")],
        }),
      ],
    ],
    [
      "narrator",
      "Only my friend Olga | still kept an umbrella.",
      [
        see("green", "olga gran baker mayor", "medium", {
          on: "olga",
          angle: 0,
          people: { olga: { feeling: "happy" } },
          does: [act("olga", "wave")],
        }),
        see("green", "olga wim", "full", {
          angle: 0,
          people: { olga: { holds: "umbrella" } },
          does: [act("wim", "look", { to: "olga" }), act("wim", "shrug", { at: 0.2 })],
        }),
      ],
    ],
    [
      "narrator",
      "Then the well | ran dry.",
      [
        see("green", "", "medium", {
          on: "spring",
          angle: 20,
          height: "high",
          does: [act("spring", "shake")],
        }),
        see("green", "mayor", "medium", {
          angle: -10,
          word: "EMPTY",
          people: { mayor: { at: [1.9, 0.6], feeling: "scared" } },
          does: [act("mayor", "look", { to: "spring" })],
        }),
      ],
    ],
    [
      "narrator",
      "We asked the sky nicely. | Nothing.",
      [
        see("field", "wim olga mayor", "full", {
          angle: 0,
          height: "high",
          does: [
            act("wim", "raise-arms"),
            act("olga", "raise-arms", { at: 0.1 }),
            act("mayor", "raise-arms", { at: 0.2 }),
          ],
        }),
        see("field", "olga", "close", {
          angle: 10,
          word: "nope",
          people: { olga: { feeling: "sad" } },
          does: [act("olga", "shake-head")],
        }),
      ],
    ],
    [
      "narrator",
      "We danced. | Nothing. | The mayor | gave it a medal. | Nothing.",
      [
        see("field", "baker gran", "full", {
          angle: 0,
          on: "baker",
          does: [act("baker", "dance"), act("gran", "dance")],
        }),
        see("field", "gran", "medium", { angle: -10, word: "nope", does: [act("gran", "shrug")] }),
        see("field", "mayor baker", "medium", {
          on: "mayor",
          angle: 10,
          height: "low",
          people: { mayor: { feeling: "happy" } },
          does: [act("mayor", "nod")],
        }),
        see("field", "mayor", "wide", {
          angle: -10,
          height: "low",
          people: { mayor: { holds: "key" } },
          does: [act("mayor", "jump")],
        }),
        see("field", "cow gran baker", "medium", {
          on: "cow",
          angle: 20,
          word: "nope",
          does: [act("cow", "shake-head")],
        }),
      ],
    ],
    [
      "narrator",
      "Olga looked at me | and gave me her umbrella.",
      [
        see("field", "olga cow gran baker", "close", {
          on: "olga",
          angle: 0,
          people: { olga: { feeling: "suspicious", facing: -40 } },
          does: [act("olga", "nod")],
        }),
        see("field", "olga wim", "full", {
          angle: 0,
          on: "wim",
          people: { olga: { holds: "umbrella" } },
          does: [act("olga", "reach", { to: "wim" }), act("wim", "feel", { feeling: "surprised" })],
        }),
      ],
    ],
    [
      "olga",
      "You will need it.",
      [
        see("field", "olga cow gran baker", "medium", {
          on: "olga",
          angle: -10,
          people: { olga: { feeling: "evil" } },
          does: [act("olga", "point", { to: "camera" })],
        }),
      ],
    ],
    [
      "narrator",
      "I climbed onto the well. | I took a breath.",
      [
        see("green", "wim", "full", {
          angle: 0,
          height: "low",
          people: { wim: { holds: "umbrella" } },
          does: [act("wim", "nod")],
        }),
        see("green", "wim", "close", {
          angle: 0,
          move: "push",
          people: { wim: { feeling: "suspicious" } },
          does: [act("wim", "feel", { feeling: "angry", at: 0.7 })],
        }),
      ],
      0.6,
    ],
    [
      "wim",
      "You big stinky sponge!",
      [
        see("green", "wim", "medium", {
          angle: 0,
          height: "low",
          word: "SPONGE!",
          hit: true,
          people: { wim: { feeling: "angry" } },
          does: [act("wim", "point", { to: [0, 9, 3] })],
        }),
      ],
    ],
    [
      "narrator",
      "And then I told it | about its hair. | It rained for nine days.",
      [
        see("green", "mayor olga", "medium", {
          angle: 0,
          people: {
            mayor: { at: [-0.2, 1.4], facing: 10, feeling: "surprised" },
            olga: { feeling: "happy" },
          },
          does: [act("mayor", "cover-face", { at: 0.3 }), act("olga", "laugh")],
        }),
        see("green", "wim", "close", {
          angle: 20,
          people: { wim: { feeling: "angry" } },
          does: [act("wim", "jump")],
        }),
        see("field", "wim olga", "full", {
          weather: "rain",
          angle: 0,
          word: "9 DAYS",
          people: { wim: { holds: "umbrella", feeling: "happy" }, olga: { feeling: "happy" } },
          does: [act("olga", "clap"), act("wim", "dance", { at: 0.3 })],
        }),
      ],
    ],
    [
      "wim",
      "Thank you kindly!",
      [
        see("field", "wim", "medium", {
          weather: "rain",
          angle: -10,
          people: { wim: { holds: "umbrella", feeling: "happy" } },
          does: [act("wim", "nod")],
        }),
      ],
    ],
    [
      "narrator",
      "What would you | shout at the sky?",
      [
        see("green", "wim olga", "medium", {
          angle: 0,
          people: { wim: { feeling: "happy" }, olga: { feeling: "happy" } },
          does: [act("olga", "point", { to: "camera" })],
        }),
        see("green", "wim", "close", {
          angle: 0,
          people: { wim: { facing: "camera", feeling: "happy" } },
          does: [act("wim", "shrug")],
        }),
      ],
      0.7,
    ],
  ],
);
