# Updating

The database is brought up to date by itself when the new version starts.

**[Back up](backup-and-restore.md) first.** An older version cannot use an updated database: to go
back, check out the old code **and** restore the backup.

## Docker Compose

```sh
git pull
docker compose up --build --detach --wait
curl http://localhost:8787/api/ready
```

If you run several workers, add `--scale worker=3` (your number) again.

## On your own computer

Stop Picassio with Ctrl+C, then:

```sh
git pull
bun install
npm run dev
```

On Linux, run `scripts/install-ffmpeg` too: the tested FFmpeg version may have changed.

## Read the notes

Before you update, look at [ROADMAP.md](../ROADMAP.md) for what changed, and compare
[.env.example](../.env.example) with your settings file.
