# Picassio

A studio for making videos by asking for them, and by hand. Tell the agent what you want, or grab the
timeline and do it yourself: both change the same project, and every change can be undone.

[What it is and who it is for](PRODUCT.md) · [How it works](ARCHITECTURE.md) ·
[Why it is built this way](DECISIONS.md) · [What is done and what is next](ROADMAP.md)

## Run it

You need [Node](https://nodejs.org) 24 or newer, [bun](https://bun.sh) to install packages, and on a
Mac [Homebrew](https://brew.sh), which the second step uses to install FFmpeg.

```sh
bun install
scripts/install-ffmpeg
npm run dev
```

Open http://localhost:5173. Everything is kept in `apps/server/data` on your computer: no database,
cloud account, or key is needed. Picassio is being built in the open, so check
[what works today](ROADMAP.md) first.

To add AI, copy `.env.example` to `.env.local` and fill in what you have.
[Which keys do what](CREDENTIALS_REQUIRED.md).

## Work on it

Read [AGENTS.md](AGENTS.md). `npm run build`, `npm run check`, and `npm test` must pass.
