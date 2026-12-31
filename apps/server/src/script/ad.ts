import type { Guide } from "./index.ts";

const HANDS = "what the maker does with their hands, if the user or a picture tells it";
const PRICE = "the price";
const DETAIL = "the one detail";

export const ad: Guide = {
  about: "sells something: a product, a shop, an app, a service, an event",
  limits: { pace: [90, 170], sentence: 14, opening: 11, shown: 6, numbers: "given", claims: true },
  openings: [
    "the moment in which somebody needs it, one deed",
    "the thing already doing what it does",
    HANDS,
    PRICE,
    "a small question that the right person answers in their head at once, about one exact thing: is the back door locked?",
  ],
  points: {
    price: PRICE,
    next: "what to do next",
    others: ["the promise", DETAIL],
    opened: { [HANDS]: DETAIL, [PRICE]: PRICE },
  },
  text: `AD: one thing, one promise, the price, what to do next. 20 seconds are 35 to 50 spoken words, or 4 to 6 short texts if nobody speaks.

FIRST A LIST of what the user wrote and what one sees in their pictures. Nothing else may be claimed: not the material, the smell, the hours, the delivery, who loves it, or that it is the best. What is missing you name in your answer, and the user can add it.

WHAT IT HAS. Two ads for the same thing are two different films, so the order is drawn by lot and stands below. Only the price always comes before what to do next.
- What is sold, clear by second 3. Not "looking for", "tired of", "introducing".
- One promise: what somebody has, a minute after buying it, that they did not have before. Once. What does not serve it goes.
- The one detail that only this one has, and that is a reason to want it: what one does with it, or how it was made. What everybody sees anyway, such as a white label, is no sentence.
- The price, alone, without excuse.
- What to do next: one step that begins with a verb, the way that the user named, in words that fit only this thing. If they named none: writing to one who makes or teaches, coming to a place, and for an app or a shop only its name. Ask the user for the real way in your answer.

SOUND: the maker who shows it to a friend. "I" for one person, "we" for several. 2 to 12 words, things and deeds. Put another product into the sentence: if it still works, write a new one. The name comes early on the picture, and once in the voice.

ON THE PICTURE: name, price, and the way to buy, each when it is said. The way to buy stays for the last 3 seconds.

Bad: "Our premium bikes elevate your commute!" Good: "This one stood in a shed for eleven years. Yesterday I rode it to work." (if the user told that)

LAST TEST: could the user say each sentence to a customer who then asks "really"?`,
};
