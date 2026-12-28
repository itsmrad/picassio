# Updating

The database is brought up to date by itself when the new version starts.

**[Back up](backup-and-restore.md) first.** Without a backup you may not be able to [go back](#go-back).

Your projects, exports, links, and keys stay. A graphic such as a chart can look different afterwards,
because it is drawn anew each time. Videos you already exported do not change.

## See what is new

```sh
git fetch
git log --first-parent --format=%b HEAD..origin/main
```

This lists every change since your version. Also compare [.env.example](../.env.example) with your
settings file: new settings are optional unless it says otherwise.

## Docker Compose

```sh
git log -1 --format=%h
git pull
docker compose build
docker compose up --detach --wait
curl http://localhost:8787/api/ready
```

The first line shows the version you have now. Write it down, in case you want to go back. The server
keeps working while the new version is built, and stops for a few seconds when it changes over.

Build and start in two steps, as here. With `up --build`, Docker Compose can build the new version and
leave the old one running, for example after you changed a setting. If you run several workers, add
`--scale worker=3` (your number) to `up`.

Each update leaves the old image behind, about 1 GB. `docker image prune` deletes images without a
name that nothing uses, also those of other programs.

### Go back

An older version may not work with an updated database, so restore the backup too. **This deletes all
data on the server**, and what was made after the backup is lost. Check first that you have all three
backup files. Then, with the version you wrote down in place of `OLD_VERSION`:

```sh
git checkout OLD_VERSION
docker compose down --volumes
docker compose build
```

Then [restore](backup-and-restore.md#docker-compose). To update again later, run `git checkout main`
first.

## On your own computer

Stop Picassio with Ctrl+C and [back up](backup-and-restore.md#npm-run-dev-or-npm-start). Then:

```sh
git pull
bun install
npm run dev
```

On Linux, run `scripts/install-ffmpeg` before `npm run dev`: the tested FFmpeg version may have changed.
