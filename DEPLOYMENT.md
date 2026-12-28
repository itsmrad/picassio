# Running Picassio

Picassio is one program and a Postgres database. The program has two jobs: the web server, and the
worker that does the slow work, such as imports and exports. `ROLE` picks one: `web`, `worker`, or `all`.

Step by step:

- [On your own computer](docs/getting-started.md). Without `DATABASE_URL`, the database and the media
  live in `apps/server/data`, and only one process can use them.
- [On one machine with Docker Compose](docs/self-hosting.md), with the `.env` file it needs and how to
  let others in.
- [Back up and restore](docs/backup-and-restore.md) · [Update, and go back](docs/updating.md)

`.env.example` lists every setting. This page has what is left: email, health, more machines, and Neon.

## Email

To confirm addresses and reset forgotten passwords, set `SMTP_URL` and `MAIL_FROM` to those of any mail
server. New people confirm their address before they can sign in. Accounts made before that keep working.
Without a mail server nobody can reset a password, and signing up tells whether an address has an
account. Begin `SMTP_URL` with `smtps://`, or add `?requireTLS=true` to it. Otherwise emails with reset
links may travel unencrypted. If an email could not be sent, the log says `email was not sent`.

## Is it running?

- `GET /api/health` answers when the web server runs. Use it to decide on a restart.
- `GET /api/ready` also checks the database, the storage, and that a worker is alive. It answers 503
  when the database or the storage does not work, and with `ROLE=all` also without a worker or FFmpeg. Use it to decide where to send people.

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
docker compose build
docker compose up --detach --no-deps web worker
```

Any other Postgres 17 or S3-compatible storage works the same way. For backups, use Neon's own restore for
the database, and turn on versions or copies for the bucket.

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
