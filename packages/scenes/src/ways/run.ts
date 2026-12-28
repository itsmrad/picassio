import type { Way } from "./index.ts";

export const run: Way = {
  byCode: true,
  about:
    "a story told by somebody who runs over an endless course of obstacles: for a confession, a story from the internet, or when the user asks for parkour or gameplay behind a story. Made with story_over_run, not with scene",
  pace: {
    ...{ wordsAMinute: [145, 185], shot: [0.9, 7] },
    ...{ opening: 6, longest: 4.5, breath: 6 },
    ...{ face: { by: 9, high: 0 }, silence: 1 },
    ...{ together: 0, staying: 0, still: 99 },
  },
  text: `RUN: a story told over endless movement. 45 to 55 seconds, 120 to 150 spoken words. Write it, and send it with story_over_run in ONE call. Code makes the course, the shots, the post at the start, and the music. Do not use scene for it.

THE STORY is told by "I", as somebody tells a friend something that they still cannot believe. If the user gave it, it stays theirs: the same people, facts, and end. Of what they left out, fill in only small ordinary things that must have been so (what I saw, what was said), never a new event that changes the story.
- Line 1 is the whole strange fact in one sentence of 8 to 18 words, the most dramatic one, also when it happened in the middle. It stands on the post. No greeting, no "so".
- Then how it began, in order, one small fact after the other. Each line gives an answer and opens a question: "so", "but", never "and then".
- Exact things instead of feelings: a name, a number of days, what was in the bowl, the words that somebody said.
- Something new every two sentences: a fact, a find, a sentence that somebody said, word for word.
- The largest surprise comes in the last third, and the line before it is short.
- The last line is the smallest and driest, or a question that people answer in the comments. No lesson, no "follow for more".
- Sentences of 4 to 12 words. Words of every day, in the language and letters of the user. Numbers as words.

THE LINES, 9 to 14 of them, one or two sentences each
- "shows" brings in those whom the words speak of, at the moment when they are said: a cat "runs" along, the neighbour "stands" beside the course with a bowl and waves. Use it in more than half of the lines, or the picture has nothing to do with the story.
- "feeling" shows the face of the runner. In three or four lines, where it changes.
- cast: everybody in "shows", with clear colours: an animal for a cat or a dog, a person for people.`,
};
