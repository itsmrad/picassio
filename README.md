# Picassio

A studio for making videos by asking for them, and by hand. Tell the agent what you want, or grab the
timeline and do it yourself: both change the same project, and every change can be undone.

[What it is and who it is for](PRODUCT.md) · [How it works](ARCHITECTURE.md) ·
[Why it is built this way](DECISIONS.md) · [What is done and what is next](ROADMAP.md)

## Run it

You need git, [Node](https://nodejs.org) 24 or newer, and [bun](https://bun.sh), which installs
packages. On a new Ubuntu, run `sudo apt install git curl unzip xz-utils` first. Open a new terminal
after installing Node or bun.

```sh
git clone https://github.com/itsmrad/picassio.git
cd picassio
bun install
scripts/install-ffmpeg
npm run dev
```

`scripts/install-ffmpeg` is for Linux. On a Mac, run `brew install ffmpeg-full` instead (you need
[Homebrew](https://brew.sh)). On Windows, [install FFmpeg yourself](docs/getting-started.md#1-install).

After a few seconds the terminal shows `Local: http://localhost:5173/`. Open that address, create an
account, and choose **Open the sample**. Next: [your first video](docs/first-video.md).

- The account and everything you make stay in `apps/server/data` on your computer. No database, cloud
  account, or key is needed.
- `.env.local not found` in the terminal is fine: that file is only for keys and settings.
- To stop, press Ctrl+C in the terminal. To start again, run `npm run dev`.
- Something else? See [Troubleshooting](docs/troubleshooting.md).

To add AI, copy `.env.example` to `.env.local`, fill in what you have, and start again.
[Which keys do what](CREDENTIALS_REQUIRED.md).

On your own computer, the chat can also answer with Claude Code or Codex on your own subscription.
This is off until you set `LOCAL_AGENTS=true`. Check first that your provider's terms allow it.

## Guides

- **[Your first video](docs/first-video.md)**: from sign-up to the downloaded file
- [Getting started](docs/getting-started.md) · [Timeline](docs/timeline.md) ·
  [Captions and text](docs/captions-and-text.md) · [Media](docs/media.md) ·
  [Stock pictures and videos](docs/stock-media.md) · [Sharing](docs/sharing.md)
- [Keys and spending limits](docs/keys-and-limits.md) ·
  [Connect your own program](docs/connect.md) ·
  [Copy a style from videos](docs/styles.md) ·
  [Make a whole video from a topic](docs/whole-videos.md)
- [Your own server](docs/self-hosting.md) · [Backup and restore](docs/backup-and-restore.md) ·
  [Updating](docs/updating.md) · [Troubleshooting](docs/troubleshooting.md)
- For programmers: [first API call](docs/api.md) · [with fetch](docs/api-fetch.md) ·
  [Titles and captions](docs/captions-api.md) · [AI media](docs/generate.md) ·
  [Whole videos](docs/whole-videos-api.md) ·
  [Export and the agent](docs/export-and-agent.md) · [Live events](docs/events.md) ·
  [Webhooks](docs/webhooks.md) · [Limits and errors](docs/limits-and-errors.md)
- Measured: [how many people one server can serve](docs/performance.md) ·
  [models, teams of models, and styles](docs/benchmarks/results.md)

## Work on it

Read [AGENTS.md](AGENTS.md). `npm run build`, `npm run check`, and `npm test` must pass. `npm run e2e` runs
the browser tests. [Where things stand](PROGRESS.md) · [What to build next](BACKLOG.md)
