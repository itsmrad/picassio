# The hidden system, in detail

**First version.** *Measured* numbers come from 33 full-size stills of 11 films, chapter lists, and credits. No moving film could be measured: **all lengths of shots are first values of ours** (start).

## The story
- Chapters of long films (measured, 6 films): 8 to 14, 84 to 159 s each, the first 56 to 130 s. Their order: the isolated place or the visible oddity → history → the problem → the rule behind it → who pays → the future.
- The title asks or claims one thing: "Why there are so many ...", "How the ... works".
- The words are half of the work. Every paragraph answers "and why is that?" once more.
- Footage of the real thing stays plain; only the drawings became richer over the years.

## Kinds of shot
| Shot | How it looks | Length (start) |
|---|---|---|
| The thing at work | wide, level camera, daylight, the object whole | 3–5 s |
| Old picture | in its own shape on dark, the colours of its time | 4–6 s, drifts by 3 % |
| **Globe or map** | a dark ground; the *land that matters is lit in true colours, all other land stays dark*; a line grows from city to city; each name in a small dark box with a light edge | 6–12 s: turn, stop, line grows, label |
| Blueprint | a dark ground in one colour, a thin frame or grid, grey solid or white line drawing, few words | 6–10 s |
| Ring or bar | dark ground in the family of the topic, two warm colours, a small drawing in each part | 6–8 s |
| The topic's own paper | the fact stands on an assembly sheet, a label, a ticket, a timetable | 5–8 s |
In 33 stills: 24 real things, 2 globes, 4 drawings or charts. **No number on a real picture, no captions, no zoom tricks.**

**How things move (start).** The globe turns 40 to 90 degrees in 1.8 s, `inOut`, and *stops* before anything is drawn on it. A line grows 0.8 to 1.4 s, `smooth`, its head a bright dot, and ends exactly on the word of the place; the label opens 0.1 s later in 0.2 s. A dotted line is a plan, a solid one exists. Near a place: the camera goes down in 1.2 s. Blueprint: each part flies 20 to 40 px into its place, 0.5 s, `out`, with its name; then the machine **runs** for at least 2 s, and the thing that travels through it is in the route's colour.
A footage cut falls on the first word of a clause. Between footage and drawing: hard cut, or the thing keeps its place and turns into its own drawing (0.6 s).

## Maps that are true
- Work out places from latitude and longitude: x = (lon + 180) / 360 * w; y = (90 - lat) / 180 * h. On a globe (three.js or by hand): x = cos lat * sin(lon - lon0), y = sin lat * cos lat0 - cos lat * sin lat0 * cos(lon - lon0); behind the globe when sin lat * sin lat0 + cos lat * cos lat0 * cos(lon - lon0) < 0.
- A route on a globe is a great circle, on a flat map a curve that bends towards the near pole.
- Coasts: rough outlines of 40 to 80 points only for land that you know well. Else a field of dots or a grid with names is honest and looks good. `graphic` `map` has real borders for a flat map.
- Borders that are disputed: leave them out, or ask.

## Grade
Measured in 21 stills, 0 to 255: black 24, middle 115, white 200, colour strength 0.30: *normal daylight*. Shadows a cool grey `#2d3134`, lights neutral. Drawings are the opposite: ground `#0f1a26` to `#171c2b`, one red.
| | Black (darkest tenth) | Middle | White (brightest tenth) | Colour |
|---|---|---|---|---|
| Real pictures | 20 to 28 | 110 to 120 | 200 to 215 | natural |
| Globe, blueprint (start) | 14 to 24 | 40 to 65 | 190 to 220: the lit land, labels, the line | one loud colour, the lit land in true ones |
Clips from many phones are brought to the *same brightness*, not to a look (start): `contrast 0.05, saturation -0.05`, then `brightness` for each until the middles match.

## Sound
Not measured. All start:
- Voice -14 LUFS, a soft electronic bed 18 to 20 dB below it, the same mood throughout, a new layer at the rule.
- **Effects: 12 to 18 a minute.** Real pictures keep their own sound, 12 dB under the voice: an engine, a hall, waves. A soft turn of the globe, a thin rising tone as long as the line grows, one tick for each label, a click for each blueprint part, the machine's own working noise while it runs.
- **Silence:** none planted, but the bed drops by 6 dB for the bill.

## Captions
None in the long films. In a tall film (start): `words_at_once` 4, `size` 0.034, `height` 0.62, white on a dark see-through box because grounds change from day to night, `highlight` "none". Map labels stand above 1000 from the top and never at the height of the captions.

## Plans
### 30 s, about 75 words
0–3 one odd real fact, the thing itself · 3–7 wider: "and there are 400 of them" · 7–15 globe or map: turn, stop, a line grows on each place name · 15–22 blueprint: the one rule that makes it work, two moving parts · 22–27 the thing again, now you see the rule in it · 27–30 the bill: one number, large, on dark.
### 60 s, about 155 words
0–4 the odd place · 4–10 how it was before, two old pictures or drawings · 10–22 globe: 3 places, 3 lines, each on its name · 22–24 a plain picture as a breath · 24–36 blueprint, built in 4 steps · 36–46 who pays: ring or bars, two values · 46–54 three pictures of 2.5 s: what it means for you · 54–60 the odd place; the last sentence turns the first.
### 10 minutes, about 1,550 words
| Time | Part | Pictures |
|---|---|---|
| 0:00–1:10 | one place, one odd thing, the question | 12 real, 1 globe |
| 1:10–2:40 | how it was before | old or drawn, 1 map with years |
| 2:40–4:20 | what broke it | real, the first chart |
| 4:20–6:20 | the rule: the machine in the middle | blueprint in 3 stages, 25 s each, real ones between |
| 6:20–8:00 | who wins, who pays | 2 charts |
| 8:00–9:20 | what comes next, two ways it may go | the globe again with new lines |
| 9:20–10:00 | the first place again and the bill | real, then one still |

## Limits here
Press and archive photos: no. Stock shows "a plane", not *that* plane. No satellite pictures inside a page. This style is worth only as much as its facts.
