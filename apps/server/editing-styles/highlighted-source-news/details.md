# Highlighted source news, in detail

*Measured* numbers come from three whole reels of 52 to 65 s. *Start* means a good first value, not measured.

## The words
- **First sentence = the whole news**, 9 to 13 words, no greeting: "[Thing] now has its own [surprise]". Not "you will not believe".
- **Never begin with the source's name and date:** they stand on the page from the first picture; the voice begins with the news. If the text must be read word for word, the name and date take 2 s at most, and the first drawing already does what the news says.
- **The last 3 s still change:** the open question, the shape that turns once more, or the person. Never the full text with all of it marked, standing.
- A drawing of an earlier time has its year in the picture. A size that the source does not give is drawn small and careful, or as a plain sign.
- **Seconds 3 to 6: a comparison or a limit.** "It is like X, except that ..." / "But how do you teach a ... to ...?"
- Each sentence raises the stake; the largest claim comes last, and it has a source too.
- Order in all three: claim with the person → where it is written → how it was, or why it is hard → 2 or 3 steps → the number → "What this means is" → the person with an open question or a warning.
- 156 to 220 words a minute (measured). Without a voice, captions must be read: then 75 to 85 words for 30 s.
- **How much of the person?** 0 to 1 s and the last 2 s when there is much to read; up to five short moments when there is little.

## One reel, shot by shot (65 s, much to read)
| s | Seen | Moves | Said |
|---|---|---|---|
| 0–1.0 | upper half: a table of numbers on white; lower half: the person; where they meet one large word at a time | a grey line runs down the rows, one row turns to the accent with new numbers | the first three words |
| 1.0–3.4 | the other ground: the post or paper, full width | slides up and gets lighter; then the bar runs through one phrase, letters in the opposite tone | the news |
| 3.4–5.3 | a name: a small line above a huge one | comes out of grey, the large word grows | who |
| 5.3–7.1 | the table of the first second again | a row lights up | what it does |
| 7.1–9.1 | the thing itself in the middle of a dark ground | soft push | how |
| 9.1–11.8 | three lines, one after another, each stepped to the right | each rises, is typed | who asked for it, and what they asked |
| 11.8–16.7 | upper half: the paper, the bar over two sentences; lower half: a chart that draws itself with counting numbers | both at the same time, **4.9 s** | "First, ..." |
| 16.7–18.4 | a sketch: grey lines of a page, scanned | lines fill | it found the problem |
| 18.4–20 | a circle with a dot that runs round and round | loop | "stuck in loops" |
| 20–22 | the circle fills, an arrow leaves it, dots fall into a new circle | **the same circle becomes the next idea** | what it did |
| 22–26.2 | the paper; all but one paragraph dims to a tenth; bar on the small number, then on the result | dim, bar, bar | the two numbers |
| 26.2–28.7 | two bars: before in black, after in the accent; the number counts up | grows 0.8 s, then still | from ... to ... |
| 28.7–35.7 | next paragraph with the bar, then a small moving picture of the failure | loop | "Second, ..." |
| 35.7–41.4 | the paper, dimmed, bar over two lines, **5.7 s** | | the repair |
| 41.4–45.1 | the same small picture, dark now, and it works; it leaves a line behind | | the second result |
| 45.1–47.4 | what somebody else wrote about it, bar on the name | | "They call it ..." |
| 47.4–56.3 | the first pictures again | slow push | "What this means is ..." |
| 56.3–60 | three quick pictures, 1 to 2 s each | | three verbs |
| 60–65 | the name in the dark, then the person, full screen | | the open question |

**When there is nothing to read** (measured in another reel): show the real place, machine, and people from the user's clips, 1.3 to 5 s each; pictures in a rounded square on black; two halves. **When the source is a crowd:** posts pile up as cards, 0.3 s apart, until the picture is full; then dark and one large line; or a wall of names scrolls, stops, goes soft, and the *number* is lifted out of it in a frame.

## Cutting (measured)
28 and 33 hard changes a minute. Middle 1.7 to 1.8 s; the shortest tenth under 0.2 to 0.7 s; the longest tenth over 2.9 to 3.8 s; the longest 4 to 9 s, and it is always one that is read. The beat is even: no fast start, no slow middle. 9 of 10 cuts fall on the first word of a sentence or half sentence.
Changes: hard cut most; a slide up of 0.2 to 0.3 s for posts; *the old thing becomes the new thing* two or three times in a reel. No flashes, no spins, hard zooms next to none.

## How each thing is drawn
| Thing | How | Times |
|---|---|---|
| Source page | full width with a margin of 70 to 90 px, text 46 to 60 px in the letters of a paper, a post, or a letter; above it who wrote it, where, and when. Never a site's logo or its look | slides up 60 px in 0.25 s, `out` |
| The bar | a block behind the words, `scaleX` from 0 to 1, origin left; for each line its own; letters turn to the opposite tone where the bar has passed | starts on the first marked word, ends on the last; 0.35 to 1.2 s a line, `linear` |
| Dim the rest | opacity to 0.1–0.3 | 0.25 s, just before the bar |
| Large words | one at a time, in the same place, a heavy grotesque; or one line in which a single word stands in another typeface | each on its word, no fade |
| Two bars, before and after | only two; the old one grey or black, the new one in the accent, number above | 0.8 s, `out`, then still for at least 1.2 s |
| Counter | digits of equal width, up to the exact number of the source | 0.6 to 0.8 s |
| One shape for one idea | circle = loop, arrow = direction, gate = ban, scale = choice. It returns later, changed. No icons, no clip art | drawn in 0.5 s |
| Pile of cards | 8 to 14, each turned by 1 to 4 degrees | 0.3 s apart, faster at the end |

A page can show a source and a drawing at the same time: source above the middle, drawing below it but above the captions (tall: all of it between 200 and 1030 from the top).

## Grade
Measured in the reels, 0 to 255: one is a white page (middle 217), one near black (ground `#0f1113`). A film is *one of the two* for most of its time.
| | Black (darkest tenth) | Middle | White (brightest tenth) | Colour |
|---|---|---|---|---|
| Light film (start) | 25 to 40: ink, never grey | 205 to 220 | 240 to 250: paper, not pure white | one accent on under 5 % |
| Dark film (start) | 12 to 20 | 30 to 55 | 225 to 240: the letters | the same |
The ink on the paper at least 10 to 1, dimmed text about 2 to 1, the letters in the bar 7 to 1. The accent marks only **the better number** or the bar. Behind a person one flat strong colour and plain clothes; their clip (start): `brightness 0.03, contrast 0.1, saturation 0.1`.

## Sound
- Level: -13 to -18 LUFS measured, range 2.7 to 5.5 LU. Deliver at -14.
- **Bed:** a quiet, even pulse from the first second to the last word, 9 to 11 dB under the voice as measured; when it is a full tune, 18 dB under.
- **Effects (start): 14 to 18 a minute, 7 to 9 in 30 s**, all small: paper or a short slide when a source comes; a soft pen stroke as long as the bar runs, on the bars that carry a claim; a tick when a number lands; one low hit on the largest number. Never two within 0.4 s, none on a plain cut.
- **Silence:** the bed stops for 0.3 to 0.5 s once, right before the largest claim or before the last question.
- In the user's own talk shorten pauses to 0.2 s with `clean_up_speech`.

## Captions
Measured: 1 to 3 words, white, small, in a black rounded box, always at one height. Here 0.6 of the height, because phone buttons cover what is lower.
- `captions` style: `words_at_once` 3, `size` 0.035 to 0.04, `height` 0.6, look `box`, with the box and the letters in this film's two tones and its quiet typeface.
- The source is the main text, so captions are the quiet one: no accent colour, no movement. **Where the voice reads the very words that the bar marks, the source is the caption: delete the captions of that sentence**, or everything stands there twice. They stay where the voice says something in its own words.

## Plans
### 30 s, about 75 to 95 words
0–1.5 proof moving, person below or none, one large word at a time · 1.5–5 the source, bar on one phrase · 5–8 "like X, except ...", as one shape · 8–14 second place in the source, bar, the rest dim · 14–19 the number: two bars or a counter · 19–24 the shape changes into what it means · 24–27 a second source, one phrase; if there is none, the first one again · 27–30 one open question.
### 60 s, about 170 to 200 words
0–2 as above · 2–6 source · 6–10 comparison · 10–18 "First": source 3 s, drawing 2.5 s, result 2.5 s · 18–27 the number with its sentence · 27–38 "Second": the same three beats on the other ground · 38–44 the size: cards pile up, then one line · 44–55 "What this means is": the first picture again · 55–60 person or question.
### 10 minutes, about 1,900 words: six reels with one question
| Time | Part |
|---|---|
| 0:00–0:50 | the claim, its source, and the question of the film |
| 0:50–2:20 | how it was before: 2 sources, 1 line of time |
| 2:20–4:10 | who did it and how: one drawing that grows through all the rest |
| 4:10–6:00 | the numbers: 3 sources, each with bar and chart |
| 6:00–7:40 | who doubts it: a source *against* the claim, with the same care |
| 7:40–9:10 | what it changes for the viewer: 3 cases |
| 9:10–10:00 | an opinion, and the first claim again with one word changed |
The person for 15 to 25 s at each border, and a change of ground there. 16 to 20 changes a minute in place of 28.

## Limits here
A page has no pictures from files: no real screenshot and no logo inside it. Set the words as text; the user's own screenshot goes on the timeline as its own clip. A link that you cannot read is not a source: ask for its text.
