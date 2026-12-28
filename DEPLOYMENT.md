# Running Picassio

Picassio is one program and a Postgres database. The program has two jobs: the web server, and the
worker that imports media. `ROLE` picks one: `web`, `worker`, or `all`.

## On your computer

You need Node 24 and Bun.

```sh
bun install
scripts/install-ffmpeg
npm run dev
```

There is nothing to set up. Without `DATABASE_URL`, the database and the media live in
`apps/server/data`. Only one process can use that database.

## On one machine

You need Docker with Compose. Put this in `.env`, beside `docker-compose.yml`:

```sh
cat > .env <<END
APP_URL=http://localhost:8787
POSTGRES_PASSWORD=$(openssl rand -hex 24)
AUTH_SECRET=$(openssl rand -base64 32)
ENCRYPTION_KEY=$(openssl rand -base64 32)
END
chmod 600 .env
docker compose up --build --detach --wait
```

Open http://localhost:8787. `.env.example` lists the other settings; add them to the same file. Then run
`docker compose up --detach --wait` again. `docker compose stop` and `docker compose start` keep all data;
only `docker compose down --volumes` deletes it.

**Keep a copy of `.env` somewhere safe.** Without `ENCRYPTION_KEY`, the provider keys people saved
cannot be read again. `POSTGRES_PASSWORD` counts only the first time the database starts.

### Let others in

The server listens on this machine only. Put a proxy with HTTPS in front of it, then:

- Set `APP_URL` to the public address, such as `https://video.example.com`.
- Set `TRUSTED_PROXY=172.16.0.0/12,192.168.0.0/16`, the ranges Docker uses. Otherwise everyone shares
  one sign-in limit. The proxy must add the caller's address to `X-Forwarded-For`.
- Let requests of 16 MB through, and do not hold back answers from `/api/events`: they stay open.

Anyone who can open the page can sign up.

### Email

To confirm addresses and reset forgotten passwords, set `SMTP_URL` and `MAIL_FROM` to those of any mail
server. New people confirm their address before they can sign in. Accounts made before that keep working.
Without a mail server nobody can reset a password, and signing up tells whether an address has an
account. Begin `SMTP_URL` with `smtps://`, or add `?requireTLS=true` to it. Otherwise emails with reset
links may travel unencrypted. If an email could not be sent, the log says `email was not sent`.

### Update

Back up first. Then `git pull`, `docker compose build`, and `docker compose up --detach --wait`. The
database is brought up to date at the start. Do not use `up --build` here: it can leave the old version
running. To go back to an older version, build it again and restore the backup:
[how](docs/updating.md#go-back).

## Is it running?

- `GET /api/health` answers when the web server runs. Use it to decide on a restart.
- `GET /api/ready` also checks the database, the storage, and that a worker is alive. It answers 503
  when the database or the storage does not work. Use it to decide where to send people.

Logs are one JSON object a line: `docker compose logs --follow`. They leave out keys, cookies, and
passwords.

## More workers

On the same machine: `docker compose up --detach --scale worker=3`. Each worker does
`WORKER_CONCURRENCY` jobs at a time, 3 unless you change it. If a worker dies, another one takes over
its jobs.

On another machine, run the same image with `ROLE=worker` and the same `DATABASE_URL`, `ENCRYPTION_KEY`,
`AUTH_SECRET`, and storage settings. **All machines must share the folder `/data`**, for example on a
network disk, even when media is kept in S3: uploads arrive there. Nobody has tested this yet.

## Neon

Neon can hold the database and the media. [CREDENTIALS_REQUIRED.md](CREDENTIALS_REQUIRED.md) says how to
get the values. Add them to `.env`: `DATABASE_URL` (the pooled address), `DATABASE_URL_UNPOOLED` (the
direct one), `S3_BUCKET`, and the `AWS_*` values. Then leave out the local database:

```sh
docker compose up --build --detach --no-deps web worker
```

Any other Postgres 17 or S3-compatible storage works the same way.

## Backups

Save the database first and the media second. A deleted file stays for 7 days, so every file the
database knows is then still there.

```sh
docker compose exec -T database pg_dump --username picassio --format custom picassio > picassio.dump
docker compose exec -T worker tar --create --directory /data files > picassio-media.tar
```

Move both files somewhere else, and keep them private.

To restore, on a machine with the same `.env` and no data yet:

```sh
docker compose up --detach --wait database
docker compose exec -T database pg_restore --username picassio --dbname picassio --exit-on-error < picassio.dump
docker compose run --rm --no-deps -T worker tar --extract --directory /data < picassio-media.tar
docker compose up --detach --wait
```

Uploads that had not finished are not in the backup. With Neon, use its own restore for the database, and
turn on versions or copies for the bucket.

## How much it can take

| Measured | Result |
| --- | --- |
| Import of 1080p video, with its small preview copy | 1.2 seconds of processor time for each second of video |
| Memory of a worker with two imports at once | 1.3 GB at most, file cache included |
| Memory of a web server or worker with nothing to do | 105 MB each |
| Following a speaker to change the shape of a video | 60 seconds of video in 20 seconds, on a busy machine |
| Drawing a 1080p frame with a title and captions | 13 ms |

- **Processor first.** One worker with two imports kept about five cores busy. On a machine that was
  already full, three workers were no faster than one. Add workers when cores are free, or on
  another machine.
- **Database connections.** Each web server and each worker opens up to 11.
- **Several web servers** work, with the same shared folder as workers on other machines. Each counts requests
  a minute by itself, so the limits grow with their number.
- **Disk.** People may keep 100 GB each. Change that with `STORAGE_LIMIT_GB`.
