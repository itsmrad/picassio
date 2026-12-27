# Handoff

For whoever continues. Read in this order: [ARCHITECTURE.md](ARCHITECTURE.md), [PROGRESS.md](PROGRESS.md), [BLOCKERS.md](BLOCKERS.md), [BACKLOG.md](BACKLOG.md).

## Start

```sh
bun install
cp .env.example .env.local   # works empty: local database and disk storage
npm run dev
```

`npm run build`, `npm run check`, and `npm test` must pass before a merge. Set `TEST_DATABASE_URL` to also test against a real PostgreSQL.

## Good to know

- Tests that cost money run only with `LIVE_AI=1`.
- When two branches add a migration, the later one deletes its own and generates it again.
- A new route needs `requireScope`. `apps/server/test/access.test.ts` lists every route without one and fails.
- A new paid call goes through `services.spending`: reserve, mark as sent, then settle or write off.
- Later pull requests are stacked. Merge the lowest first, then merge `main` into the next.
- Reviewers' small leftovers are in BACKLOG.md, with file names.

## Next step

Take the first open item in PROGRESS.md under "Open, in merge order".
