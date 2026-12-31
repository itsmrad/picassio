# The sound of a film

Add it when all shots are on the timeline. In this order, because each is set under the one before: the
voices, the music, the sounds of the deeds, the sound of the place. Nothing here is the same for every film:
choose for this story, its pace, and the words of the user.

**Silence is better than noise.** Two or three sounds that are right beat ten. When nothing fits, leave it out
and tell the user in one line what is missing. You cannot hear any of it, so never say how it sounds.

## Music

`find_sound` with `kind` music and 2 to 4 words: feeling, pace, instrument, such as "tense slow strings" or
"playful pizzicato". Not the first words that come to mind for every film. It starts so that its beats meet
the cuts, gets quieter under the voice, and ends with the film. "Another tune" is the same call with `replace`.
If the user has music in the project, or a music maker is connected and they want it, take that.

## The sounds of the deeds

`film_sound`, 2 to 5 for 30 seconds: what hits, snaps, opens, lands, or rushes by. Each belongs to a shot and
the word on which it happens, as `film.at` does in the page, and is loudest exactly then. If the deed in the page is
at `film.at("snaps") + 0.3`, give `word: "snaps", after: 0.3`. Never one for each cut.

Make it with `code` when it is short and simple: a snap, a drop, a rush of air, a tick, a ring, a thud. Take `find`
for what is hard to make: an animal, a crowd, breaking glass, an engine.

`code` is JavaScript with `audio` (an OfflineAudioContext: seconds begin at 0), `out` (connect to it), `seconds`, and
`noise(at, length)`, a source of hiss that is to be filtered. Its volume is set for you. A claw that snaps:

```js
const at = 0.02;
const click = new GainNode(audio, { gain: 0 }), body = new GainNode(audio, { gain: 0 });
click.gain.setValueAtTime(1, at);
click.gain.exponentialRampToValueAtTime(0.001, at + 0.04);
noise(at, 0.05).connect(new BiquadFilterNode(audio, { type: "highpass", frequency: 2500 })).connect(click).connect(out);
const tone = new OscillatorNode(audio, { type: "triangle" });
tone.frequency.setValueAtTime(1400, at);
tone.frequency.exponentialRampToValueAtTime(140, at + 0.09);
body.gain.setValueAtTime(0.8, at);
body.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
tone.connect(body).connect(out);
tone.start(at);
```

- **A hit has two parts**: a click of filtered noise, under 0.05 s, and a body, a tone that falls fast. Large
  things are low and long (120 to 50 Hz, 0.5 s), small ones high and short.
- **What rushes by** is noise through a `bandpass` whose frequency and volume rise until the deed and fall after it.
- **Water** is many small sine tones that each rise for 0.05 s, at uneven times. **Metal and glass** are 4 to 6 sine
  tones that are no multiples of each other, the high ones dying first.
- **Nothing starts or ends hard**: 0.005 s to come, a ramp to 0.001 to go. Bare noise and a tone that stands still
  sound broken.
- Let the picture decide: how large, how fast, how far away, in water or in air. Far and under water is a `lowpass`
  at 600.

The same `name` with new code takes the place of the old sound. When a shot is filmed again, its sounds follow.

## The sound of a place

Rain, wind, the sea, a street: only if the place is what the film is about. `find_sound` with `kind` place. It
lies far under everything and fades in and out. Never as a filling for a film that has no music.

## At the end

Say in one line what the film has: a voice or none, music or none, and which sounds are missing. Give the user every
credit line that a tool returned.
