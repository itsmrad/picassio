<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/readme/banner-light.svg">
    <img src="docs/images/readme/banner-light.svg" alt="Picassio" width="820">
  </picture>
</p>

<p align="center">
  <strong>A studio for making videos by asking for them, and by hand.</strong>
  <br>
  Tell the agent what you want, or take the timeline and do it yourself.
  <br><br>
  <a href="docs/first-video.md">Your first video</a>
  &middot;
  <a href="#documents">Documents</a>
  &middot;
  <a href="https://github.com/itsmrad/picassio/issues">Issues</a>
  &middot;
  <a href="#roadmap">Roadmap</a>
</p>

<p align="center">
  <a href="https://github.com/itsmrad/picassio/actions/workflows/ci.yml"><img src="https://github.com/itsmrad/picassio/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI on main"></a>
  <img src="https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white" alt="TypeScript 7">
  <a href="https://github.com/itsmrad/picassio/commits/main"><img src="https://img.shields.io/github/commit-activity/m/itsmrad/picassio" alt="Commits a month"></a>
  <a href="#contributing"><img src="https://img.shields.io/badge/pull_requests-welcome-brightgreen" alt="Pull requests welcome"></a>
</p>

## Contents

- [About the project](#about-the-project)
- [Screenshots](#screenshots)
- [Built with](#built-with)
- [Architecture](#architecture)
- [Engineering facts](#engineering-facts)
- [Getting started](#getting-started)
- [Testing](#testing)
- [Deployment](#deployment)
- [Repository structure](#repository-structure)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

## About the project

<p align="center">
  <img src="docs/images/readme/editor.webp" alt="The editor: the chat on the left, the video in the middle, graphics on the right, and the timeline below" width="900">
</p>

Picassio is a video editor in the browser, with an agent that uses the same tools as you. Ask for a
change in the chat, or drag the clip yourself: both edit one project, you see every change at once, and
each one can be undone. It runs on your own computer or server. Editing and exporting need no key and no
cloud account.

### What it does today

**Edit**

- **By asking and by hand.** An answer in the chat is one step to undo, or a suggestion that waits for
  your yes. [Tools of the agent](apps/server/src/agent/tools) · [first video](docs/first-video.md)
- **Timeline and preview.** Tracks, trims, transitions, speed, markers, comments, and keyboard shortcuts,
  on a phone too. The preview and the export are drawn by the same code.
  [Guide](docs/timeline.md) · [drawing code](packages/render/src/frame.ts)
- **Captions and edits by words.** Cut a word from the text and it is cut from the video. Captions can be
  translated, and subtitle files go in and out. [Guide](docs/captions-and-text.md) ·
  [translation](apps/server/src/smart/translate.ts)
- **Smart edits.** Cut pauses and filler words, clean up a voice, follow the speaker into a new shape, and
  find the best moments of a long video, each as its own project.
  [Guide](docs/timeline.md#one-click-edits)
- **Graphics.** Animated titles, charts, maps, drawn people, and more, in several themes.
  [Templates](packages/graphics/README.md)
- **Green screen.** Make one colour of a video or picture see-through.
  [Guide](docs/timeline.md#green-screen)

**Make**

- **A whole video from a topic.** Models write a script, you change it, and the scenes land on your
  timeline as an ordinary project. [Guide](docs/whole-videos.md)
- **A style from videos you like.** Picassio measures how they are edited and edits your project that way.
  It works well for some styles and hardly for others: [what we measured](docs/benchmarks/style.md).
  [Guide](docs/styles.md)
- **Pictures, video, voices, music, and sounds with AI.** The price is shown first. Requests to show or
  speak as a real person are refused. [Guide](docs/generate.md) ·
  [models](apps/server/src/generate/catalog.ts)
- **Free stock.** Search Pexels, Pixabay, and Openverse, with the author and licence of each file.
  [Guide](docs/stock-media.md)
- **Recording.** Your voice over the video, your camera, or your screen. [Guide](docs/media.md#recording)

**Share**

- **Export.** MP4, WebM, GIF, MP3, WAV, or a picture. The export window also writes a title, a
  description, tags, and chapters, and makes a cover. It posts nothing.
  [Guide](docs/first-video.md#5-export-and-download) · [code](apps/server/src/smart/publish.ts)
- **Public links.** Anyone with the link can watch, and comment if you allow it. A style can be shared
  too. [Videos](docs/sharing.md) · [styles](docs/styles.md#share-a-style)
- **Take it with you.** A project leaves as a zip with its media, captions, and timeline files for other
  editors. [Guide](docs/getting-started.md#4-make-a-project)

**Control**

- **Your own keys and spending limits.** Every paid call sets money aside first and is refused if it could
  pass a limit. [Guide](docs/keys-and-limits.md)
- **API keys, MCP, and webhooks.** Your programs use the same routes and tools as the app.
  [First call](docs/api.md) · [connect a program](docs/connect.md) · [webhooks](docs/webhooks.md)
- **Claude Code and Codex in the chat**, with your own subscription, on your own computer only. Off until
  you turn it on. [Guide](docs/connect.md#your-own-program-in-the-chat)
- **Deleting your account** deletes your projects, files, and links with it.
  [What goes, and how](ARCHITECTURE.md#deleting-an-account)

### What is not proven yet

- No picture or video was made with a real provider yet, only with a stand-in in the tests. The same goes
  for music made to order. Voices, sounds, and transcripts did run with the real ones.
- No real model has made a whole video through the app's own screens yet. The ones we
  [measured](docs/benchmarks/results.md) were started by a script or through the API.
- Stock search never ran with real Pexels or Pixabay keys.
- No real model has translated captions yet, so nobody has judged the translations.
- Models from OpenAI, Google, and OpenRouter are built from their documents and were never called.
- There is no public website. Nobody has run Picassio for many people on the internet.

[Blockers](BLOCKERS.md) says what is needed to change this.

## Screenshots

Made with the app and made-up projects. A script answered in place of a language model.

| | |
|---|---|
| <img src="docs/images/readme/script.webp" alt="A script with four scenes in the panel on the left, ready to be changed"> | <img src="docs/images/readme/whole-video.webp" alt="The finished scenes in the panel and on the timeline"> |
| **A whole video:** the script, before anything is made | **The same video**, on the timeline |
| <img src="docs/images/readme/captions.webp" alt="The words of the video in the Captions panel, and a caption over the picture"> | <img src="docs/images/readme/style.webp" alt="The values of a style: captions, colours, and pace"> |
| **Captions and words** | **A style** and its values |
| <img src="docs/images/readme/export.webp" alt="The export window with the format, the chapters, and a cover"> | <img src="docs/images/graphics/charts.jpg" alt="Four charts in four themes, each at three moments"> |
| **Export**, and what you need to publish | **Graphics** in four themes, at three moments |

More are in the [guides](#documents).

## Built with

| Area | Technology |
|---|---|
| Editor | [React 19](https://react.dev), [Vite](https://vite.dev), [Tailwind CSS 4](https://tailwindcss.com), [Radix UI](https://www.radix-ui.com), [Zustand](https://zustand.docs.pmnd.rs), [TanStack Query](https://tanstack.com/query), [Mediabunny](https://mediabunny.dev) |
| Server | [Node 24](https://nodejs.org), [Hono](https://hono.dev), [Zod](https://zod.dev), [Better Auth](https://www.better-auth.com), [Pino](https://getpino.io) |
| Data | [PostgreSQL](https://www.postgresql.org) with [Drizzle](https://orm.drizzle.team), or [PGlite](https://pglite.dev) inside the server. Files in a folder or in S3-compatible storage. [Neon](https://neon.com) if you like |
| Pictures and sound | [FFmpeg](https://ffmpeg.org), and the canvas of the browser and of [@napi-rs/canvas](https://github.com/Brooooooklyn/canvas) |
| AI | [AI SDK](https://ai-sdk.dev) for Anthropic, OpenAI, Google, OpenRouter, or a service of your own; [fal](https://fal.ai), [ElevenLabs](https://elevenlabs.io), and [Sarvam](https://www.sarvam.ai) for media; [Transformers.js](https://huggingface.co/docs/transformers.js) for free English transcripts on the server |
| Programs | [Model Context Protocol](https://modelcontextprotocol.io) |
| Tests and checks | [Vitest](https://vitest.dev), [Playwright](https://playwright.dev) with axe-core, [Biome](https://biomejs.dev), [TypeScript 7](https://www.typescriptlang.org) |

## Architecture

The short version. [ARCHITECTURE.md](ARCHITECTURE.md) has the rules and the reasons.

### System overview

```mermaid
flowchart LR
  browser["Browser<br/>React editor"]
  viewer["People with a public link"]
  program["Your programs<br/>API key, or MCP"]

  subgraph picassio["Picassio: one program, ROLE = all, web, or worker"]
    web["Web server<br/>Hono: API, events, pages"]
    worker["Worker<br/>imports, answers, whole videos, exports"]
  end

  db[("Postgres<br/>projects, jobs, events, money")]
  files[("Files<br/>a folder or S3")]
  ffmpeg["FFmpeg"]
  ai["AI providers"]
  stock["Free stock"]
  hook["Your webhook address"]

  browser -- "edits, uploads, questions" --> web
  web -- "events" --> browser
  viewer --> web
  program --> web
  web --> db
  web --> files
  web -- "adds jobs" --> db
  web -- "searches" --> stock
  db -- "next job" --> worker
  worker --> files
  worker --> ffmpeg
  worker -- "money set aside first" --> ai
  worker -- "signed messages" --> hook
```

A project is one JSON document, and only `Op`s change it: the timeline, the agent, and your programs all
send the same ones. There is no queue service. Jobs are rows in Postgres that a worker holds for a while,
so another worker takes over when one dies.

### From a message in the chat to a changed project

```mermaid
sequenceDiagram
  autonumber
  actor P as Person
  participant B as Browser
  participant S as Web server
  participant D as Postgres
  participant W as Worker
  participant M as Model

  P->>B: "Make the music quieter"
  B->>S: POST /api/chats/:id/messages
  S->>D: Save the message and a chat.turn job
  W->>D: Take the job
  loop Up to 16 steps or $0.50
    W->>D: Set money aside
    W->>M: The conversation and the tools
    M-->>W: Words, or a tool to use
    alt Edit
      W->>D: Commit Ops as one revision
      D-->>B: Event: the project changed
    else Suggest
      W->>W: Keep the Ops on a draft
    end
  end
  W->>D: Save the answer
  D-->>B: Event: the answer is ready
  opt Suggest
    P->>B: Apply
    B->>S: Accept
    S->>D: Commit the Ops
  end
```

Events go through the web server, which sends them to the browser. The first edit of an answer saves a
version of the project, and all its edits are one undo. If somebody else changes the project meanwhile, the
agent has to read it again before it edits. The code is in
[`turn.ts`](apps/server/src/agent/turn.ts), [`session.ts`](apps/server/src/agent/session.ts), and
[`projects/service.ts`](apps/server/src/projects/service.ts).

### A whole video from a topic

```mermaid
flowchart TB
  brief["Brief, length, and spending limit"] --> long{"Longer than<br/>about 5 minutes?"}
  long -- "no" --> plan["The lead model writes the script"]
  long -- "yes" --> outline["The lead writes an outline"]
  outline --> chapters["Chapters, one after another,<br/>each by a writer who has read the ones before"]
  chapters --> script["Code joins them into one script"]
  plan --> person{"You read it and change it"}
  script --> person
  person --> cast["Code hands out the scenes"]
  cast --> voice["A voice for each scene<br/>or none"]
  voice --> draw["Models fill in the graphics<br/>a team: 3 scenes at a time, side by side"]
  draw --> picture["Generated pictures or clips<br/>if you asked for them"]
  draw --> assemble["Code sets the times and puts it<br/>on the timeline, in one commit"]
  picture --> assemble
  assemble --> team{"Made by a team?"}
  team -- "no" --> ready["Your project"]
  team -- "yes" --> review["Another model watches it"]
  review -- "nothing to change" --> ready
  review -- "names scenes" --> again["Those scenes are drawn again"]
  again --> ready
```

A short video is made by one strong model. From about nine scenes, a team makes it: a strong model writes,
small ones draw, and a third looks at the result. [Why](docs/benchmarks/swarm-evaluation.md). Code checks
every answer of a model. Each step is saved, so a run can stop at its limit, go on, or make one scene again.
The code is in [`studio.ts`](apps/server/src/studio/studio.ts) and
[`mode.ts`](apps/server/src/studio/mode.ts).

### Export

```mermaid
flowchart LR
  ask["Export"] --> snapshot["The project as it is now<br/>is saved, with a job"]
  snapshot --> fetch["The worker gets the files"]
  fetch --> sound["Sound is mixed<br/>for the whole length"]
  fetch --> parts["Pictures are drawn in parts of up to<br/>20 seconds, in several threads"]
  parts --> join["The parts are joined with the sound,<br/>without encoding the picture again"]
  sound --> join
  join --> asset["The file, in your media"]
  asset --> tell["Event and webhook"]
```

This is the way of an MP4 or WebM. Finished parts stay on disk, so a second try goes on from them. The code
is in [`export.ts`](apps/server/src/media/export.ts).

## Engineering facts

<!-- facts -->
Counted at commit `2ddd9928a` of 2026-12-28.

| What | How many |
|---|--:|
| Lines of TypeScript in the app | 95,611 |
| Lines of tests | 50,786 |
| Unit and server tests | 1552 in 138 files |
| Browser tests | 303 in 46 files |
| Kinds of edit (`Op`) | 20 |
| Tools of the chat agent | 25 |
| Graphic templates and themes | 28 and 8 |
| Music and effects that come with it | 26 |
| Things a style can hold, and ready-made styles | 68 and 7 |
| Languages for translated captions | 31 |
| Language models and media models offered | 9 and 20 |
| Database tables | 25 |
| Agreed size of the start page, compressed | 150 kB |
| Agreed size of the editor, compressed | 276 kB |
<!-- /facts -->

`scripts/readme-facts` counts these, and `scripts/readme-facts --write` puts them here. Nothing checks them,
so they are as old as the commit above. A test that runs for a list of cases counts once. How many people
one server can serve is in [performance](docs/performance.md).

## Getting started

### What you need

- git, [Node](https://nodejs.org) 24 or newer, and [bun](https://bun.sh), which installs packages. On a new
  Ubuntu, run `sudo apt install git curl unzip xz-utils` first. Open a new terminal after installing Node
  or bun.
- FFmpeg, which the steps below install.
- No database, cloud account, or key.

### Run it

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

- The account and everything you make stay in `apps/server/data` on your computer.
- `.env.local not found` in the terminal is fine: that file is only for keys and settings.
- To stop, press Ctrl+C in the terminal. To start again, run `npm run dev`.
- Something else? See [Troubleshooting](docs/troubleshooting.md).

### Add AI

Copy [`.env.example`](.env.example) to `.env.local`, fill in what you have, and start again. Or add your
keys in the app, under **Settings**, **Your keys**. You need only the keys for what you want to make:

| Key | For |
|---|---|
| Anthropic | The agent in the chat, whole videos, and the check before anything is made |
| ElevenLabs or Sarvam | Voices, and transcripts in many languages. English transcripts are free without a key |
| fal | Pictures, video, and music |
| OpenAI or Google Gemini | Pictures without fal, and other models in the chat |
| Pexels, Pixabay | Free stock |

[What each key costs and which access to give it](CREDENTIALS_REQUIRED.md).

On your own computer, the chat can also answer with Claude Code or Codex on your own subscription.
This is off until you set `LOCAL_AGENTS=true`. Check first that your provider's terms allow it.

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts the server and the editor, and restarts them when code changes |
| `npm run build` | Checks the types and builds the editor |
| `npm run start` | Runs the server with the built editor |
| `npm run check` | Lint and format check |
| `npm run fix` | Repairs what the check can repair |
| `npm run typecheck` | Checks the types only |
| `npm test` | Unit and server tests |
| `npm run e2e` | Browser tests |
| `npm run test:live` | Tests with real AI providers. **Costs money** |

## Testing

| Layer | Tool | Where | Run |
|---|---|---|---|
| Project document, drawing, graphics | Vitest | `packages/*/test` | `npm test` |
| Server, with a real FFmpeg and an embedded database | Vitest | `apps/server/test` | `npm test` |
| Server, on a real Postgres | Vitest | The same, with `TEST_DATABASE_URL` set | `npm test` |
| The app in a real browser, with stand-ins for AI | Playwright, axe-core | `apps/web/e2e` | `npm run e2e` |
| Real AI providers | Vitest | `apps/server/test/live.test.ts` | `npm run test:live` |

The browser tests need a browser once: `cd apps/web && npx playwright install chromium-headless-shell`.

[CI](.github/workflows/ci.yml) runs three jobs on every pull request and on `main`: lint, types, build, page
size, and all unit and server tests, some of them again on PostgreSQL 17; the browser tests; and a build of
the Docker image that is then [started and used](scripts/test-image). It never calls a paid provider.

## Deployment

One Docker image is the web server and the worker. With Docker Compose, it runs on one machine with
Postgres. Start with [your own server](docs/self-hosting.md), then read
[backup and restore](docs/backup-and-restore.md) and [updating](docs/updating.md). Email, health checks, more
workers, and Neon are in [DEPLOYMENT.md](DEPLOYMENT.md).

## Repository structure

```text
.
├── apps/
│   ├── web/                 # The editor and all pages
│   │   ├── src/             # chat, timeline, preview, dock (side panels), export, styles-ui, ...
│   │   └── e2e/             # Browser tests, and the stand-ins for AI
│   └── server/              # API, worker, AI, and media
│       ├── src/
│       │   ├── agent/       # The chat agent, its tools, and MCP
│       │   ├── studio/      # Whole videos from a topic
│       │   ├── style/       # Learning and using a style
│       │   ├── smart/       # Reframe, clean voice, best moments, translation, text to publish
│       │   ├── generate/    # Pictures, video, voices, music, sounds
│       │   ├── speech/      # Voices and transcripts
│       │   ├── media/       # FFmpeg, imports, exports
│       │   ├── access/      # API keys, scopes, limits, deleting an account
│       │   ├── ai/          # Models, provider keys, spending
│       │   └── ...          # routes, projects, jobs, assets, stock, share, webhooks, db
│       ├── drizzle/         # Database migrations
│       └── library/         # Music and effects that come with it
├── packages/
│   ├── core/                # The project document, its edits, and undo
│   ├── render/              # Draws a frame, in the browser and on the server
│   └── graphics/            # Animated graphic templates
├── scripts/                 # Installs FFmpeg and yt-dlp, tests the image, counts the facts above
└── docs/                    # Guides, measurements, and pictures
```

### Documents

| For | Read |
|---|---|
| Everybody | [What it is and who it is for](PRODUCT.md) · [Your first video](docs/first-video.md) · [Getting started](docs/getting-started.md) · [Troubleshooting](docs/troubleshooting.md) |
| Editing | [Timeline](docs/timeline.md) · [Captions and text](docs/captions-and-text.md) · [Media](docs/media.md) · [Stock pictures and videos](docs/stock-media.md) · [Sharing](docs/sharing.md) |
| Making | [A whole video from a topic](docs/whole-videos.md) · [Copy a style from videos](docs/styles.md) · [Keys and spending limits](docs/keys-and-limits.md) · [Which keys do what](CREDENTIALS_REQUIRED.md) |
| Running a server | [Your own server](docs/self-hosting.md) · [Running Picassio](DEPLOYMENT.md) · [Backup and restore](docs/backup-and-restore.md) · [Updating](docs/updating.md) |
| Your programs | [Connect your own program](docs/connect.md) · [First API call](docs/api.md) · [with fetch](docs/api-fetch.md) · [Titles and captions](docs/captions-api.md) · [AI media](docs/generate.md) · [Whole videos](docs/whole-videos-api.md) · [Export and the agent](docs/export-and-agent.md) · [Live events](docs/events.md) · [Webhooks](docs/webhooks.md) · [Limits and errors](docs/limits-and-errors.md) |
| Working on the code | [Rules](AGENTS.md) · [How it works](ARCHITECTURE.md) · [Why it is built this way](DECISIONS.md) · [Handoff](HANDOFF.md) · [Graphic templates](packages/graphics/README.md) |
| Where it stands | [Progress](PROGRESS.md) · [Roadmap](ROADMAP.md) · [What to build next](BACKLOG.md) · [Blockers](BLOCKERS.md) |
| Measured | [How many people one server can serve](docs/performance.md) · [Models and teams of models](docs/benchmarks/results.md) · [How close a style comes](docs/benchmarks/style.md) |

## Roadmap

None of this is in Picassio yet. A number is an open pull request.

- **Clips from a long video in one press**, on a page of finished clips
  ([#318](https://github.com/itsmrad/picassio/pull/318), [#322](https://github.com/itsmrad/picassio/pull/322))
- **A video made like another one**, shot by shot
  ([#323](https://github.com/itsmrad/picassio/pull/323), [#332](https://github.com/itsmrad/picassio/pull/332))
- **Working with others:** invitations and roles
  ([#264](https://github.com/itsmrad/picassio/pull/264), [#274](https://github.com/itsmrad/picassio/pull/274))
- **The background taken away behind a person** ([#267](https://github.com/itsmrad/picassio/pull/267))
- **A record of what was made with AI, and reports about public links**
  ([#268](https://github.com/itsmrad/picassio/pull/268))
- **Posting to social networks**
- **Running code that a model wrote**, in an isolated sandbox
- **A public website**

[ROADMAP.md](ROADMAP.md) has the state of each area, and [BACKLOG.md](BACKLOG.md) the next small things.

## Contributing

Pull requests are welcome. Read [AGENTS.md](AGENTS.md) for the rules and [ARCHITECTURE.md](ARCHITECTURE.md)
for how it fits together. `npm run build`, `npm run check`, and `npm test` must pass. Keep a pull request to
one thing, and say what you did not test. [BACKLOG.md](BACKLOG.md) is a good place to find something to do.

## Security

Do not write about a security problem in a public issue. Report it as a
[private advisory](https://github.com/itsmrad/picassio/security/advisories/new) on GitHub. The owner has
still to switch this on: until the link works for you, open an issue that only asks how to reach them. How
Picassio protects keys, files, and accounts is in [ARCHITECTURE.md](ARCHITECTURE.md#security).

## License

There is no licence yet: the owner has still to choose one. Until then, ask before you use the code in
something of your own. Parts made by others keep their own licences, listed in [NOTICES.md](NOTICES.md).
