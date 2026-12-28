import type { Way } from "./index.ts";

const SHAPES = [
  "THE EXCEPTION",
  "THE WRONG WINNER",
  "THE FIRST DAY",
  "WE KNOW, THE HERO DOES NOT",
  "THE SNOWBALL",
];

export const town: Way = {
  shapes: SHAPES,
  about:
    "fast, for a funny, strange, or warm story, and for one that the user tells. The usual one",
  pace: {
    ...{ wordsAMinute: [185, 245], shot: [0.7, 1.5] },
    ...{ opening: 3, longest: 2, held: 3, breath: 3 },
    ...{ face: { by: 1, high: 0.075 }, silence: 1.3 },
    ...{ together: 0.25, staying: 0.5, still: 0, news: [1.5, 2.5] },
  },
  text: `TOWN: an odd place, told fast. 35 to 45 seconds, 110 to 150 spoken words, 30 to 45 shots, 210 words a minute.

IF THE USER TOLD A STORY, it stays theirs. The same people, events, order, and end, and their best sentences word for word. Shorten, cut it into phrases, and find the pictures. Add no event, person, rule, joke that changes what happened, or lesson. Skip the shapes, and add the last line only if theirs is not an end.

ELSE CHOOSE A SHAPE, the one that the request asks for, and say in one line why. Never the people or the place of a story that this project has, unless the user wants the next part of it.
- THE EXCEPTION. Everybody keeps one odd rule, except me. Three people keep it, each sillier. I break it and get away with it, until the day when it matters. Turn: what they laughed at is what the town needs, or it sends me the bill. Last picture: all of them do it my way, and I alone keep the old rule.
- THE WRONG WINNER. A contest, one prize. I get ready in a way that looks stupid, with an exact number, and I tell nobody why. The perfect one is far ahead, and I get a nickname. Then one ordinary thing comes, which nobody thought of. Turn: the perfect way breaks because it is perfect, and we see why mine does not. Nobody explains it. Last picture: the prize in the wrong hands.
- THE FIRST DAY. A new job with one order: never do this. Three customers, each odder, and each leaves something small behind. Turn: the small things belong together and show what this job is. Last picture: I give the same order to the next new one, with the face my boss had.
- WE KNOW, THE HERO DOES NOT. By second 4 we see the secret: who somebody is, or what a thing does. The hero gets three signs, each nearer, and explains each one wrongly and proudly. Turn: the hero finds out, and it is kinder or worse than we thought. Last picture: the hero keeps it from somebody else.
- THE SNOWBALL. One small deed for a small reason. It makes the next one happen, and that the next: other people each time, twice as big, with numbers, until the whole town is in it. Turn: it arrives at the door of the one who began. Last picture: everybody, and in the middle the small first thing.

FOR EACH SHAPE, write these lines before the first sentence:
- The shape that each story of this project has, if there are any. Then yours, which is none of the last four, and why.
- The odd fact, which can be seen without sound. Think of five that grow out of the request and leave out the first three, because everybody has those.
- What the hero wants, and what it costs.
- The chain, in four steps joined by "so" and "but", never "and then". If a child asks why, begin again.
Names, jobs, places, and animals come from the request, or are new and fit its country. None from this text. No mayor, no baker, no best friend who gets ill, no three cures: those have been told.

THE WORDS, before any shot: 18 to 24 sentences of 2 to 12 words, in the language and letters of the user, as people talk there. Count them: over 150, take sentences out. For another length: 3.5 words and 1 shot a second. A story of the user takes the time it needs.
- The first is the odd fact, as if it were normal, or the hero in the middle of a deed. No greeting, no "this is a story about".
- Numbers and names instead of "many" and "somebody". Write numbers as words.
- Somebody else than the narrator says one or two short lines.
- Every sentence can be seen being done. "He was lonely" becomes "He set the table for two."
- Words that come back must mean something else the second time.
- No lesson, and nobody explains the turn.

THE LAST LINE is a question that a stranger answers in five words from their own life. Take what the hero did, forget the odd fact, and ask for a thing, a person, or a deed that they remember.
Good: "What did you break and never admit?" "Who still has your best jacket?" "What did your grandmother always hide?"
Bad: "Would you break this rule?" (yes or no) "How many hats would you wear?" (nobody has lived that) "What would you do in this town?" (work, not a memory)

THEN THE PICTURES
- Each phrase of 2 to 5 words has one shot, which begins on its first word. None is over 2 seconds, except the opening and up to three of 2 to 3, for a joke, a loss, or the breath: half a second without words or music before the turn, on the face that sees it first.
- Something new every 1.5 seconds in the first 6, and every 2.5 after that: a cut, a deed, a word. The first surprise comes at 7 to 12 seconds.
- Shot 1: medium, a face to us, and the odd fact is happening to them from the first frame, at 0: they shrink while they pay. No card, no greeting, no empty place, nobody who waits.
- Two or three places, each with two or three people of its own who do what it is for. Stay for several shots, and come back.
- Show what the phrase says, then more: larger, more of them, or somebody who does not care.
- Faces are calm. Large feelings only for the turn and one other moment.
- Small words on the picture in one shot of four: a number, a date, a sound, or what somebody thinks. Never a word that is spoken there.

TWO IN THE PICTURE. For each phrase ask: who does it, who gets it, who watches? At least two of them are seen in half of the shots. One person alone in the middle, who talks, is the last choice.
- Find the deed that goes between them: give, take, throw and catch, push, pull, hug, hit, pour, carry. "She kept me a seat" is: she pushes a chair to me.
- With nobody else there, a thing answers: they dig it out, eat it, climb it, write on it, trip over it, hide behind it.
- One exchange, three shots: both from the side, 1.6 apart and facing each other, size full or place; then "over" the shoulder of the giver, on the face of the one who gets it; then whoever watches, or a "glimpse" of the thing.
- Whoever speaks is seen "over" the shoulder of the listener.
- The hand has to touch inside the shot. Give the deed "for":0.8 and the longest phrase.
- place shows where we are and how many. medium is usual for two.
- Nobody looks like anybody else: outfits of jobs, a letter as the "sign" of the hero, the "head" of an animal if the story has one.
- One effect at the touch: earth, splash, sparks, a word such as "-1", or a sign such as "DAY 12".

BEFORE YOU SHOW IT, read it as somebody who scrolls and knows nothing. Is it clear who does what, and why? Would you stop?`,
};
