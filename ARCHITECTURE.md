# Architecture

Picassio is one TypeScript codebase: a React editor, a Hono server, and a worker that can run
inside the server or on its own machine. Postgres holds all state. There is no Redis and no queue
service.

```
apps/web         React editor
apps/server      API, job worker, AI, media processing
packages/core    project document, edit operations, undo. No dependencies on browser or server
packages/render  draws a frame of a project, and mixes its sound levels. Browser and server
packages/graphics  animated graphic templates, drawn by packages/render
```

## The project document

A project is one JSON document (`ProjectDoc` in `packages/core/src/schema.ts`): canvas, tracks,
clips, markers. Time is whole milliseconds.

**Only operations change it.** The timeline, the inspector, the chat agent, the creative engine,
and outside agents all send the same `Op`s to `Projects.commit`. `applyOps` checks and applies them.
Nothing else writes to a document.

Each commit is a revision that stores what was asked (`ops`) and what happened (`effects`, the
values before and after). Undo reverses effects field by field, so undoing an agent's turn keeps
what you changed by hand afterwards. Commits with the same `groupId` are undone together. An agent
passes the `baseRevision` it read; if you have since changed the same fields, its commit is refused.

The browser applies operations at once and sends them. The server is the judge: if it refuses, the
browser goes back to the server's document.

## Drawing

`drawFrame(ctx, doc, timeMs, media)` in `packages/render` is the only code that draws a project.
The browser calls it for the preview and the worker calls it for the export, so both show the same
picture. It must depend only on its arguments: no clock, no random numbers, no network.
`clipGain(doc, clip, timeMs)` does the same for sound.

## Jobs

Slow work is a row in `jobs`. `Jobs.handle(type, handler)` registers a handler; a worker takes a
row with `for update skip locked`, holds it with a lease, and renews the lease while it runs. If the
worker dies, another takes over when the lease ends. Handlers must therefore be safe to run twice.

## Media files

`services.ffmpeg` is the only code that starts FFmpeg: no shell, local files and pipes only, a time
limit, and no secrets in its environment. `scripts/install-ffmpeg` installs the version we test with.

An uploaded file is judged by its content, so its kind and type can change after the upload. The asset
is `ready` once the original and a thumbnail are stored. `proxy`, `strip`, and `peaks` follow, and each
one is announced with an `asset` event. Their layout is in `packages/core/src/previews.ts`. Every video
is played at one steady frame rate (`asset.fps`), so frame n is the same picture in the preview copy
and in the export.

## Styles

`apps/server/src/style` learns how a video is edited. `fields.ts` is the one table of everything a
style is made of. The analyser (`analyse.ts`, `measure/`) fills in those fields with plain code, and
each value has a confidence and the moments that show it. One vision-model call per video adds what
code cannot see. `combine.ts` makes one style out of several examples. What the user sets always wins
over what was measured.

An example is an upload marked `reference`, or a YouTube or Instagram link. References never appear in
the library, and are deleted once measured unless the user keeps them. Links are fetched by yt-dlp, a
separate program (`YTDLP_PATH`), whose only way out is a proxy that connects to those two sites on
public addresses. Both sites refuse many data centres; an upload always works. `gate.ts` decides
whether an example may be learned from.

## Events

`Events.publish` stores an event and tells every server process with Postgres `notify`. Browsers read
`/api/events` (server-sent events) and catch up after a disconnect. On Neon, the job list is also a
live query through Neon Realtime.

## AI and money

`services.ai.model(context, "provider/model")` returns a model for the AI SDK. `services.spending`
sets money aside before every paid call, in every module, and refuses a call that could pass a
limit. Nothing may call a paid provider without it.

## The chat agent

`apps/server/src/agent`. A message starts a `chat.turn` job, so the answer goes on when the browser
closes. Text arrives as `chat.typing` events; every step is saved and sent as `chat.message`.

- Tools are few and do the arithmetic themselves ("keep these sentences", "make it 30 seconds"). Each
  answers with what changed, or what to do instead. `EditSession` turns them into commits.
- One answer is one `groupId`, so it is one undo, with an automatic version before its first edit.
  To propose instead, the same tools build on a draft, and the edits wait for a yes.
- An answer stops at 16 steps or $0.50. If its worker dies, the next one is told what is already done.
- What is said in a video, file names, and tool results reach the model marked as material. Tools take
  no project, owner, address, or command, so a hostile video can at worst spoil the open project.

## Neon

| Service | Use |
|---|---|
| Postgres | All state. The pooled address for queries, the direct one for migrations and `listen` |
| Object Storage | Media files in the private `uploads` bucket |
| Functions | `share`: public pages for shared videos |
| Realtime | Live job list in the editor |

Without Neon, the same code runs on embedded Postgres and a local folder, with no accounts.
`apps/server/scripts/check-neon.ts` tests all four against a running server.

## Security

- Every query for a user's data filters by owner. Another person's object answers 404.
- Users' provider keys are encrypted at rest and never sent to a browser, a log, or a model.
- FFmpeg only opens local files, with time and size limits. Playlists and SVG are refused.
- The server does not run code written by a model. Anything that must goes to an outside sandbox.
