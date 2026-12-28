# Troubleshooting

## Ask the server first

```sh
curl -s http://localhost:8787/api/ready
```

A healthy server answers:

```json
{"ok":true,"database":true,"storage":true,"worker":true,"ffmpeg":true}
```

A `false` shows which part to fix. With Docker Compose, `ffmpeg` is not in the answer. The server's
messages are in the terminal, or in `docker compose logs`.

## `"ffmpeg":false`, or "We could not process this file"

Picassio cannot run FFmpeg. Run `scripts/install-ffmpeg`, or
[install it yourself](getting-started.md#1-install), and start again. Then upload the file again.

If `ffmpeg` is `true`, the file itself may be damaged. Try playing it in another player.

## "Port 8787 is in use", or `listen EADDRINUSE: address already in use`

Another program, often an older Picassio, uses the port. Stop it, or choose another port:

```sh
PORT=8800 API_URL=http://localhost:8800 npm run dev
```

If it is port 5173, the one of the page:

```sh
WEB_PORT=5180 APP_URL=http://localhost:5180 npm run dev
```

With Docker Compose, set `WEB_PORT` and `APP_URL` in `.env`.

## "Add a key for ... in Settings"

Open **Settings**, then **Your keys**, and add the
[key](keys-and-limits.md#keys-for-ai-providers) that the message names.

## Signing in does not work

If you see **Invalid origin**, open the page at exactly the address in `APP_URL` (default http://localhost:5173 with `npm run dev`,
http://localhost:8787 with Docker). `127.0.0.1` is not the same as `localhost`.

## You forgot your password

On the sign-in page, choose **Forgot password?** A link to choose a new one comes by email. It works
once, for one hour. With `npm run dev` and no mail server, the link is written in the terminal. On your
own server, set `SMTP_URL` and `MAIL_FROM` to [send email](../DEPLOYMENT.md).

A new password signs you out everywhere, stops your API keys, pauses your webhooks, and removes the
key of your own AI service, if you added one. Links you shared still work.

## "Not saved"

- **No connection, keep this tab open**: your changes are sent when the server answers again.
- **Sign in again, keep this tab open**: sign in. Your changes are then saved.

## A graphic says "Can't be shown"

This version cannot draw it. Reload the page, or [replace the graphic](captions-and-text.md#titles-and-graphics).

## A film says "it has no Chromium"

Films with 3D toys are drawn by a browser without a window. Install it once with
`npx playwright-core install --only-shell chromium` in `apps/server`, then press **Film it again**. The Docker
image has its own.

## An upload stops

It continues by itself when the connection returns. If Picassio asks for the file again, choose
exactly the same file. Behind a proxy, allow requests of 16 MB.

## Changes from elsewhere do not appear

A proxy may hold back `/api/events`. Turn off buffering for that address.

## `AUTH_SECRET and ENCRYPTION_KEY must be set in production`

Add both to your settings. Make each with `openssl rand -base64 32`. Keep them: changing
`ENCRYPTION_KEY` makes saved provider keys unreadable.

## `ROLE=web and ROLE=worker need DATABASE_URL`

The built-in database works for one process only. Set `DATABASE_URL` to a Postgres server.

## `Another server is using the database`

Picassio already runs with this built-in database. Stop that one first, or set `DATABASE_URL` to a
Postgres server.

## API errors

See [limits and errors](limits-and-errors.md).
