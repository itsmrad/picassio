import { act, see, tell } from "./tell.ts";

const cushion = "#7a3f8f";

/** The school where whoever yawns turns into furniture. A friend's habit is the turn. */
export const yawn = tell(
  "A weird school story please, something with a crazy rule",
  {
    title: "The school where nobody may yawn",
    cast: {
      dot: {
        kind: "person",
        size: 0.85,
        hair: "short",
        hairColour: "#1f1a1a",
        outfit: "shirt",
        top: "#3fae5a",
        trim: "#f6e6bd",
        skin: "#8d5a3b",
        extras: ["backpack"],
      },
      milo: {
        kind: "person",
        size: 0.85,
        hair: "curls",
        hairColour: "#c9762b",
        outfit: "shirt",
        top: "#ef7f2f",
        skin: "#f3c09a",
        extras: ["freckles"],
      },
      head: {
        kind: "person",
        size: 1.05,
        hair: "sides",
        hairColour: "#5a5a60",
        beard: "moustache",
        outfit: "suit",
        top: cushion,
      },
      cook: {
        kind: "person",
        size: 1,
        hair: "bun",
        outfit: "apron",
        top: "#e9e2d0",
        skin: "#c98a5c",
      },
      ann: {
        kind: "person",
        size: 0.8,
        hair: "braids",
        hairColour: "#e8c25a",
        outfit: "dress",
        top: "#4a8fd0",
      },
      ben: {
        kind: "person",
        size: 0.8,
        hair: "spikes",
        outfit: "shirt",
        top: "#d84a4a",
        skin: "#6a4630",
      },
    },
    places: {
      class: {
        from: "classroom",
        props: [
          { prop: "stool", id: "stool", at: [1.5, 0, 0.6] },
          { prop: "blackboard", id: "board", at: [-0.6, 0, -2.85], text: "NO YAWNING" },
          { prop: "lamp", id: "lamp", at: [-1.6, 0, 0.4], size: 0.85 },
        ],
        people: {
          dot: { at: [0, 1.6], facing: 0 },
          milo: { at: [-1.7, 1.8], facing: 10 },
          ann: { at: [1.8, 1.6], facing: -10 },
          ben: { at: [2.3, -0.6], facing: -10 },
          head: { at: [-0.4, -1], facing: 0 },
        },
      },
      hall: {
        ...{
          inside: true,
          ground: "wood",
          wall: "plaster",
          wallColour: "#7fb0a8",
          mood: "cosy",
          room: [11, 5, 12],
        },
        props: [
          { prop: "sofa", id: "sofa", at: [0, 0, -0.8], colour: cushion },
          { prop: "table", id: "table", at: [3.4, 0, -0.8] },
          { prop: "bowl", at: [3.4, 1.1, -0.6] },
          { prop: "lamp", id: "lamp", at: [-1.7, 0, 0.4], size: 0.85 },
          { prop: "clock", at: [-2.6, 0.4, -2.85] },
          { prop: "picture", at: [1.6, 0, -2.85] },
        ],
        people: {
          dot: { at: [0.2, 1.7], facing: -20 },
          ann: { at: [-0.8, -0.7], up: 0, pose: "sit", facing: 0 },
          ben: { at: [0.9, -0.7], up: 0, pose: "sit", facing: 0 },
          head: { at: [0, 1.4], facing: 0 },
          cook: { at: [3.3, 1], facing: 0 },
          milo: { at: [-1.6, 1.4], facing: 20 },
        },
      },
    },
    score: {
      tempo: 126,
      parts: [
        {
          shot: "s1a",
          play: ["pluck", "bass", "marimba"],
          chords: "Am F C E",
          tune: "A4 C5 E5 - D5 C5 B4 -",
        },
        { shot: "s13a", play: ["box"], tune: "A4 - - C5 - - E5 -" },
        {
          shot: "s16a",
          play: ["marimba", "pluck", "bass"],
          chords: "C G F G",
          tune: "E5 G5 C6 G5 A5 G5 E5 -",
        },
      ],
    },
  },
  [
    [
      "narrator",
      "At my school, | if you yawn, | you turn into furniture.",
      [
        see("class", "dot ann", "medium", {
          angle: 5,
          on: "dot",
          does: [act("dot", "look", { to: "ann" })],
        }),
        see("class", "ann ben", "close", {
          on: "ann",
          angle: 0,
          people: { ann: { feeling: "sleepy" } },
          does: [act("ann", "raise-arms")],
        }),
        see("class", "ann dot", "full", {
          angle: 0,
          word: "POOF",
          people: { ann: { at: [1.5, 1.8] } },
          does: [
            act("ann", "vanish"),
            act("stool", "appear", { at: 0.2 }),
            act("dot", "feel", { feeling: "surprised", at: 0.3 }),
          ],
        }),
      ],
    ],
    [
      "narrator",
      "One small yawn, | one stool.",
      [
        see("class", "ben", "medium", {
          angle: -15,
          people: { ben: { feeling: "sleepy" } },
          does: [act("ben", "vanish", { at: 0.4 })],
        }),
        see("class", "dot", "full", {
          angle: 15,
          word: "1",
          does: [act("stool", "jump"), act("dot", "point", { to: "stool" })],
        }),
      ],
    ],
    [
      "narrator",
      "The headmaster | yawned for ten seconds. | Now we sit on him.",
      [
        see("hall", "head", "medium", { angle: 0, height: "low", does: [act("head", "nod")] }),
        see("hall", "head", "close", {
          angle: 10,
          word: "10 s",
          people: { head: { feeling: "sleepy" } },
          does: [act("head", "raise-arms")],
        }),
        see("hall", "ann ben", "full", {
          angle: 0,
          people: { ann: { feeling: "happy" }, ben: { feeling: "happy" } },
          does: [act("sofa", "shake"), act("ben", "laugh")],
        }),
      ],
    ],
    [
      "narrator",
      "And we eat on the cook.",
      [
        see("hall", "ben", "medium", {
          angle: 0,
          people: {
            ben: { at: [3.4, 0.9], pose: "stand", facing: 0, holds: "bowl", feeling: "happy" },
          },
          does: [act("table", "shake"), act("ben", "nod")],
        }),
      ],
    ],
    [
      "narrator",
      "I cannot yawn. | I never could.",
      [
        see("class", "dot", "close", { angle: -10, does: [act("dot", "shake-head")] }),
        see("class", "dot milo ann", "full", {
          angle: 0,
          does: [act("dot", "shrug"), act("milo", "clap")],
          people: { milo: { feeling: "happy" } },
        }),
      ],
    ],
    [
      "dot",
      "Wide awake!",
      [
        see("class", "dot", "medium", {
          angle: 0,
          height: "low",
          word: "WIDE AWAKE",
          people: { dot: { feeling: "happy" } },
          does: [act("dot", "raise-arms")],
        }),
      ],
    ],
    [
      "narrator",
      "My friend Milo | blinks twice | before every joke.",
      [
        see("class", "milo", "medium", {
          angle: 0,
          people: { milo: { feeling: "happy" } },
          does: [act("milo", "wave")],
        }),
        see("class", "milo", "close", {
          angle: -20,
          word: "BLINK BLINK",
          does: [act("milo", "blink", { at: 0.1 }), act("milo", "blink", { at: 0.35 })],
        }),
        see("class", "milo dot", "medium", {
          angle: 5,
          people: { dot: { at: [0.1, 1.8], feeling: "happy" } },
          does: [act("dot", "laugh"), act("milo", "point", { to: "dot" })],
        }),
      ],
    ],
    [
      "narrator",
      "On Friday, | in maths, | it got him.",
      [
        see("class", "head", "medium", { angle: 5, does: [act("head", "point", { to: "board" })] }),
        see("class", "milo", "close", {
          angle: 15,
          people: { milo: { feeling: "sleepy" } },
          does: [act("milo", "shake-head")],
        }),
        see("class", "milo dot", "full", {
          angle: 0,
          people: { milo: { at: [-1.6, 1.8], feeling: "sleepy" } },
          does: [act("milo", "raise-arms"), act("dot", "run", { to: "milo" })],
        }),
      ],
    ],
    [
      "narrator",
      "Poof. | A lamp.",
      [
        see("class", "dot", "close", {
          angle: -20,
          word: "POOF",
          hit: true,
          people: { dot: { feeling: "scared" } },
        }),
        see("class", "dot ben ann", "full", {
          on: ["dot", "lamp"],
          angle: 0,
          people: { dot: { at: [0.4, 1.4], facing: -25 } },
          does: [act("lamp", "appear"), act("dot", "feel", { feeling: "sad", at: 0.2 })],
        }),
      ],
    ],
    [
      "narrator",
      "I tickled him. | Nothing. | I told him it was Saturday. | Nothing.",
      [
        see("hall", "dot", "medium", {
          angle: 20,
          people: { dot: { at: [-0.2, 1.4], facing: "lamp", feeling: "happy" } },
          does: [act("dot", "reach", { to: "lamp" })],
        }),
        see("hall", "", "medium", {
          on: "lamp",
          angle: 0,
          word: "...",
          does: [act("lamp", "shake")],
        }),
        see("hall", "dot ben ann cook", "close", {
          on: "dot",
          angle: -10,
          people: { dot: { feeling: "happy" } },
          does: [act("dot", "clap")],
        }),
        see("hall", "dot ben", "full", {
          on: "dot",
          angle: 10,
          word: "...",
          does: [act("dot", "feel", { feeling: "sad" })],
        }),
      ],
    ],
    [
      "narrator",
      "I rang the bell. | Nine stools fell over. | Not him.",
      [
        see("class", "dot", "medium", {
          angle: 15,
          sound: "bell",
          word: "RIIING",
          does: [act("dot", "wave")],
        }),
        see("class", "dot ben", "wide", {
          on: "dot",
          angle: 0,
          height: "high",
          does: [act("stool", "tip"), act("dot", "raise-arms")],
        }),
        see("class", "", "close", { on: "lamp", angle: 10, does: [act("lamp", "shake")] }),
      ],
    ],
    [
      "dot",
      "Wide awake.",
      [
        see("hall", "dot ben ann cook", "medium", {
          on: "dot",
          angle: 0,
          height: "high",
          mood: "moonlight",
          people: { dot: { feeling: "sad" } },
          does: [act("dot", "sit")],
        }),
      ],
    ],
    [
      "narrator",
      "Then, at midnight, | the lamp blinked.",
      [
        see("hall", "dot ben ann cook", "full", {
          on: "dot",
          angle: -15,
          mood: "moonlight",
          move: "push",
          people: { dot: { feeling: "sad" } },
          does: [act("dot", "look", { to: "lamp", at: 0.4 })],
        }),
        see("hall", "", "medium", {
          on: "lamp",
          angle: 5,
          mood: "moonlight",
          does: [act("lamp", "flicker", { for: 0.5 })],
        }),
      ],
    ],
    [
      "narrator",
      "Twice.",
      [
        see("hall", "dot ben ann cook", "close", {
          on: "dot",
          angle: 15,
          mood: "moonlight",
          move: "push",
          word: "x2",
          people: { dot: { feeling: "surprised" } },
        }),
      ],
      0.7,
    ],
    [
      "narrator",
      "So I waited | for the joke.",
      [
        see("hall", "dot", "medium", {
          angle: -20,
          mood: "moonlight",
          people: { dot: { feeling: "surprised", facing: "lamp" } },
          does: [act("lamp", "jump")],
        }),
        see("hall", "", "close", {
          on: "lamp",
          angle: -10,
          mood: "moonlight",
          word: "psst",
          does: [act("lamp", "shake"), act("lamp", "jump", { at: 0.3 })],
        }),
      ],
    ],
    [
      "narrator",
      "I laughed so hard | that the sofa laughed too.",
      [
        see("hall", "dot ben ann cook", "close", {
          on: "dot",
          angle: 10,
          word: "HA!",
          people: { dot: { feeling: "happy" } },
          does: [act("dot", "laugh")],
        }),
        see("hall", "dot cook", "wide", {
          on: "dot",
          angle: 0,
          word: "HA HA HA",
          people: { dot: { feeling: "happy", at: [2, 1.4] } },
          does: [
            act("sofa", "jump"),
            act("sofa", "shake", { at: 0.6 }),
            act("lamp", "jump", { at: 0.4 }),
            act("dot", "laugh"),
          ],
        }),
      ],
    ],
    [
      "narrator",
      "And everyone came back, | with us still sitting on them.",
      [
        see("hall", "milo dot", "medium", {
          angle: 0,
          sound: "chime",
          people: { milo: { at: [-1.5, 1.6], feeling: "happy" }, dot: { feeling: "happy" } },
          does: [act("milo", "appear"), act("dot", "raise-arms", { at: 0.2 })],
        }),
        see("hall", "head ben", "full", {
          angle: 0,
          on: "head",
          people: {
            head: { at: [-0.8, 0.9], pose: "crouch", feeling: "angry" },
            ben: { at: [1, 0.9], pose: "stand", feeling: "surprised" },
          },
          does: [act("ben", "shrug"), act("head", "shake-head")],
        }),
      ],
    ],
    [
      "narrator",
      "Now be honest. | Did you just yawn?",
      [
        see("class", "milo dot", "medium", {
          angle: 0,
          people: { milo: { at: [-1.6, 1.6] } },
          does: [act("dot", "point", { to: "camera" })],
        }),
        see("class", "dot", "close", {
          angle: 0,
          move: "push",
          people: { dot: { facing: "camera", feeling: "suspicious" } },
          does: [act("dot", "point", { to: "camera" })],
        }),
      ],
      0.7,
    ],
  ],
);
