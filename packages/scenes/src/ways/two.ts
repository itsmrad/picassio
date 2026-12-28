import type { Way } from "./index.ts";

export const two: Way = {
  byCode: true,
  about:
    "two characters explain something in short lines, with a board between them: for how something works, why, or what it costs. Made with explain_by_two, not with scene",
  pace: {
    ...{ wordsAMinute: [145, 200], shot: [0.8, 4] },
    ...{ opening: 4, longest: 4.2, breath: 6 },
    ...{ face: { by: 1.5, high: 0.06 }, silence: 1 },
    ...{ together: 0.15, staying: 0.5, still: 99 },
  },
  text: `TWO: one knows it, one asks what the viewer would ask. 30 to 45 seconds, 90 to 125 spoken words (110 for 40 seconds). Write it, and send it with explain_by_two in ONE call. Code makes the place, the board, the shots, and the music. Do not use scene for it.

THE TWO want something from each other. One has just done the thing, or is about to, and is sure that it is harmless. The other knows better and is dry about it. They are friends. Give them names, and make them as unlike as can be: a fox and a bear, a grandmother and a robot, never two people in shirts.

THE WORDS, 11 to 16 lines, each 3 to 14 words, each by one of them
- Line 1 is the mistake or the claim, said proudly, and it is about the thing itself: "I only paid the minimum. I'm a genius." It has to raise the question of the viewer. No greeting, no "today we", no "great question".
- One example goes through all of it, with one round amount that is easy to keep in mind. Every number follows from the one before it. Work each one out, and say what you took for granted ("at three percent a month"). Never a number that you did not work out or that the user did not give.
- One step at a time: what happens first, what that does next, why it gets larger. A new word is said once and explained at once by a comparison from the kitchen or the street.
- The one who asks does not say "tell me more". They draw the wrong conclusion, and that is the joke: "So I owe less?" "You owe more. For the same shoes."
- At least three laughs come out of the subject itself.
- Before the end, what to do instead, in one sentence that can be done today.
- In the last line the one who asked says the idea in their own words, as a joke that goes back to line 1.
- The two do not speak alike: one in long proud sentences, one in short dry ones. Not every answer is as long as its question.

THE BOARD, new in 4 to 6 lines, is the picture of what is said at that moment
- {"big":"₹10,000","small":"the new shoes"} for one number. {"bars":[{"label":"now","value":10000},{"label":"1 year","value":14258}],"unit":"₹"} where something grows or is compared: the best one. {"list":["Pay all of it","On time"]} for what to do.
- title: 1 to 4 words. Each new board goes on from the last one: the same amount, one bar more.
- It stays until the next one. Never whole sentences.`,
};
