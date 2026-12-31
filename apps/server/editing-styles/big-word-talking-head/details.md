# Big-word talking head, in detail

*Measured* numbers come from **one** whole reel of 39 s, so they are a good start and no law. *Start* means a first value of ours.

## The words
162 words in 39 s, one staircase: the problem ("You are not making as much ... as you want") → its cause → the cause of the cause → the rule → the objection ("Sure, you can ...") → the right version → the sum ("if you do the math") → small owner against big owner. No story and no greeting. The answer to the first sentence is complete only at 0:33: that keeps people.
Choose from what the user said; never put words into their mouth. If they said it in another order, order whole sentences, and keep each "not" and "if".

## Shot by shot
| s | Seen | Words in the picture | Said |
|---|---|---|---|
| 0–2.3 | front, chest up; a flash of colour on the first frame; the subject is seen before it is said | 1–4 words, up to 3 lines, across the chest | the problem |
| 2.3–4.4 | **full card**, words one after another, one drawn thing among them | 2 to 4 words a line | "because ..." |
| 4.4–5.4 | front, one hard step nearer | captions | the end of that sentence |
| 5.4–8.0 | front, back to the first size | captions | the next cause |
| 8.0–9.0 | darkened, the person small in a strip | two words | the turn |
| 9.0–11.0 | card with a small funny drawing; three quick changes, 0.5 s apart | one word | the noun |
| 11.0–13.0 | **from the side** | captions | "I can assure you ..." |
| 13.0–16.4 | front, no effect, **3.4 s** | captions | the rule |
| 16.4–21.0 | side; beside the person one drawn thing, then a second | thing + word | "Sure, you can ..." |
| 21.0–32.8 | front; nearer and back three times; the longest picture, **5.9 s** | captions | the right version |
| 32.8–35.2 | card: a small thing, then a large one of the same kind | few | small against big |
| 35.2–37.5 | front | captions | the last sentence |
| 37.5–39 | end card, only if the user has something to point to | | |

## Cutting (measured)
32 changes a minute; middle 1.7 s; one in ten under 0.54 s, one in ten over 2.6 s; longest 5.9 s. **Fast, slow, fast:** 8 changes in the first 11 s, 6 in the 12 s in the middle, 6 in the last 6 s. Hard cuts only.
- **Two angles are two voices:** front for the rule, side for the exception. With one camera only: for the exception use `scale` 1.25 and move the person to one side (`x` 0.4 or 0.6). Tell the user that a real second take would be better.
- A step nearer sits on the *stressed* word, not on the start of the sentence. Never two steps within 1 s. Steps of 8 to 15 %; more than 25 % turns a phone picture soft.
- After a cut inside one sentence, change the size too, or it looks like a fault.

## Eyes at the same height
Before a step the eyes are at height `e` of the picture (0 top, 1 bottom; read it from `look`), the clip has centre `y`. After a step from scale 1 to `s`, set `y` = e + (y - e) * s. With y 0.5, e 0.36, s 1.12: y = 0.517. The edge of the picture must stay outside: |y - 0.5| may be at most (s - 1) / 2, else the background shows.

## Cards
A fifth of the film. Ground one strong colour, words another, contrast at least 7 to 1. One thing, drawn, large. Words come one by one, each on its word, 0.1 s each, no slow fades. The thing does something in its 1 to 2 s: the gift opens, the pile falls. Last card: the same thing small, then so large that it is cut off by the edges.
**How, over the talk:**
1. Take the second of the noun from `read_transcript`.
2. `film_write` with one shot for each card: **no `line`**, because the person says it, and `seconds` as long as the card. In the page count from 0: the noun is said at 0.1.
3. `film_look`, `film_render`. The cards now stand after the talk, on the main track.
4. For each: `add_media` with its file, "over", `at` the second of the noun; then `arrange` delete the one after the talk.
If films cannot be made here: `text` with a large size and a `background`, or `graphic` with how "over".
No cut-out of the person exists in the chat: what should rain behind them rains on the card.

## Captions
Measured: 1 to 4 words, capitals, thick grotesque, white with a dark edge, up to 3 lines, 60 to 63 % down across the chest, a new group on every breath.
- Start: `captions` create, then style: `words_at_once` 3, `height` 0.6, `size` 0.055 to 0.065, `highlight` "color" or "pop" in this film's colour, a `font` with character that fits the person.
- **One word in each sentence is the large one**: the noun or the number. Let the highlight fall there, or set it with `text` at twice the size for its 0.4 s.
- Under a card its own words are the caption: keep the caption line of the card free, or let the card's words stand elsewhere.
- Never over the mouth, never over a hand that shows something.

## Grade
Read off one reel, rough: two strong colours in the whole film, both only on cards; the person dark in a dark room. Aims (start), 0 to 255:
| | Black (darkest tenth) | Middle | White (brightest tenth) | Colour |
|---|---|---|---|---|
| The person | 12 to 25 | 60 to 90, the face 140 to 180 | 215 to 235 | natural, a little warm |
| Cards | the ground at full strength | | letters 7 to 1 against it | two colours, no more |
The user's clip, to begin with: `contrast 0.15, saturation 0.05, temperature 0.05, vignette 0.2`. A bright room stays bright: then `contrast 0.12`, no vignette, and the cards take the darker tone. `look` at the skin beside the clip as it was: not orange, not grey.

## Sound
- Measured: 249 words a minute, only 4 pauses over 0.2 s in 39 s, the longest 0.36 s; no music. Do not speed the voice up to that: cut the pauses, at most `speed` 1.08. Deliver at -14 LUFS.
- `clean_voice` first when the room sounds hollow.
- **Effects (start): 8 to 12 a minute:** a short low hit when a card lands (each card), a small pop or a matching sound for the thing on it (coins, a lid, paper), a short rush of air on at most two steps nearer.
- **Silence:** the calm middle has no effect at all. That is what makes the next card loud.
- **Bed:** none, or a quiet beat 20 dB under the voice that also stops in the calm middle.

## Plans
### 30 s, about 90 words
0–2 the problem, front · 2–4 card: the noun · 4–7 front, nearer on the cause · 7–9 card, funny · 9–16 the rule: one picture of 4 s, no effect · 16–21 side: "Sure, you can ...", two things · 21–26 front, nearer twice: the right version · 26–28.5 card: small against big · 28.5–30 the last sentence, ends with its last word.
### 60 s, about 190 words
As above to 21 · 21–33 a true example of the user's, their own number drawn large · 33–38 the objection, side · 38–48 the sum, on one card that fills line by line · 48–56 small against big · 56–60 what to do today.
### 10 minutes: five steps of the staircase, 90 to 110 s each
| Time | Part |
|---|---|
| 0:00–0:40 | problem, promise, the five steps as a list on one card |
| 0:40–8:40 | five steps: rule (front, calm) → objection (side) → example (card, or the user's own picture) → one sentence to remember |
| 8:40–9:30 | the list again, now each with its number |
| 9:30–10:00 | what to do first |
8 to 12 changes a minute, captions small, only key words large, a list every 2 minutes.
