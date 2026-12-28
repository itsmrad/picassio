# How close an edit comes to a style

Measured on 2026-12-27 and 28. Each time, Picassio learned a style from one video, edited the same plain
footage in that style, exported it, and measured the exported film again. 0 is the same as the style,
1 is as different as it gets. The same measuring learns the style and judges the result, so what it gets
wrong, it gets wrong on both sides.

**In short:** it works well on videos made for the test, and partly on real ones. Of nine real styles,
five moved the footage clearly closer and four changed almost nothing. Four of the nine results are
closest to their own style. Colours, transitions, captions, and the music's level follow the style. Shots mostly do
not, because one long take cannot become many different shots.

## Nine real videos

The footage is 40 seconds of somebody talking, three other shots of 5 seconds, and a song. A model also
looked at each video once, for about one cent.

The sport, tall, nature, music, and cartoon videos were in the earlier rounds below, and we fixed what went
wrong with them. The other four were new, so they say more about the next video: 0.52 to 0.47, 0.36 to
0.32, 0.44 to 0.40, and 0.41 to 0.41.

| Edited like | All values | Only what the edit does not set |
|---|---|---|
| Sport, black and white | 0.39 to **0.28** | 0.46 to 0.25 |
| Tall drawn explainer | 0.60 to **0.39** | 0.70 to 0.48 |
| Fast drawn trailer | 0.52 to **0.47** | 0.56 to 0.60 |
| Short documentary stories | 0.36 to **0.32** | 0.48 to 0.49 |
| Screen recording | 0.44 to **0.40** | 0.26 to 0.22 |
| Nature film | 0.43 to **0.42** | 0.51 to 0.46 |
| Music clip | 0.44 to **0.43** | 0.40 to 0.52 |
| Puppet film trailer | 0.41 to 0.41 | 0.40 to 0.43 |
| Old cartoon | 0.36 to 0.36 | 0.30 to 0.30 |

The last column is the stricter one. It counts camera movement, changes on screen, loudness range, sound
effects on cuts, titles, and how the video opens. Applying a style sets none of them, so the edit cannot
make itself look good there. Four came closer, one stayed the same, and four moved away.

### Part by part

Distance in the exported film, before and after. "Left alone" means that the video did not show the part
clearly, so Picassio did not touch it.

| Edited like | Pauses | Shots and zooms | Transitions | Colours | Captions | Music level |
|---|---|---|---|---|---|---|
| Sport | left alone | 0.73 to 0.48 | no change | 0.59 to 0.09 | no change | left alone |
| Tall explainer | 0.34 to 0.12 | no change | 0.67 to 0.33 | no change | 1.00 to 0.17 | 1.00 to 0.00 |
| Fast drawn trailer | left alone | 0.91 to 0.91 | 0.25 to 0.15 | no change | left alone | 1.00 to 0.00 |
| Stories | left alone | 1.05 to 0.96 | no change | 0.44 to 0.14 | no change | left alone |
| Screen recording | no change | 0.52 to 0.53 | no change | no change | no change | 1.00 to 0.00 |
| Nature film | left alone | 1.53 to 1.56 | left alone | 0.84 to 0.62 | no change | left alone |
| Music clip | left alone | no change | left alone | 0.51 to 0.23 | no change | left alone |
| Puppet trailer | left alone | 0.70 to 0.81 | 0.91 to 0.52 | no change | no change | left alone |
| Old cartoon | left alone | 0.45 to 0.45 | no change | no change | no change | left alone |

Titles changed in none of them, because the footage has no titles of its own on the timeline.

Here a part can go above 1, so that a change between two very different values still shows.

### What each result looks like

Bars are shots, with round corners when one opens with a transition. The small squares are the main
colours. There are no pictures from the videos here, because they belong to other people.

Sport

![Sport: shots and colours of the style, and of the footage before and after](images/style-sport.svg)

Tall drawn explainer

![Tall drawn explainer: shots and colours of the style, and of the footage before and after](images/style-tall-reel.svg)

Fast drawn trailer

![Fast drawn trailer: shots and colours of the style, and of the footage before and after](images/style-drawn-trailer.svg)

Short documentary stories

![Short documentary stories: shots and colours of the style, and of the footage before and after](images/style-stories.svg)

Screen recording

![Screen recording: shots and colours of the style, and of the footage before and after](images/style-screen.svg)

Nature film

![Nature film: shots and colours of the style, and of the footage before and after](images/style-nature.svg)

Music clip

![Music clip: shots and colours of the style, and of the footage before and after](images/style-music-clip.svg)

Puppet film trailer

![Puppet film trailer: shots and colours of the style, and of the footage before and after](images/style-trailer.svg)

Old cartoon

![Old cartoon: shots and colours of the style, and of the footage before and after](images/style-cartoon.svg)

### What goes wrong

- **Shots.** By the project's settings they came closer seven times. The film agreed twice. So Picassio
  tells the person what it did, such as "12 cuts added", and not that it is closer. A style with a new picture every two seconds needs footage that is not there, and the
  notes say so.
- **Five results are closer to another style than to their own**, each time the old cartoon or the
  stories. Those two are the closest to the plain footage as well.
- **Colours can dim writing in the footage.** In the music clip's darker look, the speaker's name, which
  is part of the picture, can no longer be read. That is most of its worse score in the last column.
- **Captions of the tall explainer** come out one word at a time. The original shows whole lines and marks
  the spoken word.
- **A transition too many.** The footage opens from white in a third of a second. The measurement takes
  that for a crossfade in five results, but not in the plain footage, so those look slightly worse.
- **Speech and music at once.** Without a transcript of the learned video, pauses and the music's level
  are too uncertain to use. That is why they were left alone so often.

## Earlier rounds

| Edited like | First round | Second round, no model looking |
|---|---|---|
| Sport | 0.43 to 0.41 | 0.39 to 0.34 |
| Tall explainer | 0.54 to 0.40 | 0.55 to 0.37 |
| Nature film | 0.52 to 0.61 | 0.43 to 0.43 |
| Music clip | 0.54 to 0.61 | 0.44 to 0.43 |
| Old cartoon | 0.35 to 0.41 | 0.32 to 0.33 |

In the first round three of five got worse. Since then a part that does not bring the project closer is
taken back, an uncertain part is left alone, and colours change less. The way of measuring improved as
well, so compare the two numbers in a cell, not one round with another.

## Two videos made for the test

Code draws these, so every cut, zoom, and colour in them is known.

| Edited like | No style | With the style |
|---|---|---|
| Fast talking, loud captions | 0.56 | 0.18 |
| Calm, with crossfades and slow zooms | 0.39 | 0.27 |

A test runs both on every change. It fails when a result is not a quarter closer to its own style, or not
clearly closer to it than to the other.

## Run it yourself

```
node apps/server/scripts/bench-style.ts <folder>                   the two made videos, free
node apps/server/scripts/bench-style-videos.ts <folder>            your own videos
node apps/server/scripts/bench-style-videos.ts <folder> table      the tables above
```

The two made videos give the same numbers for everybody. The nine real ones cannot be repeated from here:
they are freely licensed, but their titles name people, so the list is not in this repository. The second
script says at its top which files it needs, and `LIVE_AI=1` lets a model look at them.
