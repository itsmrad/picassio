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

Open http://localhost:5173 and create an account. It lives in `./data` on your computer: no database,
cloud account, or API key is needed to edit and export.

To add AI, open Settings and save a key, or copy `.env.example` to `.env.local` and fill in what you
have. [Which keys do what](CREDENTIALS_REQUIRED.md).

## Work on it

Read [AGENTS.md](AGENTS.md). `npm run build`, `npm run check`, and `npm test` must pass.
