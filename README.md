# Picassio

A studio for making videos by asking for them, and by hand. Tell the agent what you want, or grab the
timeline and do it yourself: both change the same project, and every change can be undone.

[What it is and who it is for](PRODUCT.md) · [How it works](ARCHITECTURE.md) ·
[Why it is built this way](DECISIONS.md) · [What is done and what is next](ROADMAP.md)

## Run it

You need [Node](https://nodejs.org) 24 or newer, [bun](https://bun.sh) to install packages, and
[FFmpeg](https://ffmpeg.org) 7 or newer.

```sh
bun install
npm run dev
```

Open http://localhost:5173. Everything is kept in `apps/server/data` on your computer: no database,
cloud account, or key is needed. Picassio is being built in the open, so check
[what works today](ROADMAP.md) first.

To add AI, copy `.env.example` to `.env.local` and fill in what you have.
[Which keys do what](CREDENTIALS_REQUIRED.md).

On your own computer, the chat can also answer with Claude Code or Codex on your own subscription.
This is off until you set `LOCAL_AGENTS=true`. Check first that your provider's terms allow it.

## Guides

- **[Your first video](docs/first-video.md)**: from sign-up to the downloaded file
- [Getting started](docs/getting-started.md) · [Timeline](docs/timeline.md) ·
  [Captions and text](docs/captions-and-text.md) · [Media](docs/media.md) · [Sharing](docs/sharing.md)
- [Keys and spending limits](docs/keys-and-limits.md) ·
  [Connect your own program](docs/connect.md)
- [Your own server](docs/self-hosting.md) · [Backup and restore](docs/backup-and-restore.md) ·
  [Updating](docs/updating.md) · [Troubleshooting](docs/troubleshooting.md)
- For programmers: [first API call](docs/api.md) · [with fetch](docs/api-fetch.md) ·
  [Titles and captions](docs/captions-api.md) · [AI media](docs/generate.md) ·
  [Export and the agent](docs/export-and-agent.md) · [Live events](docs/events.md) ·
  [Webhooks](docs/webhooks.md) · [Limits and errors](docs/limits-and-errors.md)

## Work on it

Read [AGENTS.md](AGENTS.md). `npm run build`, `npm run check`, and `npm test` must pass.
