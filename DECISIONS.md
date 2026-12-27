# Decisions

This describes what we are building. [ROADMAP.md](ROADMAP.md) says what works today.

Each entry: what we chose, why, and what would change our mind.

**One project document, changed only by operations.** Hand edits and agents would drift apart if each
had its own way to change a project. *Cost:* every new feature needs an operation.

**Undo stores before and after values, not snapshots.** An AI turn can be undone while later hand edits
stay. Fields changed since keep their newer value, and the user is told.

**Whole milliseconds for time.** Easy for people and models to read and write. At 60 fps a frame is
16.7 ms, so edges are matched to frames with half a millisecond of tolerance. *Would change for:*
broadcast frame rates such as 29.97.

**One renderer for preview and export.** `drawFrame` on Canvas 2D runs in the browser and on the
server, so what you see is what you get. Canvas is fast enough for 1080p without a graphics card.
*Would change for:* effects that need shaders.

**FFmpeg as a separate program** for decoding, encoding, and sound filters. Nothing else reads as many
phone and camera files.

**Motion graphics are data, not code.** A model picks a template and fills in content that is checked.
Small models do this well, results never crash, and the text stays editable. Code written by a model
would need a sandbox and would look different every time.

**Postgres for everything: state, queue, events, spending.** One service to run and back up. The queue
uses row locks and leases. *Would change for:* thousands of jobs a second.

**Embedded Postgres for local use.** `bun install`, `npm run dev`, no accounts and no containers.

**Neon for hosting state.** Database, files, functions, and live queries on one branch, so a preview
branch has a copy of everything. Files use the S3 protocol and events also work without Neon.

**Spending is set aside before each paid call.** Parallel calls cannot pass a budget together.

**The chat agent gets few, high-level tools.** "Remove silences over half a second" is one call to code
that does the arithmetic, not forty edits worked out by a model.

**Your own Claude Code or Codex connects to us, not the other way round.** They talk to Picassio's MCP
server with a Picassio key. We never see, store, or pass on their login. On your own computer you can
also let the chat drive your installed program, which signs in by itself.

**No sandbox service in the product yet.** Nothing in it runs code from a model or a user. If a feature
needs that, it goes to an outside sandbox, never to our server.

**TypeScript everywhere.** The document, its operations, and the renderer run in both places.

**bun installs, Node runs.** Fast installs; the media libraries are tested on Node.

**The preview unpacks video itself, and the sound clock leads.** The browser's decoder hands the preview
single frames, so a cut or a jump shows exactly the right one; a video element was one to three frames
off while playing. Video elements stay as the way out for browsers without that decoder.
