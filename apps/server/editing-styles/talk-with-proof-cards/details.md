# Talk with proof cards, in detail

*Measured* numbers come from one whole wide film of 18 minutes, one wide piece of 3 minutes, and two whole tall pieces of 162 and 179 s. *Start* means a first value of ours.

## Two forms (measured)
| | Wide, long | Tall, short |
|---|---|---|
| Changes a minute | 21 and 22 | 3 and 8 |
| Middle length | 1.0 and 1.6 s | 13.8 s |
| Longest | 54 s and 11 s | 73 s and 57 s |
| Movement comes from | cuts, documents, maps, flashes of light | cards that change *over* one unbroken talk |

## The tall form, first 60 s
| s | Seen |
|---|---|
| 0–3.5 | the person at arm's length, already talking; a title of two lines, each in its own colour, on the chest |
| 4–13 | headline cards at chest height; each new one lands **on top of** the last, a little turned: 4 papers in 9 s |
| 14–16 | only the person |
| 17–23 | one headline, 7 s, the marker runs |
| 24–37 | **13 s only the person** |
| 38–47 | a card with a chart: dots fill, the number jumps from the old to the new one; a tag "#1" at the top right; a small note in another colour: "exact number not decided yet" |
| 48–51 | the person |
| 52–60 | a card: one bar splits in two; a small note |
No cut before 13 s. Not a single hard zoom.

## The wide form
- **0:00–1:00 the whole accusation in short**, with the best pictures: what is planned, what it does to *you*, who gains, how hurried it is. The person comes 6 times, about 20 s together; 3 headlines, 1 chart, 1 map.
- **1:00–2:00 the term itself**, plain: a dictionary card, a map, one place as example.
- **Then numbered questions**, "#1", "#2" in a corner tag that stays as long as its part.
- **Then time:** years on one line that comes back.
- **Rhythm:** the person says the claim (4 to 8 s) → proof (4 to 10 s) → the person says what it means.
- Changes in each minute of the 18 (measured): 35, 26, 33, 27, 15, 11, 9, 19, 6, 11, 12, 14, 21, 19, 26, 33, 14, 43. **Fast to open, calm where the argument is hard, fast at the end.**
- Between things: hard cut; a burn of warm light, 0.3 to 0.5 s, only when *topic or time* changes; a soft focus of 0.3 s from the person to a card.

## Kinds of card
| Card | How | Stays |
|---|---|---|
| Headline | paper; the name of the paper, headline, date, author; then **one** sentence larger; the marker runs over it with the voice | 4–6 s |
| Law or document | the page dim behind, its text set new in clear letters; the marker on 3 to 6 words at a time, two or three times | 6–12 s |
| Dictionary | the word, its syllables, the meaning; key words marked | 4 s |
| Shares | dots or seats that fill, the number large in the middle; "?" in the accent for what is unknown | 4–6 s |
| Line of time | one small chart above each year; the line grows to the right | 8–12 s, returns |
| Map | country, then borders, then the one place in the accent | 6–10 s |
| One bar that splits | the two parts drift apart, each gets its number | 5–8 s |
| Objection | another paper, another side of the picture, same size and care | 4–6 s |

**The source stands small at the bottom right of every card**: the paper, the date. Small means 45 px here, or nobody can read it on a phone.
**How a card lands (start):** from 60 px below and turned by 3 degrees more than it will lie, 0.28 s, `over`; its shadow gets shorter; the card below is pushed by 6 px. It lies turned by 1 to 4 degrees, each the other way. It leaves by falling out below in 0.2 s, or stays in the pile.
**The marker:** a translucent block behind the letters with uneven ends, `scaleX` 0 to 1 from the left, from the first marked word to the last.

## Cards over the talk, step by step
1. `read_transcript` for the second of each word on which a card lands.
2. `film_write` with one shot for each run of cards that belong together (a pile is **one** shot): **no `line`**, because the person speaks; `seconds` as long as the run; the same shape as the video. In the page count from 0.
3. The page has one flat ground that is in no card, `#00b140`, and the cards stand on it with hard edges and **no shadow that is half see-through**: a shadow turns green. Draw the thickness of the paper as a darker, solid edge.
4. `film_look`, `film_render`: the shots stand after the talk. For each: `add_media` with its file, "over", `at` its second; `change_clips` with `remove_color` {"color": "#00b140"}; `arrange` delete the one after the talk.
5. `look` at each: is the face free, is a green line left? Then raise `amount` a little.

If films cannot be made here: `graphic` (`quote`, `bars`, `number`, `map`, `timeline`) with how "over", ground "none" and one theme.

## Grade
Measured, wide film: middle 81 of 255. Three layers that never mix: the person's room; the paper, with its marker and one dark accent; old material on black. Aims (start), 0 to 255:
| | Black (darkest tenth) | Middle | White (brightest tenth) | Colour |
|---|---|---|---|---|
| The person, tall | 20 to 35 | 100 to 130, the face 150 to 185 | 225 to 240 | natural |
| The person, wide | 12 to 20 | 70 to 90 | 200 to 220 | a little cool, the face warm |
| Paper | ink 25 to 40 | 215 to 228 | 235 | under 10 %, the marker is the only loud thing |
The person's clip (start): `brightness 0.02, contrast 0.12, temperature -0.03`. The paper is never brighter than the brightest place of the room, or it looks pasted on. Another room behind the person needs a green screen (`remove_color`) or the cut-out in the editor, which the chat cannot use. Without them leave the real room: it is honest.

## Sound
- Measured: wide -14.4 LUFS, range 4.3 LU; tall -16.5 LUFS, no music. Deliver at -14.
- **Effects (start): 6 to 10 a minute, tall:** a sheet of paper that lands for each card, a pen for each marker (as long as it runs, very soft), a tick when the number stands. Wide: 12 to 16, with a rush of warm air on each change of topic.
- **Bed:** tall none: the room is the bed. Wide: low and dark, 20 dB under the voice, out for the objection.
- **Silence:** after the largest number 0.6 s with nothing, the person looking at us.

## Captions
Measured: none in the tall pieces and none in the wide ones. For viewers without sound (start): small, whole phrases of 4 to 6 words, `size` 0.032, `highlight` "none", one quiet typeface. **Cards and captions never share a place:** cards 55 to 75 % down means captions at 0.5 on the chest while no card is there, or cards higher and captions at 0.62. Choose one of the two for the whole film. The title at the start: two short lines, 3 to 4 s, each in its own colour.

## Plans
### 30 s tall, about 85 words
0–3 the person, title on the chest · 3–9 two headline cards, the second lands on the first · 9–14 only the person: what it means · 14–22 a chart fills, the number jumps, a note on what is uncertain · 22–30 only the person, last sentence to "you". **At most one cut.**
### 60 s tall, about 170 words
0–3 title · 3–12 three cards pile up · 12–18 the person · 18–28 "#1" chart · 28–34 the person · 34–44 "#2" one bar splits · 44–50 the strongest objection as a card · 50–60 the person.
### 10 minutes wide, about 1,600 words
| Time | Part | Changes a minute |
|---|---|---|
| 0:00–1:00 | the accusation in short: the person 6 times, 3 headlines, 1 map, 1 chart | 30 |
| 1:00–2:00 | the term: dictionary, map, one example | 25 |
| 2:00–4:00 | "#1": the document itself, marker, the line of time begins | 15 |
| 4:00–6:00 | "#2": numbers, the hard thinking, the person up to 20 s | 8 |
| 6:00–7:20 | the other side: their best argument, its source | 10 |
| 7:20–8:50 | the line of time complete: what is coming | 20 |
| 8:50–10:00 | what it means for you; the first pictures again | 28 |

## Care
A claim about a real person needs a source that the user gave. Old film and press photos belong to others: leave them out or draw.
