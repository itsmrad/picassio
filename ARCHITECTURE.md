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
A handler registered with `waits: true` mostly waits for an outside service; those run many at a time
and do not take a place from renders. `stopped` cleans up after a job that failed or was cancelled.

## Events

`Events.publish` stores an event and tells every server process with Postgres `notify`. Browsers read
`/api/events` (server-sent events) and catch up after a disconnect. On Neon, the job list is also a
live query through Neon Realtime.

## AI and money

`services.ai.model(context, "provider/model")` returns a model for the AI SDK. `services.spending`
sets money aside before every paid call, in every module, and refuses a call that could pass a
limit. Nothing may call a paid provider without it.

A person's own key (`ai/keys.ts`) comes before this server's, and a broken one never falls back to it.
If a model cannot answer, the person's fallback models are tried, but never once it has begun to.
Addresses that people type go through `public-fetch.ts`, which reaches only the public internet.

`services.generate` makes pictures, video, voices, music, and sounds. `generate/catalog.ts` lists the
models with their limits and prices. The asset exists at once as "processing"; `assets.generation`
keeps the request, so it can be repeated or varied. Once a provider has taken a request, that is
written down before anything else happens, so a second worker asks for the result instead of paying
again. Money goes back only when the provider cannot have charged.

`services.speech` says a text aloud and writes down what is said, both with the time of every word.
Without a key for a provider, English is written down on this machine. The model for that (Whisper
base, Apache 2.0) is downloaded to `MODELS_DIR` when somebody first needs it, about 210 MB, and every
file must have the checksum in `speech/whisper.ts`. It runs in its own process, one transcript at a time,
and that process ends after a minute without work. It writes made-up English for other languages, so
English has to be chosen, and other languages ask for a provider's key.

`services.stock` finds free pictures, clips, and sounds from Pexels, Pixabay, and Openverse. Only what
may be changed and sold is shown. Title, author, and licence in `assets.attribution` come from the
source and never from a browser. Show them wherever results are listed. One person gets so many
searches a day with a key that everybody shares.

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
