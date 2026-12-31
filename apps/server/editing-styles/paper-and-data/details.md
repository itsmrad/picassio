# Paper and data, in detail

*Measured* numbers come from three whole films: a tall one of 53 s, a wide one of 6 minutes, and one of 95 s with actors. *Start* means a first value of ours.

## How it goes
- **The opening is a deed.** Somebody cuts a globe open with a knife: "If I want to turn this into a flat map, I have to cut it open." Or eight views of the thing in 6 s. Never "have you ever wondered".
- **30 to 45 s of struggle with the thing in a long film, then the rule:** "And that right there is the problem of everybody who makes maps."
- Then: proof by a name from history (4 s) → the term on a strip → the thing again, now with the rule → the best-known example → *what is wrong with it* → why it was made so (a good reason!) → the other answer, also wrong → what we use today.
- **Every number gets a neighbour:** "as big as four football fields", "as much as 80,000 homes", "the whole of Sweden". Work it out and round it honestly: "about", "nearly".
- The end: no right answer, only a purpose. Or the cause in one sentence.

## The first minute with a real thing
| s | Seen | Cuts |
|---|---|---|
| 0–4.3 | hands blow it up and turn it | 5 |
| 4.3–9.1 | the thing before a plain cloth: the promise | 1 |
| 9.1–16.6 | the knife, from above, from the side, near | **9, of 0.5 to 1.3 s** |
| 16.6–28.3 | pulling, kneeling, pressing | 7 |
| 28.3–42.5 | more of it, slower | 1.2 to 1.7 s each |
| 42.5 | a white sheet falls over the picture | |
| 43–46 | a name from history: an oval, formulas write themselves around it, the name on a strip | |
| 46–54 | an old example; back to the torn thing | |
| 54–56.6 | the thing, a strip with **one word**, thin rings around it | |
| 56.6–60 | a paper tube is put over the thing: "Imagine ..." | |
Then lines grow from the real thing to the paper, and the paper is unrolled: **from thing to drawing without a break.** One map then stays almost 3 minutes and only *changes*.

## A whole tall film, 53 s
0–6.6 eight views of the thing (0.3, 0.3, 0.3, 1.2, 1.9, 0.9, 0.6, 0.6 s) under **one label that never moves** · 6.7–15.3 paper: the thing drawn at an angle on a base in the loud colour; its neighbour drops onto it; then many small ones rain down, and the number is circled by hand · 15.3–21.5 a map with dots, goes near to one place · 22–39.5 **one chart for 17 s**: 2 % grows, an arrow, 4 %; then a mark for the neighbour beside it; the camera creeps in; the source below · 40–42.7 hands mark a printed page · 43–48.6 three cut labels are laid on a sheet · 48.7–53 the end.

## Cutting (measured)
| | tall | wide | with actors |
|---|---|---|---|
| Changes a minute | 17 | 19 | 38 |
| Middle; one in ten under / over | 0.9; 0.25 / 5.9 s | 1.4; 0.4 / 6.8 s | 1.1; 0.4 / 2.6 s |
| Longest | 24.5 s | 33.5 s | 7.4 s |
By minute in the wide one: 37, 16, 5, 9, 33, 14. **Fast hands, slow drawing.** With the hands, cuts run *through* the sentence, on the movement; in the drawn part they come with the sentence.
Changes: a sheet that falls or slides (0.3 s); a round window that opens on the detail; a slanted wipe between two versions of one drawing; A becomes B (0.8 to 1.2 s). No crossfade.

## Without filmed hands
Draw the thing and *do something to it* in the page: cut the drawn globe along a line, let it gape; pour, tear, unroll, stack, weigh. For the fast opening use one shot with 3 to 5 views of the same thing (from above, near, from the side), 0.5 to 1.2 s each, shown and hidden at their second: the same figure from `shared`, another place of the camera.

## How it is drawn
- **Paper:** a little grey or warm, not white; faint fibres and dirt by `film.paint` with `noise` at 2 to 4 %, still, not moving. Things lie *on* it: a soft short shadow to one side, 6 to 14 px.
- **At an angle:** the thing seen from above at an angle, with a top, a lit side, and a dark side, on a base in the loud colour. A neighbour is drawn to the same scale and falls beside or onto it: 0.35 s, `in`, then a small bounce and dust.
- **Three ways to compare:** two at the same size with a thin line and two heads; one laid over the other; the same dots on both, so that the error shows without a word.
- **Marks:** ring, arrow, underline: `svg.createDrawable`, 0.4 to 0.6 s, a line of uneven width that overshoots its start by a few degrees.
- **Words:** a strip of paper with a term or a name (book italics); heads in small capitals, wide; for the turn one boxed line in which a single word is heavy. A strip slides in along its own length in 0.25 s and stays.
- **Chart:** 1 series, 2 or 3 bars. A bar grows in 0.8 s, `out`; its number counts with it and stands. The next bar only when it is spoken of; the first one stays, paler. Source: 45 px, below. Scales begin at 0.
- **Camera on the long drawing:** creeps in by 5 to 8 % in 10 s, or slides to the place that is spoken of, 0.8 s, `smooth`.

## Colour (measured, 0 to 255)
Middle brightness 216 (tall) and 158 (wide); colour strength nearly none. Ink near black but warm. The loud colour covers less than a tenth of the picture and must reach 3 to 1 against the paper: a light yellow only as a *surface* under dark ink, never as letters.
The user's clips (start): `brightness 0.03, contrast 0.05`.

## Sound
-15.6 to -15.9 LUFS measured, 147 to 153 words a minute; deliver at -14. `paper` when a sheet falls or a strip slides in, `tick` when a number stands, `page-turn` at a change of part. Light music that stops at "and that is the problem".

## Plans
### 30 s, about 75 words
0–3 the thing, and something is done to it, three quick views · 3–6 it goes wrong: "and that is the problem" · 6–8 a sheet falls, one word on a strip · 8–18 one drawing: the size, then its neighbour falls beside it · 18–25 the same drawing changes: before → after · 25–30 the thing again, one sentence.
### 60 s, about 150 words
0–10 the deed · 10–14 the rule · 14–24 drawing 1 with its neighbour · 24–30 who found it, or why it was made so · 30–47 **one chart for 17 s**: value, value, neighbour · 47–54 three causes as labels laid on paper · 54–60 back to the thing.
### 10 minutes, about 1,500 words
| Time | Part | Changes a minute |
|---|---|---|
| 0:00–0:45 | a deed with the thing, the rule | 35 |
| 0:45–2:00 | how it really works: thing → drawing | 15 |
| 2:00–4:00 | the best-known example and its error: one drawing that stays | 6 |
| 4:00–5:15 | why it was made so; a person from history | 15 |
| 5:15–7:00 | the other answer, also with an error; the same dots on both | 8 |
| 7:00–8:40 | what it does to us today: hands, places, people | 30 |
| 8:40–10:00 | no right answer, only a purpose; the thing as it lies there now | 12 |

## Limits here
No photos inside a page: they are their own clips. Press photos, paintings, and satellite pictures belong to others: draw. A drawn map must be right: simple outlines that you are sure of, or none.
