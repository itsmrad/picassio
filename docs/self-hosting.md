# Running your own server

One machine with Docker and Compose is enough. All settings are in [.env.example](../.env.example). Email,
Neon, and more machines are in [DEPLOYMENT.md](../DEPLOYMENT.md).

## Start

Get the code, then in its folder:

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

This starts the web server, one worker, and Postgres. The first time takes a few minutes, and about
10 GB of free disk. Open http://localhost:8787.

Make `.env` only once. A second one has new secrets, which do not fit the data you have.

**Keep a copy of `.env` somewhere safe.** Without `ENCRYPTION_KEY`, saved provider keys cannot be
read again. `POSTGRES_PASSWORD` counts only the first time the database starts.

## Check it

```sh
curl http://localhost:8787/api/ready
docker compose logs --follow
```

```
{"ok":true,"database":true,"storage":true,"worker":true}
```

`ok` says whether people can use the server. With `"worker":false` they can, but uploads and exports
wait: look at `docker compose logs worker`.

## Stop and start

```sh
docker compose stop
docker compose start
```

Your data stays, also after `docker compose down`. Only `docker compose down --volumes` deletes it.

## Let other people in

The server only listens on the machine itself. Put a proxy with HTTPS in front of it, and set in
`.env`:

```
APP_URL=https://video.example.com
TRUSTED_PROXY=172.16.0.0/12,192.168.0.0/16
```

Then run `docker compose up --detach --wait` again. The proxy must add the caller's address to
`X-Forwarded-For`, let requests of 16 MB through, and not hold back answers from `/api/events`.

`APP_URL` must start with `https`. With `http`, sign-in cookies can be read on the way, and the server
warns about it when it starts.

**Anyone who can open the page can sign up.** With a [mail server](../DEPLOYMENT.md#email) they must confirm
their email address first. Without one they can work at once, but nobody can reset a forgotten password,
and the server says so when it starts.

## Useful settings

| Setting | Meaning |
|---|---|
| `STORAGE_LIMIT_GB` | Media one person may keep. Default 100, `0` for no limit |
| `WORKER_CONCURRENCY` | Jobs a worker does at a time. Exports leave one place free for shorter jobs. Beside them, long films get half as many places for their previews, and up to 4 new files are made usable. Default 3 |
| `SMTP_URL`, `MAIL_FROM` | Your mail server, to [confirm addresses and reset passwords](../DEPLOYMENT.md#email) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Adds "Continue with Google" |
| `WEBHOOK_ALLOW_PRIVATE` | `true` lets [webhooks](webhooks.md) call your own network. Keep it off if strangers can sign up |

For AI work, also add [provider keys](keys-and-limits.md#keys-for-ai-providers) to `.env`.

## Free pictures

On Linux with an Intel or AMD processor, the server can make pictures itself, for free:

```sh
scripts/install-pictures
```

It downloads 5.5 GB, and says what to add to `.env.local`. One picture takes about 3 minutes on 8 processor
cores, and 13 GB of free memory. The next one waits. Each person can make 20 in 24 hours: change that with
`LOCAL_PICTURES_A_DAY`. The check for real people needs a key for Anthropic, OpenAI, or Google Gemini, and costs
less than a cent, or your own Claude Code, which does it for free. This does not work in the Docker image yet.

## Free voices

The server speaks English itself, for free and without a key. It is used when a person has no key for a voice
service. The first voice downloads 160 MB, once. One line is spoken at a time, on 1 to 2 processor cores,
with about 1 GB of memory. Each person can make 500 lines in 24 hours: change that with
`LOCAL_VOICES_A_DAY`, or turn the voices off with `LOCAL_VOICES=false`. The check for real people still
needs a key for Anthropic, OpenAI, or Google Gemini. Other languages need a voice service.

## Films with 3D toys

The chat can write a story and film it with blocky 3D toys. A Chromium on the worker draws the pictures, so it
costs only processor time: a film of 30 seconds takes about 3 minutes on 6 free cores. The Docker image has
Chromium already.

That Chromium has no network and always runs in its own sandbox. Docker's usual rules do not allow this
sandbox, so `docker-compose.yml` uses `deploy/seccomp.json`: the same rules with three system calls more,
`clone`, `unshare`, and `chroot`. If you start the image another way, give it that file, for example with
`docker run --security-opt seccomp=deploy/seccomp.json`. Where the machine does not accept it, the chat says
that such films cannot be made, and everything else works.

| Setting | Meaning |
|---|---|
| `SCENES_BROWSERS` | How many Chromiums film one scene at the same time, each with about two cores. Default: a quarter of the cores, at most 4 |
| `SCENES_MEMORY_GB` | Memory for each. Default 1.5 |
| `SCENES_MINUTES_A_DAY` | Minutes that the server films for one person in 24 hours. Default 120 |
| `SCENES_CHROMIUM` | Another Chromium, by its full path |

Without Docker, run `npx playwright-core install --with-deps --only-shell chromium` in `apps/server`. Some
Linux systems let no program lock itself in. On your own computer you can then set `SCENES_SANDBOX=false`. A
server with `NODE_ENV=production` refuses that.

## More workers

When the machine has free processor cores:

```sh
docker compose up --detach --wait --scale worker=3
```

More web processes on the same machine hardly help: give the database its own machine, or add cores.
Request limits count per web process, so three processes allow three times as many. See
[how many people one server can serve](performance.md).

## Next

Set up [backups](backup-and-restore.md) before people use it. See also [updating](updating.md).
