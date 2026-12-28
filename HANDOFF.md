# Handoff

For whoever continues. Read [ARCHITECTURE.md](ARCHITECTURE.md) first, then [PROGRESS.md](PROGRESS.md), [BLOCKERS.md](BLOCKERS.md), and [BACKLOG.md](BACKLOG.md).

## Start

```sh
bun install
npm run dev
```

It works without any settings: a database in a folder, files on disk, no keys. `npm run build`, `npm run check`, and `npm test` must pass before a merge. Set `TEST_DATABASE_URL` to also test against a real PostgreSQL, as CI does.

## Where things are

| To change | Look in |
|---|---|
| What a project can hold, and the edits that change it | `packages/core` |
| How a frame looks, in the preview and in the export | `packages/render`, `packages/graphics` |
| Routes, jobs, the agent, providers, whole videos | `apps/server/src` |
| The editor and all pages | `apps/web/src` |
| Settings of a server | `apps/server/src/env.ts`, `.env.example` |

## Good to know

- Tests that cost money run only with `LIVE_AI=1`.
- A new route needs `requireScope`, a line in `apps/server/src/reference/notes.ts`, and its answer in `reference.test.ts`. Tests fail without them.
- A new paid call goes through `services.spending`: reserve, mark as sent, then settle or write off.
- A new action in the editor goes through `useActions`, which puts it in the Ctrl+K menu, the list of keys, and the menus at once.
- When two branches add a migration, the later one deletes its own and generates it again.
- `npm run size --workspace @picassio/web` fails when a page grows by more than 10%. After a look at why, `-- --write` accepts it.
- Browser tests are slow on a busy machine. GitHub runs them all in about six minutes. When they fail, it keeps
  the recordings for five days as `failed-browser-tests`: open one with `npx playwright show-trace`.
- Two pull requests that each pass can break `main` together. Join `main` and check the types right before each merge.
- `shortcut:` in a comment marks a known limit and says when to replace it.

## Next step

Review and merge what is under "Open" in PROGRESS.md, then take the first item of BACKLOG.md that is not open.
