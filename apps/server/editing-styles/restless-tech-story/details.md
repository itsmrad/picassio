# Restless tech story, in detail

**First version.** *Measured* numbers come from two whole pieces of 100 s and 71 s, 33 stills, and the chapter lists of 7 films. No whole wide film could be measured. *Start* means a first value of ours.

## The words
- Each fact turns the story: a nice thing → *it is not real* → a second one, just like it → the same *words* → four more → what it is → a joke → how many → the proof in the picture → its name.
- Told to somebody outside the subject: is it needed, is it funny, will this person get it? No term without a picture.
- In a long film the first 30 s are a trailer for the whole: two or three small quick facts, then the big ones. Parts: 5 to 15, 91 to 175 s each, the first the shortest (36 to 96 s).
- Ladders and clocks help: cheap to dear, best to worst, a countdown in the corner.

## The first minute (measured, the piece of 100 s)
| s | Seen | Said |
|---|---|---|
| 0–3.9 | the person leans in out of a blur, the thing in the hand; dark room, one coloured light, one white lamp; the camera creeps in | a normal sentence about it |
| 3.9–7.4 | a phone upright in the middle of a nearly black ground with a faint grid; the clip plays in it | "One tiny problem, though:" |
| 7.4–10.8 | the person, closer, a gesture | the turn |
| 10.8–11.7 | **0.9 s** of a silent reaction | |
| 11.7–16.5 | the phone again; it goes soft, one small mark is pulled out large in front of it | what the mark says |
| 16.5–22.2 | a second phone clip slides in at the same place, the same move: soft, name, mark | "Another channel, another host" |
| 22.2–25 | the person, close | "If you listen a little closer ..." |
| 25–34 | **two phones side by side**, their own sound in turn | "it is the same script" |
| 34–52.4 | one phone; the next one pushes it out: 3, 4, 5, 6; then three at once. **27 s in one unbroken picture** | "which is almost the same as ..." |
| 52.4–58.1 | the person before black, light from the side, another angle | the sentence of the film |
| 58.1–60 | the first angle, a bite of the thing | the joke |

**When something is tested** (the piece of 71 s): no talk to the camera. A wide shot and a close one of the thing take turns: 13 cuts in 54 s, one screen for 9 s; the wide one creeps in and out all the time; the face answers the close shot.

## Cutting (measured)
| | story, 100 s | test, 71 s |
|---|---|---|
| Hard cuts a minute | 8.4 | 12.7 |
| Middle; one in ten under / over | 3.9; 2.7 / 10.3 s | 4.2; 1.7 / 6.2 s |
| Longest | 27.3 s | 10.5 s |
Cuts fall on the turn in the sentence. Between things: hard cut; a push (one phone pushes the other out); blur and lift. No flashes, no page turns.

## How, in Picassio
- **Phone on black:** a film shot as ground (a tone near black, a grid at 5 %, an empty frame of a phone or window), and the user's clip "over" it: `scale` 0.5 to 0.6, `corner_radius` 0.04, `x`, `y` over the frame.
- **Push:** two clips on two tracks: the old one ends where the new one begins, `transitions` `slideLeft` 0.25 s on the new one.
- **Blur and lift:** `arrange` split at the word; on the second piece `color` `blur` 12 and `brightness` -0.15; over it the detail, set large in a card. A film shot on the flat ground `#00b140`, cleared with `remove_color`: it grows from its real place in the clip to the middle, 0.5 s, `out`, stays 2 to 3 s.
- **Two at once:** `x` 0.27 and 0.73, `scale` 0.44; mute one while the other speaks (`volume_db` -60).
- **Creep:** `slow_zoom` in gives 15 % over the clip: right for 10 s, too much for 3 s. On short shots leave it off.
- The person's second angle, if there is only one camera: `scale` 1.3, `x` 0.4, darker by 0.08.

## Grade
Measured, 0 to 255: middle 52 and 53, the darkest tenth 23, the brightest tenth 133 and 120; in 21 stills black 11, middle 53, white 186, colour strength 0.36; shadows `#1f1416`, lights `#a38478`. **Dark room, bright subject, one coloured lamp.**
| | Black (darkest tenth) | Middle | White (brightest tenth) | Colour |
|---|---|---|---|---|
| The person | 15 to 25 | 50 to 70, the face 130 to 170 | 190 to 220 | skin warm, one lamp colour |
| Ground of the proofs (start) | 8 to 14 | 14 to 25 without the clip | the clip itself | none but the accent |
The person's clip (start): `brightness -0.05, contrast 0.2, saturation 0.1, vignette 0.25`. In a bright room: `contrast 0.12` and no vignette; a grade cannot paint a wall. The user's proof clips stay as they are.

## Sound
- Measured: -14.9 and -15.6 LUFS, range 5.1 and 7.9 LU; 180 words a minute in the story, 138 in the test. Deliver at -14.
- **Effects (start): 15 to 22 a minute:** a short rush of air for each push, a soft pop when a detail stands, a tick for each new phone in the chain, each a little higher than the last; the thing itself (a bite, a click, a hinge) near and loud.
- **The proof speaks for itself:** 1 to 2 s of its own sound at full level, the bed down to nothing.
- **Bed:** light, curious, 18 dB under the voice; changes with each large turn.
- **Silence:** the reaction of 0.9 s has none of it: no bed, no effect.

## Captions
Measured: none, except for words that are hard to hear: small, white, in a dark rounded box. A tall film for people without sound gets them (start): `words_at_once` 3, `size` 0.04, `height` 0.62, look `box`. Labels (a name, a price) are large, heavy, a little slanted, 1.5 to 2 s, never at the same height as captions.

## Plans
### 30 s, about 85 words
0–3 the person, the thing in the hand, one normal sentence · 3–6 the proof on black · 6–8 the person, closer: the turn · 8–9 a silent reaction · 9–15 blur and lift: the detail · 15–22 a second and a third example push each other out · 22–26 from the side, dark: what it means · 26–30 the first angle, a joke with the thing.
### 60 s, about 175 words
As above to 15 · 15–25 two side by side, their own sound in turn · 25–38 the chain: 4 examples, 3 s each, one unbroken picture · 38–44 from the side: the sentence of the film · 44–47 the joke · 47–55 how many, how large · 55–60 how you can see it yourself, close.
### 10 minutes, about 1,700 words
| Time | Part |
|---|---|
| 0:00–0:40 | trailer: 3 quick small facts, then the question; an angle or a graphic for each sentence |
| 0:40–2:20 | first step: the harmless case, the first rule of the test |
| 2:20–4:20 | second step; the first surprise |
| 4:20–5:00 | rest: one long shot, honest talk, no graphics |
| 5:00–7:00 | third step: the comparison, side by side |
| 7:00–9:00 | the largest case; a countdown or a score in sight |
| 9:00–10:00 | what I would do; the first joke comes back |

## Limits here
Funny clips from films and sport belong to others: the user's own face says "What?". Faces and names of strangers in the proof: only what is public and needed, no mockery.
