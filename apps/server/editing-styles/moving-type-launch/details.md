# Moving-type launch, in detail

*Measured* numbers come from six whole films of 22 to 69 s, all from the last twelve months. *Start* means a first value of ours.

## Drum, a whole film of 22 s (measured)
0–2.4 one short shout, ten times in ten colour pairs, 0.17 to 0.2 s each · 2.5–3.2 the word "you" **stands still for 0.7 s** · 3.3–5 seven names, 0.2 s each, each set in its own way: tilted, repeated five times upright, larger than the picture, stacked · 5–7.1 **quiet**: one small line, its words turn from pale to dark one after another · 7.1–8.9 eight names · 9–11.3 quiet line 2 · 11.4–13 six names · 13.1–15 quiet line 3 · 15.1–16.2 the title as large as the picture · 16.3–18.2 it is torn open, another ground, what it is · 18.3–21 torn once more, the name · fade.
The wit: "you" becomes real names. Use names, places, or things that the user gave.

## Conversation, the first 20 s (measured)
0–2 a claim; the letters of its last word fall in one by one; behind it pale lines of the old, long way · 2–3.4 one word small in the middle, the sentence grows around it, the accent on the last word · 3.4–4.4 the ground turns to the accent, only that last word stays and walks to the left · 4.4–6.8 it *is* now the text in an input field, and the camera follows the cursor · 6.8–8.3 all is gone but the round button; it is pressed and glows · 8.3–15 the answer writes itself, tips back into space, pictures of what was found fly up · 15–16 sign, the ground changes · 16–19.4 the name; its words bob one after another.
**Pairs:** the first half typed and bright, the second half pale: "Ask in your own words. / It answers from your files." Write the user's own pair, never a known slogan.

## Whisper, a whole film of 24 s (measured)
0–2.3 seven signs that everybody knows, 0.33 s each, in one place · 2.3–5 the last one is a button; the camera goes back · 5–6.3 further back: the whole program · 6.3–11.5 **real use at real speed**, 5 s: mouse, click, window · 12–18 a dark ground, "Works with ___", the last word rolls over, 8 names, 0.7 s each · 18.6–23.7 the name, still, 5 s.

## Cutting (measured)
| | Drum | Conversation | Whisper |
|---|---|---|---|
| Hard changes a minute | 102 | 12 to 16 | 0 to 14 |
| Middle length | 0.2 s | 2.7 to 3.4 s | 2.7 s, or no cut at all |
| Longest | 6.6 s | 10.5 to 15 s | 10 to 24 s |
Count thoughts, not cuts. **Every change keeps a part.** Plan the chain before the shots: *word → field → button → list → number → name*. Inside a shot use `svg.morphTo` or `film.keys` on the figure itself; from shot to shot the last picture of one is the first of the next, with the same place, size, and colour of the part.

## Shots
| Shot | Seconds | How |
|---|---|---|
| Storm word | 0.2 to 0.35 | one word of one or two syllables fills 60 to 100 % of the width, a new pair of ground and letters each time |
| Rest | 0.7 to 2 | one word or one small line; **nothing** moves but light |
| Typed line | 1.5 to 3 | 14 to 20 letters a second, a cursor; then it stands for its reading time |
| Slot | 0.7 a name | the line stands, only its last word rolls up |
| Pale to dark | 1.5 to 2.5 | a line stands pale; each word turns dark as the voice says it |
| The control | 2 to 5 | one field, button, or list, near, on a tinted ground; pressed: 0.96 of its size for 0.1 s, then a glow |
| Answer builds | 4 to 7 | lines and cards arrive one after another, 0.08 s apart, then tip back a little |
| Old beside new | 4 to 6 | two halves; only the old number runs up, and in the bad colour; the new one stands |
| Tear or fall | 0.4 to 0.6 | the title opens along a line, the new ground is behind it |
| Name | 2 to 5 | name, one line, address; still |

- **Size:** drum 60 to 100 % of the width, conversation 30 to 55 %, whisper 5 to 25 %, but on a phone never under 5 % of the height. *Small on much ground looks sure of itself; large looks like a party.*
- **Letters:** one family, two brightness steps instead of two weights. A drum may take a very narrow, heavy face against a small serif.
- **A word does what it says**, at most once every 10 s: "lighter" floats up, "half" loses its half. Never decorate a word that does nothing.
- **Movement:** starts fast, ends soft, 0.3 to 0.6 s. A word that glides and wobbles all the time looks like jelly on ice: it comes, and it stands.
- **In the line:** a small picture or moving window may take the place of one word.

## Grade
Everything is drawn, so black, white, and contrast are chosen, not corrected. Measured grounds: brown-black, taupe `#4e4641`, and bone `#ecebe4` with one lilac; plain white with one blue; black with light only.
| | Darkest | Ground | Letters | Colour |
|---|---|---|---|---|
| Dark ground (start) | 12 to 22, tinted, never 0 | the same | 235 to 245; second step 130 to 150 | the accent on one thing at a time |
| Light ground (start) | 20 to 30 for letters | 235 to 250 | second step 140 to 155 | the same |
| Accent as ground (start) | letters 15 to 25 or 245 | full accent, 0.9 to 2 s, once or twice | one step only | none else |
Letters reach 4.5 to 1 against their ground, large ones 3 to 1. A second loud colour only for the bad number. The user's accent colour comes first; choose the grounds to suit it. A faint grain of 2 % keeps large grounds from showing bands.

## Sound
- Measured: from -9.5 to -32 LUFS, so there is no rule in it. Deliver at -14. What follows is a start of ours.
- **Drum:** a dry beat with a clear pulse; one word on each beat, a quiet line on every fourth; 40 to 60 hits a minute in the storms, none in the quiet lines. **Find the beat first**, then set the words on it: 120 beats a minute is one every 0.5 s, so two words of 0.25 s.
- **Conversation:** 15 to 25 effects a minute: key ticks as long as something is typed (very low, uneven), one click for the button, one soft low hit for the name.
- **Whisper:** 4 to 8 a minute; near silence is right here; the mouse click may be the loudest thing after the voice.
- **Silence:** 0.3 s before the name, always. In a drum the beat stops in the first rest.
- The bed lies 18 to 20 dB under the voice, in storms without voice 8 dB louder.

## Captions
The pages are the words. Where the large words say what the voice says, **no captions**, or everything stands there twice. Only where the voice speaks over a control or a screen recording: `words_at_once` 4, `size` 0.034, `height` 0.62 (tall), the letters of the film, `highlight` "none". Tell the user in one line that the film can be read without sound.

## Plans
### 30 s
**Conversation, about 35 words on screen, 55 spoken:** 0–2.5 the old way is slow, now you just ___ · 2.5–4 the last word walks off and becomes the text in a field · 4–7 typed and sent · 7–12 the answer builds itself, near · 12–14 the ground turns, name · 14–18 pair 2 · 18–22 the product does it · 22–25 the honest number, old and new (none given: what one no longer has to do) · 25–27 the sentence that is more than the product · 27–30 name, address, still.
**Drum:** 0–2 one word, 8 colour pairs · 2–3 rest · 3–5 eight things or names · 5–7.5 quiet line 1 · 7.5–9.5 storm · 9.5–12 quiet line 2 · 12–14 storm · 14–17 quiet line 3 · 17–20 the title, huge · 20–24 torn open: what it is · 24–30 name, still.
### 60 s
Conversation with **four** pairs instead of two; the ground changes at 12, 30, and 48 s; a rest of 2 s without any text at 40 s; the largest sentence at 52 s.
### 10 minutes
This is not a form for ten minutes; say so in one line. Take it as **openings**: a 20 s film at the start, then a title of 2.5 s in the same letters for each of 6 to 8 chapters, with screen recordings and a voice between them. The same accent, a new trick with the word each time.

## Limits here
Flashes: at most three full changes between light and dark in a second; in a storm change the colour, not the brightness, or keep to words of 0.35 s. No invented numbers, no invented screen shown as real, no signs of other companies. A price, a date, or a promise only as the user gave it.
