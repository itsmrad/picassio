# Models

Which model is good enough for which job, from the runs in [results](results.md). All models are from one
company, so this says nothing about others. Prices are per million tokens.

| Model | In / out | Calls | Spent |
| --- | --: | --: | --: |
| Opus 5.6, "strong" | $4 / $20 | 50 | $3.70 |
| Sonnet 5.6, "middle" | $2 / $10 | 29 | $0.75 |
| Haiku 5.5, "small" | $0.10 / $0.50 | 473 | $0.47 |

The 38 videos cost $4.91 and the judging $1.80.

## Writing the script

This decides most of the quality. Every video with a small model's script lost to one with a strong model's
script, at every length that was judged. The judge named wrong or empty claims, missing parts of the
brief, and a weaker thread.

| Script for | small | middle | strong |
| --- | --: | --: | --: |
| 3 minutes | $0.008, 73 s | $0.069, 40 s | $0.155, 62 s |
| 5 minutes | $0.007, 65 s | $0.078, 47 s | $0.248, 95 s |

- The small model is not reliably quicker. It writes up to twice as many tokens for the same script.
- The middle model is the quickest and costs a third to a half of the strong one. It won one of six
  verdicts. That makes it a choice for drafts, not the default.

## Filling in the scenes

How many scenes were right at the first try, over all of round 2:

| Scenes by | Script by | Right at once |
| --- | --- | --: |
| strong, 12 at a time | strong | 62 of 72 (86%) |
| small, 12 at a time | small | 45 of 68 (66%) |
| small, 3 at a time | small | 146 of 190 (77%) |
| small, 3 at a time | middle | 48 of 70 (69%) |
| small, 3 at a time | strong | 142 of 209 (68%) |

The small model needs more repairs, but a repair costs a fraction of a cent. After repairs, 1 of those 209
scenes ended as a plain title. For 20 minutes the small model filled 135 scenes for $0.05, and the strong
model wrote the script and saved the few scenes that got stuck for $0.89.

The checks make this possible. They are code, not a model: the shape of the answer, names and figures
against the script, reading time, empty frames, and repeats. They miss what only a reader notices, such as
a list of colours that leaves out blue.

## Reviewing

The middle model looks at one frame of each scene and names what to change, for 1 to 12 cents. In the 3
minute video it found swapped colours between charts, a label on the wrong line, and a chart that did not
show what the narrator said. We have not measured how much a review improves a video.

## What the app does with this

- Script: strong. A person can choose another model.
- Scenes: small, three at a time, for longer videos.
- A scene that stays wrong: one try by the strong model, at most 4,000 tokens.
- Review: middle.
