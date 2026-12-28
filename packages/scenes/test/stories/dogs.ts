import { act, see, tell } from "./tell.ts";

const snow = { weather: "snow", mood: "grey" } as const;

/** The town where dogs keep people. Half a biscuit, saved early, is the turn. */
export const dogs = tell(
  "I want a 3D story where the dogs own the people",
  {
    title: "The town where dogs own people",
    cast: {
      ada: {
        kind: "person",
        size: 0.95,
        hair: "short",
        hat: "cap",
        hatColour: "#e0452f",
        hairColour: "#2a1d18",
        outfit: "coat",
        top: "#2f5fc0",
        skin: "#c98a5c",
      },
      rex: {
        kind: "animal",
        animal: "dog",
        size: 0.75,
        colour: "#c98a3c",
        belly: "#f6e6bd",
        collar: "#2f8f83",
      },
      queen: {
        kind: "animal",
        animal: "dog",
        size: 1.3,
        colour: "#f1ece2",
        belly: "#ffffff",
        collar: "#e05a9a",
      },
      cat: { kind: "animal", animal: "cat", size: 0.95, colour: "#5a5a64", belly: "#c9c9d0" },
      horse: { kind: "animal", animal: "horse", size: 1.15, colour: "#7a4f32" },
      baker: {
        kind: "person",
        size: 1.05,
        outfit: "apron",
        top: "#e9e2d0",
        beard: "full",
        hair: "short",
        extras: ["scarf"],
      },
      post: {
        kind: "person",
        size: 1,
        outfit: "suit",
        top: "#3a6ab0",
        hat: "cap",
        hatColour: "#3a6ab0",
        extras: ["scarf"],
      },
      gran: {
        kind: "person",
        size: 0.85,
        outfit: "shawl",
        hair: "bun",
        hairColour: "#dcdcdc",
        top: "#6a4f9a",
        extras: ["scarf", "glasses"],
      },
    },
    places: {
      park: {
        from: "meadow",
        props: [{ prop: "bench", id: "bench", at: [0.4, 0, -1.6] }],
        people: {
          ada: { at: [0, 1.5], facing: 0 },
          rex: { at: [1.7, 1.7], facing: -15 },
          queen: { at: [-2.1, 1.1], facing: 15 },
          baker: { at: [1.8, 1.1], facing: 0 },
          post: { at: [3.6, 0.8], facing: -20 },
          gran: { at: [0, 0.8], facing: 0 },
          cat: { at: [-1.7, 1.4], facing: 15 },
          horse: { at: [-2.3, 0.4], facing: 30 },
        },
      },
      road: {
        ...{ from: "street", mood: "day", weather: "none" },
        props: [{ prop: "crate", id: "kennel", at: [2.9, 0, -0.6], size: 1.5 }],
        people: {
          ada: { at: [0, 1.6], facing: 0 },
          rex: { at: [1.7, 1.8], facing: -20 },
          queen: { at: [-2, 1.3], facing: 20 },
          baker: { at: [1.6, 0.8], facing: 0 },
          post: { at: [-0.3, 0.8], facing: 0 },
          gran: { at: [-3.4, 0.6], facing: 20 },
        },
      },
    },
    score: {
      tempo: 124,
      parts: [
        {
          shot: "s1a",
          play: ["marimba", "pluck", "bass"],
          chords: "F Bb C F",
          tune: "C5 F5 A5 F5 D5 F5 E5 -",
        },
        { shot: "s9a", play: ["pluck", "bass"], chords: "Dm Bb C Dm", tune: "D5 - F5 - A5 - G5 -" },
        { shot: "s13a", play: ["box", "strings"], chords: "Bb F", tune: "D5 - F5 - A5 - C6 -" },
        {
          shot: "s17a",
          play: ["marimba", "pluck", "bass", "strings"],
          chords: "F Bb C F",
          tune: "A5 F5 C5 F5 G5 Bb5 A5 -",
        },
      ],
    },
  },
  [
    [
      "narrator",
      "In Dogford, | the dogs | own the people.",
      [
        see("road", "queen gran", "full", {
          angle: 0,
          does: [act("gran", "sit", { at: 0 }), act("queen", "nod")],
        }),
        see("road", "queen gran post", "close", {
          on: "queen",
          angle: 10,
          does: [act("queen", "nod")],
        }),
        see("park", "queen gran baker", "full", {
          angle: 0,
          does: [act("gran", "sit"), act("baker", "sit", { at: 0.1 })],
        }),
      ],
    ],
    [
      "narrator",
      "One walk a day. | Two biscuits | if you sit.",
      [
        see("road", "post", "full", { angle: 10, does: [act("post", "walk", { to: [1, 1.8] })] }),
        see("park", "gran", "close", {
          angle: 0,
          word: "2",
          people: { gran: { feeling: "happy" } },
          does: [act("gran", "nod")],
        }),
        see("park", "gran queen", "full", {
          angle: 0,
          word: "SIT",
          does: [act("gran", "sit"), act("queen", "nod")],
        }),
      ],
    ],
    [
      "narrator",
      "The baker bit the postman. | Now he sleeps outside.",
      [
        see("road", "baker post", "medium", {
          angle: 0,
          word: "CHOMP",
          sound: "tap",
          people: { baker: { feeling: "angry" }, post: { feeling: "scared" } },
          does: [act("post", "cover-face"), act("baker", "reach", { to: "post" })],
        }),
        see("road", "baker", "full", {
          angle: -10,
          mood: "moonlight",
          people: { baker: { feeling: "sad" } },
          does: [act("baker", "sit")],
        }),
      ],
    ],
    [
      "narrator",
      "The queen | owns forty people. | They all fetch | at once.",
      [
        see("park", "queen", "medium", {
          angle: 0,
          height: "low",
          people: { queen: { feeling: "evil" } },
          does: [act("queen", "nod")],
        }),
        see("park", "queen gran baker post", "full", {
          angle: 0,
          word: "40",
          does: [act("gran", "wave"), act("post", "wave", { at: 0.1 })],
        }),
        see("park", "baker", "full", { angle: 0, does: [act("baker", "run", { to: [-2, 1.6] })] }),
        see("park", "post", "medium", {
          angle: 20,
          people: { post: { holds: "ball", feeling: "happy" } },
          does: [act("post", "raise-arms")],
        }),
      ],
    ],
    [
      "narrator",
      "Nobody owns me.",
      [
        see("road", "ada gran post", "medium", {
          on: "ada",
          angle: 0,
          height: "low",
          people: { ada: { feeling: "suspicious" } },
          does: [act("ada", "shake-head")],
        }),
      ],
    ],
    [
      "ada",
      "I do not sit.",
      [
        see("park", "ada", "close", {
          angle: 10,
          word: "NO",
          people: { ada: { feeling: "angry" } },
          does: [act("ada", "nod")],
        }),
      ],
    ],
    [
      "narrator",
      "Little Rex | owned nobody either. | He kept half a biscuit | for somebody.",
      [
        see("road", "rex", "medium", {
          angle: 0,
          people: { rex: { feeling: "happy" } },
          does: [act("rex", "nod")],
        }),
        see("road", "rex ada", "full", {
          angle: 0,
          on: "ada",
          does: [act("rex", "look", { to: "ada" }), act("ada", "look", { to: "rex" })],
        }),
        see("road", "rex", "close", { angle: 15, word: "1/2", does: [act("rex", "nod")] }),
        see("road", "rex", "full", {
          angle: -15,
          does: [act("rex", "nod")],
          people: { rex: { feeling: "happy" } },
        }),
      ],
    ],
    [
      "narrator",
      "Then it was winter, | and strays | must find a home.",
      [
        see("road", "ada gran post", "full", {
          on: "ada",
          ...snow,
          angle: 10,
          sound: "whoosh-soft",
          people: { ada: { feeling: "scared" } },
          does: [act("ada", "shiver")],
        }),
        see("road", "ada gran post", "close", {
          on: "ada",
          ...snow,
          angle: -10,
          people: { ada: { feeling: "sad" } },
          does: [act("ada", "look", { to: "camera" })],
        }),
        see("road", "ada queen", "full", {
          ...snow,
          angle: 0,
          on: "ada",
          does: [act("queen", "stare"), act("ada", "turn", { to: "queen" })],
        }),
      ],
    ],
    [
      "narrator",
      "The queen wanted tricks. | I fell over.",
      [
        see("park", "queen ada", "full", {
          ...snow,
          angle: 0,
          does: [act("queen", "nod"), act("ada", "raise-arms")],
        }),
        see("park", "ada", "full", {
          ...snow,
          angle: 0,
          word: "0/10",
          hit: true,
          sound: "thud-soft",
          does: [act("ada", "fall")],
        }),
      ],
    ],
    [
      "narrator",
      "The cat | looked at the wall | for six hours.",
      [
        see("park", "cat", "medium", {
          ...snow,
          angle: 0,
          does: [act("cat", "blink"), act("cat", "nod")],
        }),
        see("park", "cat ada", "full", {
          ...snow,
          angle: 0,
          on: "ada",
          does: [act("ada", "wave")],
        }),
        see("park", "cat", "full", {
          ...snow,
          angle: 30,
          word: "6 HOURS",
          does: [act("cat", "look", { to: [-6, -6] }), act("cat", "blink", { at: 0.4 })],
        }),
      ],
    ],
    [
      "narrator",
      "The horse | wanted a ride. | On me.",
      [
        see("park", "horse gran baker", "medium", {
          on: "horse",
          ...snow,
          angle: 0,
          people: { horse: { feeling: "happy" } },
          does: [act("horse", "nod")],
        }),
        see("park", "ada horse", "full", {
          ...snow,
          angle: 0,
          on: "ada",
          does: [act("ada", "point", { to: "horse" }), act("horse", "jump")],
        }),
        see("park", "ada", "close", {
          ...snow,
          angle: 10,
          word: "???",
          people: { ada: { feeling: "surprised" } },
          does: [act("ada", "shake-head")],
        }),
      ],
    ],
    [
      "ada",
      "I do not sit.",
      [
        see("road", "ada gran post", "medium", {
          on: "ada",
          ...snow,
          angle: -10,
          height: "high",
          people: { ada: { feeling: "sad" } },
          does: [act("ada", "shiver")],
        }),
      ],
      0.5,
    ],
    [
      "narrator",
      "Then Rex came. | He put down | his half biscuit.",
      [
        see("road", "rex", "full", {
          ...snow,
          angle: 0,
          does: [act("rex", "walk", { to: [0.9, 2.2] })],
        }),
        see("road", "ada rex", "full", { ...snow, angle: 0, on: "rex", does: [act("rex", "nod")] }),
        see("road", "ada gran post", "close", {
          on: "ada",
          ...snow,
          angle: 10,
          word: "1/2",
          does: [
            act("ada", "feel", { feeling: "surprised" }),
            act("ada", "look", { to: "camera" }),
          ],
        }),
      ],
    ],
    [
      "narrator",
      "And he sat. | For me.",
      [
        see("road", "rex", "medium", {
          ...snow,
          angle: 0,
          move: "push",
          sound: "chime",
          does: [act("rex", "sit")],
        }),
        see("road", "ada gran post", "close", {
          on: "ada",
          ...snow,
          angle: -10,
          people: { ada: { feeling: "sad" } },
          does: [act("ada", "feel", { feeling: "happy" })],
        }),
      ],
      0.4,
    ],
    [
      "narrator",
      "So I sat too.",
      [
        see("road", "ada rex", "full", {
          ...snow,
          angle: 0,
          on: "ada",
          does: [act("ada", "sit"), act("rex", "sit")],
          people: { ada: { feeling: "happy" }, rex: { feeling: "happy" } },
        }),
      ],
    ],
    [
      "narrator",
      "Now nobody knows | who owns who.",
      [
        see("park", "ada rex", "full", {
          angle: 0,
          on: "ada",
          people: { ada: { feeling: "happy" } },
          does: [act("ada", "run", { to: [-1, 2] }), act("rex", "run", { to: [0.8, 2.4] })],
        }),
        see("park", "queen baker", "full", {
          angle: 0,
          word: "???",
          people: { queen: { feeling: "surprised" } },
          does: [act("queen", "sit"), act("baker", "point", { to: "queen" })],
        }),
      ],
    ],
    [
      "narrator",
      "Who would you | sit down for?",
      [
        see("park", "rex", "close", {
          angle: 0,
          people: { rex: { feeling: "happy", facing: "camera" } },
          does: [act("rex", "nod")],
        }),
        see("park", "ada", "close", {
          angle: 0,
          move: "push",
          people: { ada: { facing: "camera", feeling: "happy" } },
          does: [act("ada", "point", { to: "camera" })],
        }),
      ],
      0.7,
    ],
  ],
);
