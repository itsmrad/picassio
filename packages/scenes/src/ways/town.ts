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

AN EXAMPLE of the words. "|" is a cut.
In Little Wick, | you pay with height. One soup | costs one inch. The mayor | bought a castle. | Now he sleeps | in a teacup. Me? | I never buy anything. "Bonk." (my head, on the lamp) But Pia, my best friend, | pays for everyone. Every birthday | she brings me a present, | and every birthday | I bend down further. On Friday | a mouse told her | to move. I pulled her arms. | Nothing. I put her in the sun | like a tomato. | Nothing. I fed her ten soups. | They cost her | ten inches. "Bonk." Then I looked | at my presents. Every price tag | said the same word. | Pia. So I took them all back. And Pia grew, | and grew, | until something went... "Bonk," said Pia. What present of yours | would you give back?
This story is taken. Nothing of it may be in yours: no shrinking, no prices, no presents, no bump on the head.

WHY IT WORKS, and what yours needs. Decide these first, each in one short line:
- The rule: one ordinary deed, one odd thing that then happens to whoever does it. You see it without sound, and it is the same for everybody. One result, no swaps, no second rule. It follows what the user asked for. Think of five, leave out the first three, because everybody has those (floating, sleeping, growing hair), and take the one that looks funniest.
- The want: the rule takes something from the hero, here a friend, and the hero wants it back.
- The secret: one deed, which the friend does for the hero, seen twice. The first time it looks nice or silly: every birthday she brings me a present. The second time we see what it did by the rule: she paid for them with her height. The hero got something from it and never asked.
- The way out: the hero undoes that deed. Not luck, not love, not a dream, no new magic.
Say it in one sentence: "Every day (the deed). By the rule, that (what it did). So the hero (undoes it)." Each step must follow from the rule alone. If a child of eight asks why, begin again.

THEN THE WORDS, all of them before any shot, 20 to 24 sentences of 2 to 12 words, told by the hero as I:
1. The rule, whole, as if it were normal. 2. One small example with a number. 3. A huge one, of somebody important. 4. What I do instead, so that it never happens to me. 5. My refrain: 1 to 4 words, or a sound, that I say aloud while I do something. 6. A friend with a name. 7. The deed, as a joke. Nobody says yet what it does. 8. The rule takes the friend. 9 to 11. Three tries, each odder than the last, each with the same short answer. 12. The refrain, sad now. 13. I look at one thing that was there all the time. 14. What the deed did, in at most 10 words. 15. What I do. 16. What is different now. 17. The refrain, the same words, at a moment that turns them round, or from somebody else. Only the words. 18. A question to the viewer that names the odd thing: "What present of yours would you give back?"
Never "suddenly", "in this town", or "this is a story about". No lesson. Under 110 words, add to the huge example and the tries.

EVERY SENTENCE MUST BE SOMETHING THAT CAN BE SEEN BEING DONE. Name who does which deed of the kit with which thing. If you cannot, write it again: "He was lonely" becomes "He set the table for two." Names, and exact numbers as words. Dry, as a child tells it.

THEN THE PICTURES
- Each phrase of 2 to 5 words has one shot, which begins on its first word. No shot is over 2 seconds, except the opening (up to 3) and the breath.
- Each picture shows what its phrase says, and then more than the words. Somebody does something in every shot from its first moment, or something appears, grows, tips, or falls.
- Shot 1: one person, medium or close, face to us, with the rule happening to them. No empty place, no back.
- Two or three places. Stay for several shots, and come back. Every new shot has another size or an angle at least 30 degrees away.
- Every place has two or three people of its own, who do what the place is for and react. Let them stand behind the hero, 1.6 apart, at z 0 to 0.8 when the hero is at z 1.4. In a third of the shots at least two people are seen, with the camera "on" the one who counts.
- Sizes: medium is usual, full for bodies that do something funny, wide for a hard reversal, close for the few faces that matter. The camera is still or creeps.
- Faces are calm most of the time. Large feelings only for the huge example, the turn, and the refrain.
- A refrain looks the same each time: the hero, from low, near.
- Small words on the picture, on the spoken word, in about one shot of four: "-1", "9:00", "???", "nope". Give a sound its word, never one that the captions say already.
- The breath: half a second in which nobody speaks, on the face of the hero, who sees it before we do. No music there. The last picture: the hero looks at us, close.

BEFORE YOU SHOW IT, read it once as somebody who knows nothing. Do they know after each sentence who does what, and why?`,
};
