# Stakes ladder, in detail

*Measured* numbers come from **one** whole film of 16 minutes, made for a very large audience with many cameras. Take its order, not its size. *Start* means a first value of ours.

## The story
- **First sentence = the whole film** (3.3 s): all the things stand behind the speaker, so nothing has to be believed.
- **3–12 s:** the top of the ladder, its number large *in the scene*.
- **12–20 s:** what will happen, one deed for each verb: **four words, four proofs.**
- **20.5 s:** already step 1.
- **A step** (the first: 41 s): number in the picture → whose it is → the deal is done in the picture → *something goes wrong* → a large end → the next number.
- **Look ahead** at 1:45: one second of the best moment from much later.
- **Between two steps:** the old number is crossed out, the new one waits; or a list of all numbers slides in at the edge.

## The first minute
| s | Seen | Said |
|---|---|---|
| 0–3.3 | the speaker walks towards us, everything behind; the camera goes back | the promise |
| 3.3–8.2 | the things, one after another, a whip of the camera between each | how much it is together |
| 8.2–11.7 | the largest; a flash; its number lights up on the wall | the top of the ladder |
| 11.7–16.6 | three proofs, 1.2 to 2.2 s | three verbs |
| 16.6–20.5 | the fourth, the best: near, over fields, small in the sky | the fourth verb |
| 20.5–24.5 | whip; the smallest thing from above, its number, an arrow | "Starting with this ..." |
| 24.5–33.8 | the owner, named; 6 cuts between faces; the deal | why it is so cheap |
| 33.8–45 | work on it, four people | "let's get it started" |
| 45–50 | something goes wrong, a caption for the shout | |
| 50–54.4 | from the air to the place of the end; laughing faces | |
| 54.4–60 | the large end: from below, from far, dust | |

## Cutting (measured)
34 changes a minute over the whole film; middle 1.5 s; one in ten under 0.8 s, one in ten over 3 s; longest 9 s. By minute: 36, 33, 30, 38, 37, 42, 33, 40, 36, 29, 29, 38, 34, 39, 31, 25: **flat as a table.** Such films have become slower since, so start from 20 to 25. No black, no fade.
Four kinds of cut: (1) a word → its picture; (2) a deed → a face, within 2 s; (3) wide → near, so one always knows where; (4) a whip into a new step.
**The whip, made here:** `transitions` `slideLeft`, 0.15 to 0.2 s, only between steps.

## Finding it in the user's footage
1. `transcribe`, `read_transcript`: numbers said aloud, shouts, laughter, "oh no".
2. `look` at 6 moments of each clip. Write down: thing, deed, face, wide view, end.
3. For each step take: 1 picture of the thing (1.5 s), 1 sentence, the deed in 2 or 3 pieces cut on the movement, 1 face, the result.
4. A step without a face: ask for one, or take the voice from off the picture.
5. A deed that takes long: `speed` 2 to 6 for the middle, the real speed for its last second.

## The number in the picture
Corner number: `text`, top left, clear of 230 px from the top in a tall film, the same place in the whole film, size 0.05 to 0.06, on a small ground of its own. It changes on the word. In the scene (over the thing, beside it): only on a still shot, because nothing here follows a moving camera. An arrow with one word: a drawn picture on the green ground `#00b140`, taken away with `remove_color`, 1 to 2 s.
The list: all steps under each other, the done ones pale and crossed out, the next one in the marking colour, the last one hidden ("?") until the middle of the film.

## Grade
Measured over the whole film, 0 to 255:
| | Black (darkest tenth) | Middle | White (brightest tenth) | Colour |
|---|---|---|---|---|
| Whole film | 50 | 115 | 182 | strong: warm sand, blue sky, one red |
Bright, middle of the day, wide lens, each person in one clear colour. Clips (start): `brightness 0.05, contrast 0.15, saturation 0.2, temperature 0.05`. **First bring clips from different phones together:** look at one picture of each beside the others, and give the dark ones `brightness` 0.05 to 0.2 until the faces are equally bright. Never a dark, brown, or grey step in this style. A night step gets a light place in it, or `brightness 0.15, contrast 0.1`.

## Sound
- The film measured is 7 LU louder than usual, range 5.2 LU; deliver at -14 all the same. 172 words a minute.
- **The real sound first:** the splash, the crack, the shout. Raise it by 3 to 6 dB at the deed and let nobody talk over it.
- **Effects (start): 18 to 25 a minute:** a short rush of air at each new step, a ring or a till when the number changes, a small pop for an arrow or a word, a low hit on the large deed, a riser of 1.5 to 3 s before it.
- **Bed:** quick and bright, another piece at each larger step, 16 dB under speech and up by 6 dB where nobody speaks.
- **Silence:** the music stops one beat before each large deed; before the last one for 1 to 3 s, wind and breath only.

## Captions
Measured: only what is loud, hard to hear, or funny: 3 to 6 words, white capitals, heavy, slanted, low. Start: `captions` create, then keep only those lines, or write them with `text`: `size` 0.045 to 0.055, `animate` "pop", 0.8 to 1.5 s, `place` low but above the phone buttons. A tall reel for people without sound may have captions all the way: then `words_at_once` 3, `size` 0.045, and the funny ones 1.4 times as large. Own letters, own colour; the number of the ladder in the same typeface.

## Plans
### 30 s, about 75 words
0–2.5 all things in one picture, the promise · 2.5–5 three proofs, 0.8 s each · 5–10 step 1: number, deed, face · 10–15 step 2 · 15–18 look ahead, 0.7 s of the last; the ladder · 18–26 step 3, the large one: wide, near, face, wide · 26–30 result, last word, out.
### 60 s, about 160 words
0–3 promise · 3–9 four proofs · 9–19 step 1, goes a little wrong · 19–29 step 2, another deed · 29–31 the ladder · 31–42 step 3 · 42–44 look ahead · 44–57 the last step, for the first time 3 s of rest *before* the deed · 57–60 result.
### 10 minutes
| Time | Part |
|---|---|
| 0:00–0:20 | promise, top of the ladder, a proof for each verb |
| 0:20–1:20 | step 1, small and funny, ends large |
| 1:20–2:50 | step 2; a rule or a bet begins |
| 2:50–4:30 | step 3; look ahead at 3:30 |
| 4:30–6:15 | step 4; something breaks, the plan changes |
| 6:15–7:45 | step 5; the one who doubted must do it |
| 7:45–9:35 | the largest step: 40 s of getting ready, then the deed from every side |
| 9:35–10:00 | the bet is paid, one sentence, out |

## Small ladders that work
Street food from 10 to 10,000 rupees; a drawing in 1 minute, 1 hour, 1 day; the first day to day 30; easy to impossible. The steps must differ in what *happens*, not only in the number.

## Limits here
The event must be filmed: nothing here makes it. With little footage: 15 changes a minute, longer faces, and never the same picture twice.
