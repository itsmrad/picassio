# Type-storm trailer, in detail

*Measured* numbers come from **one** whole trailer of 94 s, so look for the method, not for the look: such trailers are made anew each time. *Start* means a first value of ours.

## The words
338 words in 94 s: 0–9 a belief, two myths, "that is not true" → 9–18 promise: "there is one key thing", three comparisons → 18–28 who that is: three nouns and one result → 28–47 the calm part: how one is taught to live → 47–62 the shock number and its cause → 62–82 what must change → 82–94 the first point of the talk, and it stops on "Number one."
How to find them: read the whole transcript. Mark (a) half sentences that contradict what everybody believes, (b) numbers, (c) short reactions such as "wow", (d) places where the guest begins a list. (d) is the end.

## Shot by shot
| s | Seen | Said |
|---|---|---|
| 0–1.5 | the guest; two lines of text; **a box runs over the spoken word** | half a sentence |
| 1.5–2.8 | a plane pushes in from the right, large words in two weights | the noun |
| 2.8–5.1 | two halves: the person / a ground that turns white, black, accent; a column of words | first myth |
| 5.1–8.3 | light ground: two drawn things from the sentence | second myth |
| 8.3–8.8 | one line over the whole picture | "That is not true" |
| 8.8–10.5 | the other person listens; words step down like stairs | "there is one key thing" |
| 10.5–13.8 | three comparisons, the box each time | "than any ..., than any ..." |
| 13.8–15.2 | a word in other letters that breaks up | the third one |
| 15.2–18.5 | the key words, made of what they mean | the promise |
| 18.5–24.7 | the name in capitals, the person black and white; tilted planes, three shapes | who |
| 24.7–28.5 | two heavy lines on a moving ground | the result |
| 28.5–34.5 | the face black and white, large; a column of text beside it | why they say it |
| 34.5–36 | **one word as wide as the picture**, in the accent | the noun |
| 36–41.5 | drawings in one line, one for each noun | how all others live |
| **42–47** | **rest: the plain picture, small captions** | a whole sentence |
| 47–49.5 | a number counts up | the number |
| 49.5–55.5 | a room built of tilted text; then the cause, its last word huge | the cause |
| 56–60 | flat black shapes, one for each noun, small captions | three examples |

## Cutting (measured)
Middle 1.1 s; one in ten under 0.38 s, one in ten over 2 s; longest 5.1 s. 6 of 10 changes fall on the start of a half sentence, the others **inside** it, on the noun ("over these | money myths").
Between things the **plane is the cut**: it pushes in and carries the next picture. Or the word stays while the ground changes. Or two frames as a negative. Plain hard cuts are for the rest.

## Text has four jobs, never two at once
| Job | How |
|---|---|
| Read along | two lines, a box runs from word to word |
| Hammer | one word as wide as the picture, 0.5 to 1.5 s, arrives in 0.1 s |
| Act | the word looks like what it says: stairs that go down, a crack in "broken", letters that are poor, heavy, or lost, a number that counts |
| Rest | small and plain |

Two typefaces in one line: a heavy grotesque and a thin or a book one, the key word 2 to 4 times as large. Shapes: flat outlines, one shape for one noun, 0.5 to 1.5 s. The person turns black and white exactly when the *person* is the subject, not the topic.

## How, in Picassio
1. `transcribe`, `read_transcript`, choose, `cut` keep, `arrange` into the new order. Read the project again: all seconds are new now.
2. Decide for each half sentence: **face** (the clip), **page** (a film shot over the clip, the voice goes on), or **face and page** (below).
3. Pages: `film_write` with one shot for each run of pages that follow each other without the face; no `line`; `seconds` = the run; in the page count from 0, with the words' seconds from the transcript minus the start of the run. A plane that pushes in belongs to the start of a run.
4. `film_render` puts them after the talk. `add_media` "over" at their second, then `arrange` delete the ones after the talk.
5. **Text beside or over the face:** the same, on a flat ground `#00b140` that is taken away with `change_clips` `remove_color`; hard edges, no half see-through things.
6. Two halves: move the face with `x` 0.25 or 0.75, `scale` so that it fills its half, and let the page cover the other half.
Words *behind* the head need the cut-out, which the chat does not have.

## Grade
Black, white, one accent, two guest colours at most. Aims (start; not measured), 0 to 255:
| | Black (darkest tenth) | Middle | White (brightest tenth) | Colour |
|---|---|---|---|---|
| The face | 8 to 18 | 45 to 70, the lit side of the face 150 to 180 | 200 to 225 | low, skin warm |
| Black and white moment | 5 to 12 | 60 to 80 | 235 | none |
| Pages | black `#0a0a0a` or white `#f4f2ee`, nothing between | | | the accent at full strength on one word or one plane |
The face (start): `brightness -0.08, contrast 0.25, saturation -0.15, vignette 0.35, grain 0.05`; black and white `saturation -1, contrast 0.4`. A room that was lit brightly: `brightness -0.15`, and check that the eyes can still be seen.

## Sound
- Measured: a range of 8.4 LU, twice that of other styles. Deliver at -14 LUFS and keep that range: the rest lies 6 to 8 LU under the storm.
- **Silences are planted** (measured): 0.72 s before the turn, 0.72 s before the last part, 0.46 s after a strong word; elsewhere 0.2 to 0.3 s. In them *everything* stops, the music too.
- **Effects (start): 25 to 35 a minute in the storm, none in the rest:** a rush of air for each plane, 0.2 s, loudest when it stands; a low hit under each hammer word, at most one in 4 s; the sound of the thing for each acting word (keys, a till, glass); a counter that ticks quicker and quicker; a riser of 2 to 3 s into the silence.
- **Bed:** tense, climbs in three steps (belief, promise, number), out at each silence. Two or three pieces of the same tune with a hole between them.

## Captions
In the storm the pages *are* the words: no captions there, or everything is written twice. In the rest (measured): plain and small, one line, white, no box. Start: `captions` create, delete those that lie under pages, then style: `words_at_once` 5, `size` 0.03, `height` 0.62, `highlight` "none".
**Read along**, the first of the four jobs, is drawn in the page, not made with `captions`: two lines, a box in the accent behind the spoken word, moving on in 0.06 s.

## Plans
### 30 s, about 95 words
0–3 the hardest half sentence, read along · 3–6 a plane pushes in, second myth · 6–7 "Not true.", whole picture · 7–12 promise, three comparisons, 1.3 s each · 12–12.7 **silence** · 12.7–17 who: the name, black and white, three nouns as shapes · 17–21 rest, small captions · 21–25 the number counts · 25–29 "The first thing is ..." · 29–30 cut; the name of the talk.
### 60 s, about 200 words
0–9 belief, myth, myth, "not true" · 9–17 promise · 17–25 who · 25–33 how everybody lives, drawings · 33–39 rest · 39–46 the number and its cause · 46–54 hammer words and shapes, the fastest part: a change each 0.8 s · 54–60 silence, "Number one ...", out.
### 10 minutes
This storm wears out after 90 s. Make a best-of: 0:00–1:15 the trailer; then five answers of 90 s each in the *rest* form (plain picture, small captions, 6 to 10 changes a minute), each opened by one hammer word of 2 s and one drawn picture; 9:00–10:00 the answer that the trailer held back.

## Limits here
Film clips of crowds, brands, banknotes: draw something of your own. Less than 30 s of recording gives a teaser with one storm and one rest, no more.
