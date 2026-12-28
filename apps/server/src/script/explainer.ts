import type { Guide } from "./index.ts";

export const explainer: Guide = {
  about: "answers one question: why, how, or what something is",
  limits: { pace: [140, 180], sentence: 18, opening: 14, shown: 6, numbers: "known" },
  openings: [
    "the moment in which the viewer has met it, with a thing and a deed: you cut the onion, and nothing happens yet",
    "the strange result, bare, as if it were normal",
    "the question itself, in six words or fewer, as a child would ask it",
    "the wrong answer that most people really give, and that it is wrong",
    "something the viewer can do right now, which shows it",
  ],
  text: `EXPLAINER: one question, answered so well that the viewer can tell it to somebody at dinner. 30 to 60 seconds, as short as the answer allows.

FIRST, for yourself: the answer in one sentence with "because". Of several reasons take the one that surprises. Then one picture from daily life that carries all of it (a queue, a leaking bucket), the same from start to end.

BUILD
1. The opening. By second 5 the question is clear.
2. The answer in three or four steps, a new one every 5 to 8 seconds. Each follows from the last with so, but, or because. If two can change places, one is not needed.
3. Something the viewer can notice or try, which shows that it is true.
4. Back to the first sentence, which now looks different. One short sentence that is true word for word, also inside your picture. Stop.

SENTENCES: 4 to 16 words, one thought each, short and long in turn. In each, something does something that can be drawn: "Your ear sends the alarm twice", not "a complex process takes place". One technical word at most, after we saw what it does. As to a clever friend of twelve.

TRUE: what is well known in the field. Where researchers argue, say "probably" once. A number, year, or study only if you are sure of it.

ON THE PICTURE two to four labels: the question, the technical word, a number. Not the sentences.

Bad end: "So next time you chop an onion, you'll know!" Good end: "It isn't mean. It thinks you're a worm."

LAST TEST: could the viewer now answer a child who asks "but why?" once more?`,
};
