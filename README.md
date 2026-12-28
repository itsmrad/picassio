<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/readme/banner-light.svg">
    <img src="docs/images/readme/banner-light.svg" alt="Picassio" width="820">
  </picture>
</p>

<p align="center">
  <strong>Make and edit videos in your browser.</strong><br>
  <a href="#getting-started">Run Picassio</a> ·
  <a href="docs/first-video.md">Make your first video</a> ·
  <a href="#settings">Settings</a> ·
  <a href="#deployment">Deployment</a> ·
  <a href="#api-and-mcp">API and MCP</a> ·
  <a href="#contributing">Contributing</a>
</p>

![A chat edit, animated diagram, graphics panel and timeline in Picassio](docs/images/readme/editor.webp)

Start with footage, a script or an idea. Drag clips on the timeline or ask the chat to make a change.
Both work on the same project. You can review suggestions before you apply them, or undo a whole
answer in one step.

Picassio runs on your computer or your server. You can record, edit and export without a cloud
account or a provider key. Some AI tools cost money. [Choose what to connect](#settings).

The screenshots use a sample project and scripted AI responses.

## Make a video

| Review the script | Edit the finished scenes |
| --- | --- |
| ![Four scenes with editable headlines and narration](docs/images/readme/script.webp) | ![The opening title, scene list and timed captions](docs/images/readme/whole-video.webp) |

- **From a topic.** Choose a length and describe the video. Edit the script, then turn it into
  scenes with graphics, captions and optional narration. Set a budget, resume a stopped run or redo a scene.
  [Make a whole video](docs/whole-videos.md)
- **From a long recording.** Choose **Make clips from a long video** on the Projects page.
  Picassio looks for passages that make sense on their own. Each short clip becomes a separate
  project. You can also [pick moments yourself](docs/timeline.md#one-click-edits).
- **From an example.** The API can [read a video](docs/styles.md) up to three minutes long and
  describe its story, characters, locations, dialogue and shots. Review this recipe, then send it
  as `recreate.recipe` when you [start a run](docs/whole-videos-api.md) to make a new video with a similar structure.
- **With a consistent cast.** Give characters and places names and reuse their reference pictures
  across shots. [Supported models](docs/generate.md#keeping-characters-and-places-the-same) can also
  use a starting frame, an ending frame or a voice track. Not yet tried with a real provider.

## Edit picture and sound

| Edit the words | Reuse a style |
| --- | --- |
| ![Timed words and a highlighted caption in the preview](docs/images/readme/captions.webp) | ![Caption settings and a preview of the selected style](docs/images/readme/style.webp) |

- [Add media](docs/media.md) from your files, camera, microphone or screen. Search
  [stock media](docs/stock-media.md) or use the built-in music and sound effects.
- [Trim and arrange clips](docs/timeline.md), change speed, mix audio and add transitions.
  Mark a moment, leave a comment or go back to a saved version.
- [Edit by transcript](docs/captions-and-text.md). Cut words to cut the corresponding footage.
  Translate captions or import and export subtitles. **Clean up and caption** cuts pauses and
  filler words and adds captions in one step.
- [Clean a voice, follow a speaker or remove a background](docs/timeline.md#one-click-edits).
  Keep the people in a picture or up to 60 seconds of video. For a solid backdrop,
  [remove a colour](docs/timeline.md#green-screen).
- Add [animated graphics](packages/graphics/README.md) such as titles, maps and charts.
  [Learn a style](docs/styles.md) from examples or start with a preset. Choose which parts to apply.
  [Share a style](docs/styles.md#share-a-style) by link. Others can copy the settings without
  seeing your source videos.

## Work together and share

Invite someone to a project as an **editor** or a **viewer**. Editors can make changes and export.
Viewers can watch and read comments. Each person has their own chat and spending history.
You can restore a deleted project from the bin for **7 days**. After that it is permanently removed.
Media stays in the library of the person who added it.

<img src="docs/images/readme/export.webp" width="720" alt="Export settings, subtitle downloads and a cover made from a video frame">

- [Export](docs/first-video.md#5-export-and-download) MP4, WebM, GIF, MP3, WAV or a still picture.
  Pick a frame for the cover. Ask for a title, description, tags and chapters to use when you publish.
- [Share a public video link](docs/sharing.md). Anyone with the link can watch without signing in.
  You decide whether to accept comments. Viewers can report a video.
- Download a project as a ZIP with the original media, captions and timeline files for other editors.

## Getting started

Install Git, Node.js 24 or newer and Bun. A new Ubuntu also needs
`sudo apt install git curl unzip xz-utils`. In a terminal, run

```sh
git clone https://github.com/itsmrad/picassio.git
cd picassio
bun install
scripts/install-ffmpeg
npm run dev
```

The installer provides FFmpeg and ffprobe on Linux and uses Homebrew on macOS.
On Windows, [install a full build](docs/getting-started.md#1-install) in place of the installer step.

Open the local address printed by the editor (usually `http://localhost:5173`). Create an account
and choose **Open the sample**. Try changing a title, play it back and export the result.
The default setup keeps your database and files in `apps/server/data`. Press Ctrl+C to stop.
Run `npm run dev` again to return. [Troubleshooting](docs/troubleshooting.md)

## Settings

Open **Settings → Your keys** for your own provider accounts. For server defaults, copy
[the example settings](.env.example) to `.env.local` in the repository root and restart the server.
Your own key takes priority. Check **Spending** to see what you used.

| To do this | Set up |
| --- | --- |
| Chat and write scripts | Anthropic, OpenAI, Google, OpenRouter or a compatible service. The default whole-video setup uses Anthropic. |
| Transcribe speech | Choose English for local transcription. The first use downloads a model. ElevenLabs and Sarvam offer other languages and voices. |
| Make media | [Generate pictures, clips, voices, music or effects](docs/generate.md) with a supported provider such as fal or ElevenLabs. |
| Search stock media | [Configure stock sources](docs/stock-media.md) such as Pexels and Pixabay. |
| Use a local chat program | Set `LOCAL_AGENTS=true` on a private development machine. [Read the connection guide](docs/connect.md) before enabling it. |

**Free pictures on your server.** On x86-64 Linux, run [scripts/install-pictures](scripts/install-pictures)
to download about 5.5 GB. Add the `LOCAL_PICTURES` setting it prints and restart.
The server draws the pictures for free. The check for requests involving real people still needs
a model from Anthropic, OpenAI or Google and can cost money.

**Video on your Modal account.** [Deploy the video service](docs/video-on-modal.md), connect it
to Picassio and set a budget on Modal. Modal bills your account for compute time.

Picassio reserves money before each paid call. It refuses a call that could exceed a limit.
[Set budgets for runs and keys](docs/keys-and-limits.md) and check
[which providers you need](CREDENTIALS_REQUIRED.md).

## Deployment

1. Follow [the server setup](docs/self-hosting.md#start) to create `.env` once and keep a secure copy.
   Run `docker compose up --build --detach --wait` to start the web server, worker and Postgres.
2. Open `http://localhost:8787`. Check `/api/ready` for the database, storage and worker.
3. For other users, [configure HTTPS and the proxy](docs/self-hosting.md#let-other-people-in).
   Set `APP_URL` to the public address. Configure `SMTP_URL` and `MAIL_FROM` for
   [email confirmation and password resets](DEPLOYMENT.md#email). With mail enabled, new
   password accounts must confirm their address before signing in.

See [deployment options](DEPLOYMENT.md) for separate workers, object storage and Neon.
[Back up your data](docs/backup-and-restore.md) before [updating](docs/updating.md).

## API and MCP

Under **Settings → API keys**, create a key with **Read** access. Save it as
`PICASSIO_KEY` in your shell. With the local server running, list your projects with

```sh
curl -fsS http://localhost:8787/api/v1/projects -H "Authorization: Bearer $PICASSIO_KEY"
```

- **HTTP API.** Open `/docs/api` on your server or read `/api/openapi.json`.
  [Upload and edit a video](docs/api.md), [export it](docs/export-and-agent.md) and
  [follow events](docs/events.md). Grant only the permissions each task needs.
- **MCP.** [Connect a program](docs/connect.md) to `/mcp` with a scoped key.
  Call `read_project` first. Send the latest revision with each edit. If another edit has
  changed the project, read it again.
- **Webhooks.** [Receive signed notifications](docs/webhooks.md) when exports finish or a
  run needs attention. You can limit a key to one project, an expiry date and a monthly budget.

## How it works

[ARCHITECTURE.md](ARCHITECTURE.md) has the rules and the reasons.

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

A project is a JSON document. The timeline, chat and connected programs change it through
the same edit operations. Postgres stores the project history and the job queue. If a worker
stops, another can take over when the job’s lease expires.

The browser and worker use the same [drawing code](packages/render/src/frame.ts).
An export uses the project as it was when you requested it, so you can keep editing.
The worker mixes the sound and draws the video in parts. It can reuse finished parts on a retry.

## Engineering facts

<!-- facts -->
Counted at commit `45f39561e` of 2026-12-28.

| What | How many |
|---|--:|
| Lines of TypeScript in the app | 105,106 |
| Lines of tests | 56,416 |
| Unit and server tests | 1693 in 149 files |
| Browser tests | 316 in 48 files |
| Kinds of edit (`Op`) | 20 |
| Tools of the chat agent | 26 |
| Graphic templates and themes | 28 and 8 |
| Music and effects that come with it | 26 |
| Things a style can hold, and ready-made styles | 68 and 7 |
| Languages for translated captions | 31 |
| Language models and media models offered | 9 and 22 |
| Database tables | 30 |
| Agreed size of the start page, compressed | 151 kB |
| Agreed size of the editor, compressed | 259 kB |
<!-- /facts -->

`scripts/readme-facts` counts these, and `scripts/readme-facts --write` puts them here. A test with several cases counts once. See the [server performance measurements](docs/performance.md).

## Contributing

Read [the project rules](AGENTS.md) and [architecture](ARCHITECTURE.md). The editor is in
[apps/web](apps/web), the API and worker in [apps/server](apps/server), and the project document
and edit operations in [packages/core](packages/core). Use an `Op` for each project change.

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

Run `npm run build`, `npm run check` and `npm test` before opening a pull request.
Keep the change focused and describe what you tested. See [the CI workflow](.github/workflows/ci.yml)
for database, browser and container checks.

## Documents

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

## Licence

The project licence has not been decided.
