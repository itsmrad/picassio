# Progress

Last updated: 27 December 2026, 21:25 UTC. What works today is in [ROADMAP.md](ROADMAP.md). What waits for the owner is in [BLOCKERS.md](BLOCKERS.md).

## Goal now

A person can sign up, upload, edit, ask the agent for edits, save, export, and play the file. Then whole videos from a topic.

## Merged

| Pull request | What it brought |
|---|---|
| [#8](https://github.com/itsmrad/picassio/pull/8), [#31](https://github.com/itsmrad/picassio/pull/31) | One function draws a frame for the preview and the export, then made it about twice as fast |
| [#9](https://github.com/itsmrad/picassio/pull/9) | API keys with scopes and limits |
| [#7](https://github.com/itsmrad/picassio/pull/7) | Product documents |
| [#5](https://github.com/itsmrad/picassio/pull/5) | Runs of many AI tasks: budgets, resume, redo |
| [#6](https://github.com/itsmrad/picassio/pull/6) | Import: previews, waveforms, clear errors |

## Open, in merge order

1. Foundation fixes #26, graphics #14, editor frame #11
2. Generating media #10, own provider keys #29, free transcripts and stock media #39
3. Public API #12, webhooks #20, limits #25, deployment #35
4. Editing agent #15, shared speech helpers #41, video planning #37
5. Library #16, inspector #17, timeline #22, graphics panel #27, captions panel #33, generate panel #40, chat #21, styles #34
6. Style learning #19, reframe #23, clean voice #36, more graphics #28 and #32, sounds #43
7. Not open yet: preview player, export, MCP server, whole videos

## Decisions

- One project document. Only `Op`s change it, so people, the agent, and the API share undo and history.
- The same drawing code runs in the browser and on the server, so the preview is the export.
- Every paid call reserves money first. A call that may have reached the provider counts as spent.
- PostgreSQL holds data, jobs, and events. No second system to run.
- FFmpeg runs as a separate program.
- Graphics are data for templates, never code from a model.
- Copying a style copies how a video is edited. Copying a face or voice stays off until the check in ROADMAP exists.

## Rules for merging

Each pull request gets a reviewer who did not write it and who runs it. Findings P0 to P2 block. Merge commits, not squash.

## Next

Merge in the order above. Then walk the whole journey in a real browser, look at every screen, and fix what that finds.
