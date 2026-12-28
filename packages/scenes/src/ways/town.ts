import type { Way } from "./index.ts";

export const town: Way = {
  about:
    "fast, for a funny or strange short story with one odd rule. The usual one: take it if nothing speaks for another",
  pace: {
    ...{ wordsAMinute: [185, 245], shot: [0.7, 1.5] },
    ...{ opening: 3, longest: 2, breath: 3 },
    ...{ face: { by: 1, high: 0.075 }, silence: 0.8 },
    ...{ together: 0.25, staying: 0.5, still: 0 },
  },
  text: `TOWN: a place with one odd rule, told fast. 35 to 45 seconds, 110 to 150 spoken words, 30 to 45 shots, 210 words a minute.

FIRST THE TURN. Before you write a word, decide:
- The rule: something odd that happens to bodies, things, or the weather when people do something ordinary. It can be SEEN in one second without sound. Not a feeling, and not a list of odd things.
- The turn: what was true all the time. It comes out of the rule and changes what an earlier picture meant.
- The plant: the small thing in that earlier picture. It is said in passing, as a joke or a habit, and nobody says that it matters.
Test: a viewer who hears the turn thinks of the plant at once, and did not before. If the friend could be saved by any trick, or by love, it is no turn.

THEN THE WORDS, all of them before any shot. About 18 sentences of 2 to 12 words. The hero tells it, as I.
1. The rule, as if it were normal: "At my school, if you yawn, you turn into furniture." Never "this is a story about", and not "in this town".
2. One small example with a number. Then a huge one, of somebody important.
3. The hero, for whom alone the rule is different.
4. The refrain: 1 to 4 words that the hero says aloud. It comes three times, and means something else the last time.
5. A friend with a name, and the plant.
6. The rule goes too far and takes something from the hero. From here on we know what they want.
7. Three tries, each odder than the last. After each the same short answer, such as "Nothing."
8. One breath, then the turn in at most 10 words. Do not explain it.
9. What is different now, shown by one thing that somebody does. The refrain. No lesson, no "we learned".
10. A question to the viewer that they can answer in a word or a number. It belongs to this rule: "Did you just yawn?"

EVERY SENTENCE MUST BE SOMETHING THAT CAN BE SEEN BEING DONE. Take each one and name who does which deed of the kit with which thing. If you cannot, write it again: "He was lonely" becomes "He set the table for two." Names and exact numbers, numbers as words. No "suddenly", no "little did I know", no sentence that says again what the last one said. Read it aloud: it must sound like a child who tells it to a friend, dry, never like an advertisement.

THEN THE PICTURES
- Cut the words into phrases of 2 to 5 words. Each phrase has one shot, which begins on its first word. A sentence runs on over its cuts. No shot is over 2 seconds, except the opening (up to 3) and the breath.
- Each picture shows what its phrase says, and then more of it than the words: a castle, and an owner as small as a cup. Somebody does something in every shot from its first moment, or something appears, grows, tips, or falls.
- Shot 1: one person, medium or close, face to us, with the rule happening to them. No empty place, no back, no dark picture.
- Two or three places. Stay in each for several shots, and come back. Every new shot has another size or an angle at least 30 degrees away. Two close shots in a row are rare.
- Every place has two or three people of its own, who do what the place is for and react. Let them stand behind the hero, 1.6 apart, at z 0 to 0.8 when the hero is at z 1.4. In a third of the shots at least two people are seen, with the camera "on" the one who counts.
- Sizes: medium is usual, full for bodies that do something funny, wide for a hard reversal, close for the few faces that matter. The camera is still or creeps. The speed comes from the cuts.
- Faces are calm most of the time. Large feelings only for the huge example, the turn, and the refrain. Each person has one feeling of their own, such as bored or proud.
- A refrain looks the same each time: the hero, from low, near. That makes it theirs.
- Small words on the picture, on the spoken word, in about one shot of four: "-1", "9:00", "???", "zzz", "nope". Give a sound its word, at most 10 letters, and never what the captions say already.
- hit: only on two or three moments.
- The breath: half a second in which nobody speaks, on the face of the hero, who sees it before we do. The music stops there.
- The last picture: the hero looks at us, close.

BEFORE YOU SHOW IT, count: words, shots, seconds. Then read only the first sentence and the last four. Would you send this to a friend? If not, the turn is weak: change the plant, not the pictures.`,
};
