# Progress

Last updated: 28 December 2026, 03:10 UTC. What works today is in [ROADMAP.md](ROADMAP.md), what waits for the owner in [BLOCKERS.md](BLOCKERS.md), and what to build next in [BACKLOG.md](BACKLOG.md).

## Goal now

A stable version that one person or a small team can run: sign up, upload, edit, ask the agent, export, play. The journey works. Next is what stands before the first public user, at the top of the backlog.

## Done

More than 175 pull requests are merged. The main ones:

| Part | Pull requests |
|---|---|
| Project document, edits with undo, jobs, events, API | #1, #5, #12, #26, #45, #56, #57 |
| Accounts, API keys, limits, and security | #9, #25, #66, #107, #140, #160, #173 |
| Import and export | #6, #44, #90, #98, #103, #132, #134, #158, #170 |
| Drawing, captions, and letters of many scripts | #8, #31, #69, #81, #109, #120, #130, #163, #169 |
| Animated graphics | #14, #28, #32, #51, #73, #77, #82, #91, #137 |
| Editor: timeline, preview, library, inspector, captions, chat, export | #11, #16, #17, #21, #22, #33, #46, #52, #79, #88, #100, #165 |
| Editing agent, and your own programs over MCP | #15, #74, #102, #145 |
| Making media, your own keys, costs | #10, #29, #39, #40, #117, #124, #127, #135 |
| Whole videos from a topic | #37, #48, #64, #72, #97, #171 |
| Styles learned from videos | #19, #34, #96, #101, #183, #184 |
| Smart edits: reframe, clean voice, cut pauses, best moments | #23, #36, #108, #147 |
| Speed and many people at once | #58, #83, #98, #156 |
| Running it: Docker image, guides, backup | #35, #62, #129, #154 |

## Open

| Pull request | What it is | What it needs |
|---|---|---|
| #71 | Safari, Firefox, and the Mac trackpad | Green tests in all three browsers, then a review. Look at the tests listed as flaky in Firefox, which get a second try. Zooming with two fingers was only imitated: try it on a real iPhone |
| #204 | Slow zooms of an earlier style go when the next style has none | The finding of its review is fixed: a second look at it |
| #162 | Using the graphics chip for large exports (draft) | A review |
| #118 | Confirming an email address before the first sign-in (draft) | The owner's decision |
| #148 | An experiment, to read and not to merge (draft) | Nothing |

## Tests

CI runs types, lint, the unit and server tests on PostgreSQL 17, a real browser against a real server, and the Docker image. Last full run on `main`: `f6ce2b74`, everything passed: 246 browser tests, among them 12 of playback in real time, and the server and unit tests on PostgreSQL.

The 14 steps from sign-up to playing the exported file are one browser test (`apps/web/e2e/journey.spec.ts`). They were also walked with a real model, and the file was checked with `ffprobe`, on commit `df1d7119`: all 14 steps and 23 more checks passed, in headless Chromium. The export was 1920x1080, 30 fps, with sound, 14.8 seconds long, made in 7.3 seconds.

Speed is in [docs/performance.md](docs/performance.md), and how teams of models compare with one is in [docs/benchmarks](docs/benchmarks/results.md).

## Decisions

The reasons are in [DECISIONS.md](DECISIONS.md) and [ARCHITECTURE.md](ARCHITECTURE.md).

- One project document. Only `Op`s change it, so people, the agent, and the API share undo and history.
- The same drawing code runs in the browser and on the server, so the preview is the export.
- Every paid call reserves money first. A call that may have reached the provider counts as spent.
- PostgreSQL holds data, jobs, and events. No second system to run.
- Graphics are data for templates, never code from a model.
- One strong model writes videos of up to a minute. A team of models takes over beyond that, where it was measured to cost less.

## Known issues

- **Not tried for real:** a phone, Safari itself, a screen reader, anything made through fal (pictures, video, music, sounds), any OpenAI, Gemini or OpenRouter model, a model service of your own, music from ElevenLabs, the search on Openverse, Pexels and Pixabay, and files made to attack a video program.
- **Many people at once:** it falls behind between 50 and 100 people editing at the same time.
- **A second style** can leave the slow zooms of the first one in place (#204).
- **A slider** brought back quickly to where it began can keep the value just before that (#71 repairs it).
- **Safari and Firefox:** the app was tested in both engines, but that work (#71) is not in yet.
- **Best moments of a long video** work through the API only.
- **Free transcripts** are English only. Other languages need a key.
- **A retried transcript** is paid twice when an older one of the same file is still running.
- **Whole videos:** the films so far were started through the API. No real model has made one through the app's own screens yet. A lone figure can land up to 1.7 seconds after it is said, and large rounded figures can appear in an odd unit ("24" in thousands). The rules for figures were tried on one film only, and their last version not yet with a real model.
- **Long videos** show no picture until their preview copy is ready, with a percentage meanwhile. Many files wait, because their whole pictures are far apart: both long films we tried do, 10 and 40 minutes long. On the busy server the 10-minute one took five minutes.
- **Very heavy originals** (about 50 Mbit/s) can stall on a slow line until their preview copy is ready.
- **The timeline:** with the captions track locked, closing a gap leaves later captions late without a word. An overlay video across the whole gap loses its middle, also without a word. Undo brings both back.

## Next

Start at the top of [BACKLOG.md](BACKLOG.md).
