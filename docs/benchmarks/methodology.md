# How we measure video making

We want to know which models should make a video, and when a team is better than one model. These are
real runs with paid models, on 2026-12-27. Nothing is simulated.

- [Results](results.md): time, cost, tokens, and repairs of every run, and two films side by side.
- [Models](model-comparison.md): what a small, middle, or strong model does well in each job.
- [Team or one model](swarm-evaluation.md): where a team helps, where it does not, and what the app does.

## Ways of working

| Way | Script | Scenes | Review |
| --- | --- | --- | --- |
| one small | Haiku 5.5 | Haiku 5.5, 12 at a time, in order | nobody |
| one strong | Opus 5.6 | Opus 5.6, 12 at a time, in order | nobody |
| small team | Haiku 5.5 | Haiku 5.5, 3 at a time, side by side | Haiku 5.5 |
| strong lead | Opus 5.6 | Haiku 5.5, 3 at a time, side by side | Sonnet 5.6 |
| strong lead in turn | the same, but only one step at a time | | |
| middle lead | Sonnet 5.6 | Haiku 5.5, 3 at a time, side by side | Sonnet 5.6 |

All ways get the same rules, templates, checks, and repairs. A scene that a small model cannot get right
goes once to the model that wrote the script.

## Briefs

Five made-up briefs, in `apps/server/scripts/bench/briefs.ts`: 30 seconds, 60 seconds, 3, 5, and 20
minutes. Each has rules that can be checked, such as figures to use and things not to say.

## What we write down

Time from start to finished project, time of every step, tokens, cache use, cost, repairs, scenes that
needed the strong model, scenes that ended as a plain title, problems left, and the length of the script
against what was asked.

There is no voice and no generated picture in these runs, so the numbers are for the language models
only. The length of a scene follows from its words, at 150 a minute.

## Judging

A judge sees two videos of the same brief: both scripts, and one late frame of each scene. It is not told
how either was made. Every pair is judged twice, with the order changed, because judges tend to favour a
position. Every way is compared with "strong lead". The judge says which is better, or "same", for five
aspects and overall, and lists definite mistakes.

The judge is Opus 5.5, which made none of the videos.

Five minute videos were judged for two of the ways and the 20 minute one for one way, to save money.

## Two rounds

The code still changed that evening. The change that matters most came after round 1: plans had been
refused over a long note, which paid for a second script. Inside round 2, the 5 and 20 minute videos were
made about 10 minutes after the shorter ones, with a few small fixes. Today's numbers will differ again.

One fault was found later: a check read "$12,000" as two numbers and sent right pictures back. So the 3
minute videos, which are about money, have more repairs than they needed.

## Limits

- **Few runs.** One video for each way, brief, and round, so a small difference means nothing. Two verdicts
  on the same pair are not two videos. Read the results as a guide, not as proof.
- **One family of models.** The judge and the makers come from one company and may share a taste.
- **Still frames.** The judge does not see movement or hear a voice.
- **A busy machine.** Up to five runs went on at once, on a computer that did other work. Nearly all the
  time is spent waiting for models, but compare times roughly.
- **A long video is sampled.** The judge reads the whole script, but sees at most four sheets of frames.

## Do it again

The scripts come with the pipeline.

    tsx apps/server/scripts/bench/run.ts <folder> "strong lead" b60 1
    tsx apps/server/scripts/bench/judge.ts <folder> 1 b30,b60

Both need `ANTHROPIC_API_KEY` and spend real money.
