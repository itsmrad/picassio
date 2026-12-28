# Progress

Last updated: 28 December 2026, 04:20 UTC, at `5ef539e3`. What works today is in [ROADMAP.md](ROADMAP.md), what waits for the owner in [BLOCKERS.md](BLOCKERS.md), and what to build next in [BACKLOG.md](BACKLOG.md).

## Goal now

A stable version that one person or a small team can run: sign up, upload, edit, ask the agent, export, play. The journey works. Next is what stands before the first public user, at the top of the backlog.

## Done

205 pull requests are merged. The main ones:

| Part | Pull requests |
|---|---|
| Project document, edits with undo, jobs, events, API | #1, #5, #12, #26, #45, #56, #57, #222, #242 |
| Accounts, API keys, limits, and security | #9, #25, #66, #107, #140, #160, #173, #228 |
| Only listed voices, or a verified clone of your own | #237 |
| Import and export | #6, #44, #90, #98, #103, #132, #134, #158, #170, #231 |
| Drawing, captions, and letters of many scripts | #8, #31, #69, #81, #109, #120, #130, #163, #169 |
| Animated graphics | #14, #28, #32, #51, #73, #77, #82, #91, #137, #240, #245 |
| Editor: timeline, preview, library, inspector, captions, chat, export | #11, #16, #17, #21, #22, #33, #46, #52, #79, #88, #100, #165, #207, #214, #216, #218, #288 |
| Editing agent, and your own programs over MCP | #15, #74, #102, #145, #244 |
| Making media, your own keys, costs | #10, #29, #39, #40, #117, #124, #127, #135 |
| Whole videos from a topic | #37, #48, #64, #72, #97, #171, #206, #258 |
| Styles learned from videos | #19, #34, #96, #101, #183, #184, #204, #212 |
| Smart edits: reframe, clean voice, cut pauses, best moments | #23, #36, #108, #147, #213 |
| Speed and many people at once | #58, #83, #98, #156 |
| Running it: Docker image, guides, backup | #35, #62, #129, #154, #284 |

## Open

Written, but not on `main`. Drafts are among them, and nothing here counts as done.

| Part | Pull requests |
|---|---|
| Safety of people: real names, records, and reports | #249, #268 |
| Accounts and working with others: deletion, roles, invitations, comments | #217, #264, #274, #256, #247 |
| Confirming an email address before the first sign-in, waits for the owner | #118 |
| Faults in money and accounts | #252, #259, #280 |
| Gaps to close before the server is on the internet | #294 |
| Faults in the server: files, order, jobs, tests | #266, #269, #271, #273, #282, #283, #292 |
| Faults in edits, editor, and saving | #232, #234, #251, #262, #272, #289, #290 |
| Faults in drawing and graphics | #243 |
| Talks of an hour and more | #286, #287 |
| Phone | #246, #253 |
| New people and small looks | #220, #261, #265, #277 |
| Library and timeline: recording, stock on top, pictures on clips, big projects | #221, #223, #224, #241, #260 |
| Captions: find words, clean and caption, translate | #227, #250, #275 |
| Green screen, and removing a background | #230, #267 |
| Chat agent | #278, #295 |
| Whole videos and their graphics | #236, #248, #263 |
| Styles | #233, #235, #279 |
| Best moments of a long video, and a kit for publishing | #219, #226 |
| Speed: first picture sooner, saving only what changed, graphics chip | #239, #215, #162 |
| API: a webhook when a run waits, library files over MCP, undo for programs | #281, #293 |
| Safari, Firefox, and the Mac trackpad. Try two fingers on a real iPhone | #71 |
| Faster tests | #209 |
| Five of the above, tested together: #252, #259, #265, #266, #273 | #285 |
| An experiment, to read and not to merge | #148 |

## Tests

CI runs types, lint, the unit and server tests on PostgreSQL 17, a real browser against a real server, and the Docker image. The last full run on `main` that passed is on `c8437045` (#206). Most later ones were cancelled by the next merge, and none had passed when this was written.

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
- **Many people at once:** it falls behind between 50 and 100 people editing at the same time. The first step is open: #215.
- **A slider** brought back quickly to where it began can keep the value just before that (#71 repairs it).
- **Safari and Firefox:** the app was tested in both engines, but that work (#71) is not in yet.
- **Best moments of a long video** work through the API only. A screen is open in #219.
- **A graphic that cannot be shown** gives a warning in the editor and the export window, but not when a program exports through the API.
- **After a style is applied**, the message about it is lost when the page is reloaded first. The history still shows the edit.
- **Free transcripts** are English only. Other languages need a key.
- **A retried transcript** is paid twice when an older one of the same file is still running.
- **Whole videos:** the films so far were started through the API. No real model has made one through the app's own screens yet. A lone figure can land up to 1.7 seconds after it is said, and large rounded figures can appear in an odd unit ("24" in thousands). The rules for figures were tried on one film only, and their last version not yet with a real model.
- **Long videos** show no picture until their preview copy is ready, with a percentage meanwhile. Many files wait, because their whole pictures are far apart: both long films we tried do, 10 and 40 minutes long. On the busy server the 10-minute one took five minutes. Open: #239.
- **Very heavy originals** (about 50 Mbit/s) can stall on a slow line until their preview copy is ready.
- **Closing a gap** cuts the middle out of an overlay video that runs across all of it, and leaves clips on locked tracks where they are. A message says so, and undo brings it back.
- **A verified clone of your own voice** was never tried with a real ElevenLabs account.

## Next

Start at the top of [BACKLOG.md](BACKLOG.md).
