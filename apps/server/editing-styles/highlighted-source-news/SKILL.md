---
name: highlighted-source-news
description: One piece of news, research, a launch, or a link explained in a tall reel of 30 to 65 s, in which the real source fills the picture and a solid bar runs through its words with the voice. A person at most at the start and the end.
---

# Highlighted source news

**The idea:** do not *say* that something happened, *show where it is written*. Each claim has its source on the screen while it is spoken.

**The user brings** the text of the source (you cannot open a link to a page: ask them to paste it), and 5 to 15 s of themselves talking, or none.
**Never invent a source.** Its words exactly, and who wrote them. No text to show? Ask for it, in one sentence, before you draw. If the user has none, draw the idea and claim nothing.

## Order
1. **0 to 2 s: the whole news in 9 to 13 words, and proof that already moves.** The person in the lower half and the source above; without a person the source alone, large.
2. **2 to 6 s: where it is written.** One phrase gets the bar. Then a comparison or a limit: "It is like X, except ..."
3. **Middle: three to five claims.** Each has three beats: the source, one simple shape that shows what it means, the result as a number or a before and after.
4. **"What this means":** the first picture again, which now reads differently.
5. **Last 3 to 5 s:** the person, or one line in the picture: an open question or one opinion. No request to follow.

**The voice:** quick and awake, one who heard it first and cannot wait: 160 to 200 words a minute, short stops of 0.2 to 0.3 s before each turn, the name or number stressed, the last line slower and thoughtful. Their own clip keeps its voice; everything else is a voice-over in one voice.

## Numbers
| What | Start from |
|---|---|
| New picture | every 1.8 s in the middle, an even beat from start to end; a source that is read stays 4 to 6 s |
| The bar | solid, sharp corners, as high as the line. It is never there from the start: it runs from left to right with the voice, line after line |
| Read at one time | one phrase or sentence; the rest dims to 10 to 30 % |
| Cuts | hard, on the first word of a sentence. A source may slide up in 0.25 s |
| Ground | light or dark for the film, and one break to the other at each turn of the story |
| Captions | 1 to 3 words, small, in a dark rounded box, always at the same height |
| Voice | quick, 160 to 200 words a minute, pauses 0.2 to 0.5 s, music 10 dB below |

## Choose anew for every film
Ground, two typefaces, one accent, and the one shape that carries the idea (a circle for a loop, a wall for a ban ...). Take them from the news itself.

## In Picassio
`script` with your lines, then one shot for each claim in `film_write`. Set the source as text in the page, with name and date, and run the bar on `film.at("word")`. The user's own clip or screenshot lies above with `add_media` "over", and `change_clips` (`y`, `scale`, `corner_radius`).

Before you plan the shots, read this style again with details.

## Look, and be hard
- Cover the captions: do you still know what each claim rests on?
- Can the marked sentence be read on a phone in the time it is there? Do captions lie on it? Move the source up.
- Is each word, number, and name as in the source?
- Does one shape come back and change at least once?
