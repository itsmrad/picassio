# Working on Picassio

Read `ARCHITECTURE.md` first.

- `npm run build`, `npm run check`, and `npm test` must pass before a pull request.
- `bun install` installs. `bun.lock` is the only lock file.
- Change a project only through `Op`s from `packages/core`.
- Every paid call goes through `services.spending`. Every query for user data filters by owner.
- Every new route gets `requireScope` from `apps/server/src/access`, or API keys cannot use it.
- A new table or column: edit `apps/server/src/db/schema.ts`, then `npx drizzle-kit generate --name <what>`
  in `apps/server`. If your branch clashes with a newer migration, delete yours and generate it again.
- Tests use the real thing where they can: real FFmpeg, real Postgres (`TEST_DATABASE_URL`), a real browser.
  Tests that cost money run only with `LIVE_AI=1`.
- Code reads like plain English. Comment only what the code cannot show. Mark a shortcut with
  `shortcut: <its limit>, <when to replace it>`.
- Text people see is short, plain, and says what to do next.
- Name no other product, company, or project we looked at for ideas: not in code, documents, commits, pull requests, or the app.
  Exceptions: providers and programs a user connects, packages we install, and licence notices that copied code or fonts require.
- Commits carry no AI attribution.
