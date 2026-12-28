import type { Way } from "./index.ts";

export const quiet: Way = {
  about:
    "slow and close, for eerie or tender stories, and for a sad or slow one that the user tells, with few words and long looks",
  pace: {
    ...{ wordsAMinute: [60, 135], shot: [1.4, 3.8] },
    ...{ opening: 4, longest: 4.5, breath: 7 },
    ...{ face: { by: 1.5, high: 0.075 }, silence: 5 },
    ...{ together: 0.15, staying: 0.4, still: 2 },
  },
  text: `QUIET: an eerie or tender story, held by faces and silence. 25 to 40 seconds.

If the user told a story, it stays theirs: the same people, events, order, and end, and their best sentences. Skip what follows until THE WORDS, and take the seconds that it needs.
Otherwise it is another one than those this project has.

BEFORE ANY SHOT, decide
- One strange rule or fact that is true here.
- One person, what they want, and what they are bad at.
- A thing we can see that means something else at the end.
- The turn that makes the first belief wrong, and the last picture.

THE WORDS
- 35 to 60 spoken words in 30 seconds, 3 to 9 in a line. People speak to each other. A narrator says only what cannot be seen.
- The first line is a claim or an action, never a greeting: "This cake has eaten three bakers." By second 4 the viewer asks a question.
- Each answer brings a new problem. The turn in the last third answers the first question, and the end leaves one new one.

THE PICTURES
- The first picture shows a face or somebody in action, near and clear, never a back or an empty room. The strange thing is happening in it from the first frame.
- 30 seconds are 9 to 13 shots. Lengths differ: most 1.5 to 3.5 seconds, one held longer in near silence before the turn.
- At each cut change the size and the angle. Mix the camera: mostly still, sometimes a slow pan or a crash zoom, and close-ups of things, such as a handle, a lamp, or a bowl. A push only when somebody understands something.
- Each shot shows one thing, and somebody does something in it: first the eyes go there (look), then the body (point, reach, step back), and then another person reacts. Feelings change within a shot (feel).
- When somebody hears or sees something, do not hold on the thing: show it for a second, then the one who notices. Cut before nothing moves.
- Stay in one or two places. End on a picture that changes what we saw, close enough to read a face.`,
};
