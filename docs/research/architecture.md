# Picassio architecture review

Date: 2026-12-27. Versions come from the npm registry and official pages on that day.

Labels: **[tested]** = I ran it for this review. **[source]** = stated on the linked official page. **[judgment]** = my recommendation or estimate.

## 1. Verdict

The base is right: one TypeScript repo, Postgres only, one JSON document, one change log. Eight parts of the hypothesis need to change.

| # | Hypothesis | Problem | Correction |
|---|---|---|---|
| 1 | A local companion runs the user's own Claude Code / Codex | Provider terms block or restrict this for a commercial or hosted product (section 7) | Not in v1. Ship API keys only |
| 2 | "No sandbox needed" | True for JSON graphics. False for FFmpeg, which parses hostile files in C code | Separate media worker with no secrets and no network access for FFmpeg (section 10) |
| 3 | The same image runs as "a worker" | One role would hold LLM keys and also decode untrusted media | Same image, two worker roles: `ai` and `media` |
| 4 | "SKIP LOCKED / pg-boss" | A queue plus our own task rows means two sources of truth | Own `tasks` table only. No pg-boss |
| 5 | The log stores operations | Replaying old operations through newer code changes history | Store the resolved before/after values beside the operation |
| 6 | All edits rebase the same way | An agent plans against a document that is minutes old and would overwrite the user | Human edits rebase. Agent edits are checked for conflicts, and the human wins |
| 7 | PGlite for dev and tests | It is single-connection, so it cannot prove locking works | Real Postgres in a container for dev and CI |
| 8 | Neon in the cloud | Its pooled connections do not support LISTEN/NOTIFY, and a polling worker stops it scaling to zero | One direct connection per API process. Budget for an always-on database |

## 2. Decisions

| Area | Choose | Alternatives | What would force a rewrite |
|---|---|---|---|
| Repo | bun workspaces, Node 26 at runtime | pnpm or npm workspaces | Nothing. Switching is about an hour of work [judgment] |
| Web | Vite + React SPA | Next.js | Public pages that need SEO. Build those as a separate site |
| API | Hono 5 on Node | Fastify | Nothing. Routes are thin |
| Database | Postgres, same major version everywhere | SQLite, a separate queue | Many simultaneous editors per project, or sustained thousands of task changes per second |
| Data access | Drizzle 0.45 query builder, raw SQL for the queue | Kysely, Drizzle 1.0 RC | Heavy use of Drizzle's relational queries, whose v1 API is removed in 1.0 |
| Auth | Better Auth | Clerk, WorkOS, Neon's managed version | Enterprise SSO that it cannot serve |
| Storage | S3 API, with a local-disk driver | Disk only | Nothing, if keys stay opaque and are never built by clients |
| Document | JSON with stable IDs, server-ordered changes | CRDT (Yjs) | Offline editing or several people typing in one text field |
| Agent runs | Own Postgres tables | DBOS, Temporal, Inngest, Restate | See section 5 |
| LLM access | AI SDK 7 behind one `generate()` function | Four hand-written adapters | A provider feature the SDK does not expose. Use that provider's SDK for that call |
| Rendering | Shared `drawFrame`, Skia canvas and FFmpeg on the server | Headless Chromium, client-side export | Adding WebGL, CSS or SVG filters that the server canvas lacks |

### Four choices that are expensive to change later

1. **Time is an integer.** Use 240,000 ticks per second. Frames at 23.976, 24, 25, 29.97, 30, 50, 59.94, 60 and 120 fps, and samples at 48 kHz, are all whole numbers of ticks. 44.1 kHz is not, so resample audio to 48 kHz on import. Float seconds cause off-by-one frames at chunk edges.
2. **Every entity has a permanent ID.** No operation refers to an array index.
3. **`drawFrame(doc, tick, assets)` is a pure function.** It has no wall clock, no unseeded randomness and no state carried from the previous frame. Parallel rendering depends on this.
4. **`schemaVersion` is in the document from day one**, with forward migrations that run on load.

### Main compositor risk

The browser canvas and a Node canvas can both use Skia and still differ in text shaping, fonts, colour and filters. Bundle the fonts, keep the drawing vocabulary small, and compare about 20 golden frames between browser and server in CI. If they cannot be made to match, render in headless Chromium: slower and heavier, but the same engine as the preview.

## 3. Document and concurrent edits

### Commit path

1. The client sends a changeset: `{clientKey, baseRev, ops[]}`. It has already applied the change locally.
2. The server locks the project row, which holds only `head_rev` and small fields.
3. It loads the head document from an in-memory cache keyed by `(projectId, rev)`, or from the latest snapshot plus later changesets.
4. It applies the operations, validates the whole result, inserts the changeset as `head_rev + 1`, and commits.
5. It returns the new revision and resolved effects. The client replaces its optimistic state.

Because the revision is assigned under the lock, revisions have no gaps and commit in order. Section 6 relies on that.

```sql
create table changesets (
  project_id  uuid   not null references projects(id),
  rev         bigint not null,
  client_key  text   not null,         -- retry-safe: same key returns the same rev
  base_rev    bigint not null,
  actor_type  text   not null check (actor_type in ('user','agent')),
  actor_id    uuid   not null,         -- the user, also for agent work they requested
  run_id      uuid,
  undoes_rev  bigint,
  ops         jsonb  not null,         -- intent, for display and audit
  effects     jsonb  not null,         -- [{entity, prop, before, after}], for replay and undo
  created_at  timestamptz not null default now(),
  primary key (project_id, rev),
  unique (project_id, client_key)
);
```

Replay reads `effects` and never runs `ops` again. Changing how "ripple delete" works then cannot alter old projects.

### Rebase or reject

| Case | Rule |
|---|---|
| Human edit, stale `baseRev` | Rebase: apply to the current head |
| Two humans set the same property | Last one wins, per property |
| Edit to a deleted clip | Reject that changeset with `target_deleted`; the client rolls back |
| Ripple or insert | Send the intent. The server resolves positions against the head |
| Result breaks a timeline rule | Reject with the rule name |
| Agent changeset, properties it read or writes are unchanged since `baseRev` | Rebase |
| Agent changeset, a human changed one of those properties | Do not apply that part. Re-plan the segment once, then offer it as a proposal |

Figma describes the same server-ordered, per-property model, and explains why it did not need operational transforms or a full CRDT [source: [Figma](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)].

**Agents never edit the live document while working.** Segment workers write task outputs. Only the assembler commits, as one changeset with `client_key = 'run:<id>'`. The UI can preview unfinished segments from task state. This removes most interleaving, and a crashed run leaves the project untouched.

### Undo

- Undo is a new changeset. History is never rewritten.
- Each user has their own undo stack. An agent run counts as one entry on the stack of the user who requested it.
- To undo revision N, look at each property it changed. If the current value still equals the `after` value from N, restore `before`. If someone changed it later, leave it and say so: "Undone. 2 later changes were kept."
- Undoing a creation deletes the entity only if nobody edited it later. Otherwise ask.
- Redo is the undo of the undo, with the same check.

Example: the agent sets a title to blue, the user changes it to red, then the user undoes the agent run. The title stays red and the rest of the run is reverted.

### Log growth

Do not rewrite the full document on every edit. At 100 KB per document, 2,000 daily users and 200 edits each, that is about 40 GB of writes per day.

- Save a snapshot every 100 revisions, or when the effects since the last one exceed 256 KB.
- Send one changeset per finished gesture, not one per pointer move.
- Keep all changesets for 90 days. Then keep named versions and one snapshot per day.
- Cap the document at 5 MB and a changeset at 256 KB.

## 4. Agent runs

A run is a graph of tasks. Every background job uses it, so import and export are small runs too.

```text
director -> segment:1 -> review:1 --+
         -> segment:2 -> review:2 --+-> assemble -> one changeset
         -> segment:3 -> review:3 --+
```

- The director's completion inserts its child tasks in the same transaction.
- A reviewer that rejects inserts one revision task and one new review, and makes the assembler depend on them. Limit: two rounds.
- **Partial regeneration is a new run** with `parent_run_id`. It copies finished outputs for unaffected tasks as `succeeded`, and runs only the chosen task and its descendants. Old runs stay unchanged and the new run gets its own budget.

### Schema

The `runs`, `tasks`, `task_deps` and `task_attempts` tables below ran on Postgres 17.12 **[tested]**. Add the foreign keys to your own organisation, project and user tables.

```sql
create table runs (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null,
  project_id      uuid not null,
  requested_by    uuid not null,
  parent_run_id   uuid references runs(id),
  kind            text not null check (kind in ('swarm','import','export')),
  status          text not null default 'active'
                  check (status in ('active','paused','succeeded','failed','cancelled')),
  client_key      text not null,                  -- Idempotency-Key of the request
  base_rev        bigint,
  committed_rev   bigint,
  input           jsonb not null default '{}',
  budget_micros   bigint not null default 0,      -- millionths of a dollar
  reserved_micros bigint not null default 0 check (reserved_micros >= 0),
  spent_micros    bigint not null default 0,
  max_parallel    int not null default 4,
  running         int not null default 0 check (running between 0 and max_parallel),
  open_tasks      int not null default 0,
  version         bigint not null default 0,      -- bumped on every change, for SSE
  last_claimed_at timestamptz not null default '-infinity',
  deadline_at     timestamptz not null,
  created_at      timestamptz not null default now(),
  unique (org_id, client_key)
);
create index runs_claim on runs (last_claimed_at) where status = 'active';

create table tasks (
  id             uuid primary key default gen_random_uuid(),
  run_id         uuid not null references runs(id) on delete cascade,
  key            text not null,                   -- 'segment:3', unique in the run
  kind           text not null,
  pool           text not null check (pool in ('ai','media')),
  status         text not null default 'blocked'
                 check (status in ('blocked','ready','running','succeeded','failed','cancelled')),
  deps_left      int not null default 0 check (deps_left >= 0),
  input          jsonb not null default '{}',
  output         jsonb,                           -- small; files are storage keys
  attempt        int not null default 0,
  max_attempts   int not null default 3,
  run_after      timestamptz not null default now(),
  lease_token    uuid,
  lease_until    timestamptz,
  heartbeat_at   timestamptz,
  worker_id      text,
  external_id    text,                            -- provider job id, saved at once
  reserve_micros bigint not null default 0,
  progress       real not null default 0,
  error          jsonb,
  unique (run_id, key),
  check ((status = 'running') = (lease_token is not null))
);
create index tasks_ready on tasks (run_id, run_after) where status = 'ready';
create index tasks_lease on tasks (lease_until) where status = 'running';

create table task_deps (
  task_id    uuid not null references tasks(id) on delete cascade,
  depends_on uuid not null references tasks(id) on delete cascade,
  primary key (task_id, depends_on)
);
create index task_deps_rev on task_deps (depends_on);

create table task_attempts (                      -- billing and trace record
  task_id       uuid not null references tasks(id) on delete cascade,
  attempt       int  not null,
  worker_id     text not null,
  started_at    timestamptz not null default now(),
  ended_at      timestamptz,
  outcome       text check (outcome in ('succeeded','failed','lost','cancelled')),
  provider      text, model text, input_tokens bigint, output_tokens bigint,
  cost_micros   bigint, cost_known boolean, error jsonb,
  primary key (task_id, attempt)
);
```

### Protocol

**Always lock the run row first, then its tasks.** That order prevents deadlocks and makes the budget and parallelism checks simple.

Claim, step 1: pick the least recently served run that has affordable work.

```sql
select r.id from runs r
 where r.status = 'active' and r.running < r.max_parallel and r.deadline_at > now()
   and exists (select 1 from tasks t
                where t.run_id = r.id and t.status = 'ready' and t.pool = $1
                  and t.run_after <= now()
                  and r.spent_micros + r.reserved_micros + t.reserve_micros <= r.budget_micros)
 order by r.last_claimed_at limit 1
 for update of r skip locked;
```

Claim, step 2, same transaction: check the limits again, set one ready task to `running` with a new `lease_token`, add its cost to `reserved_micros`, add one to `running`, and insert the attempt. Commit before doing any work.

| Event | What happens |
|---|---|
| Heartbeat, every 20 s | Extend the 60 s lease where `lease_token` matches. Zero rows, or a cancelled run: abort the call and kill FFmpeg |
| Worker cannot reach Postgres | It stops its own work before the lease ends, using a local monotonic clock |
| Complete | Only where `status = 'running'` and the token matches. Save output, spawn tasks, lower children's `deps_left`, settle the budget, all in one transaction |
| Lease expired | A reaper returns the task to `ready` with backoff, or fails it at `max_attempts`. The reservation is booked as spent, with `cost_known = false` |
| Ready work no longer fits the budget and nothing is running | Set the run to `paused` and tell the user. Do not leave it `active` |
| Assembler finishes | The project changeset and the task completion commit in the same transaction |
| Deploy (SIGTERM) | Stop claiming, let short tasks finish, release the rest without counting an attempt |

**Reservations.** Reserve the worst case: counted input tokens plus the maximum output tokens, at list price. Do not put a hard database check on `spent <= budget`: a provider that bills more than estimated would then make a finished result impossible to save.

**What cannot be guaranteed.** An LLM call can finish and be billed just before a worker crashes. The retry pays again. The design limits that loss; it does not remove it. For video or image APIs that return a job ID, save `external_id` at once and resume polling instead of submitting again.

**Files.** Write to `org/<org>/runs/<run>/<task>/<attempt>/...`. The completed task points at the winning attempt, so a stale worker cannot overwrite it.

### What I tested

I ran the protocol in a disposable Postgres 17.12 container with 16, 24 and 32 concurrent clients. Clients randomly abandoned tasks, reported some completions twice, and ran the reaper throughout.

| Check | Result |
|---|---|
| Final counters for running, spent and reserved match the task rows | 0 mismatches in every run |
| A task succeeded twice, or a repeated completion was accepted | 0 |
| Assembler became ready before its segments finished | 0 |
| Budget exceeded (enforced by a test-only constraint) | 0 |
| Completions from expired leases rejected | 2 of 2 |
| Runs with enough budget finished despite 27 and 35 simulated crashes | 48 of 48, twice |
| Runs with too little budget | 12 of 12 stopped spending but stayed `active`. Hence the `paused` rule above |
| Claim query with 5,000 active runs | 82 ms without the `runs_claim` index, 0.1 ms with it |

Not tested: heartbeat renewal, cancellation, the retry limit, reviewer loops, real process kills, network loss, or Neon itself.

## 5. Workflow engine options

| Option | State on 2026-12-27 | Why not now | Choose it when |
|---|---|---|---|
| **Own tables** (chosen) | Four tables, a few hundred lines [judgment] | We own the bugs | Default |
| pg-boss 12.43 | Active, MIT. Has dependencies, heartbeats and group limits, and names one maintainer [source: [README](https://github.com/timgit/pg-boss)] | No money budget. Task state would live in two places | We need only simple queues or cron |
| DBOS 5.9 | Active, MIT library on Postgres | Workflow code must be deterministic. With several servers, recovery needs Conductor or manual coordination [source: [architecture](https://docs.dbos.dev/architecture)] | Workflows become code with long waits and many branches |
| Temporal 1.28 SDK | Active. Cloud starts at $50 per million actions [source: [pricing](https://temporal.io/pricing)] | Another platform and programming model | Many teams or many workflow types |
| Inngest 4.28 | Active. Free up to 50,000 executions; paid from $99 a month [source: [pricing](https://www.inngest.com/pricing)] | A hosted dependency in the core path | A small team wants no worker operations |
| Restate 1.19 SDK | Active. The server uses the Business Source License [source: [licence](https://github.com/restatedev/restate/blob/main/LICENSE)] | An extra stateful server | We need durable per-object state at scale |

**Leave our own tables when** two of these are true: tasks need to sleep for days, there are more than about five workflow types, or we start writing a general workflow language.

## 6. Live updates

Use one SSE stream per open project.

1. The event ID is the project revision. The browser resends it as `Last-Event-ID` when it reconnects [source: [HTML standard](https://html.spec.whatwg.org/multipage/server-sent-events.html)]. After a page reload, pass `?after=<rev>`.
2. On connect: subscribe first, then send changesets after that revision, then send the **current** state of active runs. Clients ignore revisions and run versions they already have.
3. If the client is more than 500 revisions behind, or the log was compacted, send `reset` and let it reload the document.
4. Run progress is state, not a log. There is no run-event table to replay or clean up.

Details that matter:

- **Do not use an auto-increment event ID as the cursor.** Two transactions can commit out of ID order, and a reader then skips one permanently. Revisions assigned under the project lock avoid this.
- `NOTIFY` only wakes the API process. Its payload must be under 8,000 bytes and it is delivered on commit [source: [PostgreSQL](https://www.postgresql.org/docs/current/sql-notify.html)]. Send IDs, then read the rows.
- Neon's pooled endpoint runs in transaction mode and does not support LISTEN/NOTIFY [source: [Neon](https://neon.com/docs/connect/connection-pooling)]. Use one direct connection per API process, and check open projects every 15 seconds as a fallback.
- Send a comment line about every 15 seconds so proxies keep the connection open, as the HTML standard advises.
- Serve over HTTP/2. Over HTTP/1.1, browsers allow only six connections per domain across all tabs [source: [MDN](https://developer.mozilla.org/en-US/docs/Web/API/EventSource)].
- Use Hono 5.0.5 or later. Earlier versions left a stream running after each `HEAD` request [source: [release notes](https://github.com/honojs/hono/releases)].
- Recheck project access every few minutes on open streams.

## 7. LLM access and the local companion

**Anthropic.** Developers building products should use API keys. Third parties may not offer Claude.ai login or route requests through users' Free, Pro, Max or Ultra plans. The page also says an end user may sign in to the *unmodified* Claude Code binary with their own subscription [source: [legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)]. A companion that starts the user's own binary sits between those two statements, so get a written answer first. There is a technical risk too: `--bare` mode does not use the subscription login, and it is due to become the default for `claude -p` [source: [headless docs](https://code.claude.com/docs/en/headless)].

**OpenAI.** Codex app-server login "has never been permitted for commercial or hosted services" [source: [Codex app-server](https://developers.openai.com/codex/app-server)]. The supported route is Sign in with ChatGPT. Plan usage is open to open-source and locally hosted apps; paid or remotely hosted apps must apply [source: [quickstart](https://developers.openai.com/siwc/quickstart), [plan usage](https://developers.openai.com/siwc/token-sharing-open-source)].

**Security.** A companion lets our server send prompts to a coding agent on someone's computer. One prompt injection in imported content could then reach their files.

**Decision:**

- v1 uses API keys only: the user's own, or ours with a budget.
- Keep `generate({schema, messages, maxCost})` as the only LLM entry point, so another source can be added later.
- If the companion is approved, it connects outward to our server and claims tasks from its owner's runs only. It runs with agent tools off, in an empty temporary folder. Do not have the web page call `localhost`: Chrome now asks the user for permission [source: [Chrome](https://developer.chrome.com/blog/local-network-access)].

**Product decision needed:** whether Picassio is open source and self-hosted, or a paid hosted service. The OpenAI route depends on it.

## 8. Uploads and playback

**Upload:** the browser sends parts straight to storage with presigned URLs. The API never carries the bytes.

- R2 needs parts of at least 5 MiB, all the same size except the last [source: [multipart](https://developers.cloudflare.com/r2/objects/multipart-objects/)], with at most 10,000 parts [source: [limits](https://developers.cloudflare.com/r2/platform/limits/)]. Use 16 MiB parts, which allows about 156 GiB. Raise the size for anything larger.
- Save the upload ID and finished parts in Postgres, so a page reload can resume.
- On completion, check the real size against the quota, then queue an import run. Ignore the file name and claimed type.
- Clean up abandoned uploads with a storage lifecycle rule.
- The local-disk driver needs its own part-upload and range routes. Keep the interface to `createUpload`, `signPart`, `completeUpload`, `signRead`, `get`, `put` and `delete`.

**Playback:** return short-lived signed GET URLs and let storage answer Range requests. Allow the app origin in CORS and expose `Content-Range`, `Accept-Ranges` and `ETag`; without CORS the canvas cannot export frames. Refresh the URL when a request returns 403.

R2 presigned URLs work only on its S3 hostname, not on a custom domain [source: [presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)]. If playback later needs CDN caching on our own domain, that means a signed-token check at the edge instead.

**Files made on import:**

| File | Setting | Use |
|---|---|---|
| Proxy video | 720p H.264, keyframe at least every 0.5 s, constant frame rate | Smooth scrubbing |
| Audio | 48 kHz, plus a small peaks file | Playback and waveform |
| Thumbnails | Sprite sheets | Timeline strip |
| Probe data | Duration, frame rate, rotation, colour, channels | Validation and export |

Edit with proxies, export from originals. Phone footage often has a variable frame rate: keep the original timestamps and use one shared function to map a tick to a source frame in both preview and export.

## 9. Long video rendering

1. Pin the export to one revision, renderer version and font set.
2. Under two minutes of output, render in one task.
3. Above that, split into chunks of about 20 seconds. Each chunk is a video-only file starting on a keyframe with identical encoder settings.
4. Render the full audio mix as one separate task. Chunked AAC adds padding that can click or drift at the joins.
5. Join the chunks without re-encoding, then add the audio. FFmpeg's concat demuxer requires matching streams, codecs and time bases [source: [FFmpeg formats](https://ffmpeg.org/ffmpeg-formats.html)].
6. Check the result: frame count, duration, and audio/video offset within one frame.

Cache each chunk by a hash of the visible document slice, asset versions, renderer version and encoder settings. A small edit then re-renders only the chunks it touches.

Run chunks in parallel on one machine first. Client-side export with WebCodecs, for example through [Mediabunny](https://mediabunny.dev/), is the best later cost saving. Keep server export for long videos and weaker devices.

## 10. Security

### Tenant isolation

- Put `org_id` on every tenant table, with composite foreign keys such as `(project_id, org_id)`. `tasks` and its child tables inherit it through `runs`.
- Route all reads through one helper that requires an `orgId`.
- Add one test that calls every route as a user from another organisation and expects 404.
- Postgres row-level security is a good second layer later. Table owners normally bypass it [source: [PostgreSQL](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)], and with Neon's pooler any session setting must be `SET LOCAL` inside the transaction.

### Importing from a URL (SSRF)

- Allow only `http` and `https` on ports 80 and 443.
- Resolve the name, reject private, loopback, link-local and other special addresses in IPv4 and IPv6, and connect to **that checked address**. A second lookup reopens DNS rebinding [source: [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)].
- Follow at most three redirects by hand, repeating the check each time.
- Stop the stream at the size limit and at a total time limit.
- Do this with `undici`'s connection lookup hook and `ipaddr.js`. Avoid `ssrf-req-filter`, last released in May 2024.
- Never give FFmpeg a URL. Apply the same rules if users may set a custom LLM base URL.

### FFmpeg

The current release is 9.1 [source: [download](https://ffmpeg.org/download.html)]. FFmpeg's own list shows several 2026 CVEs fixed in 9.0 [source: [security](https://ffmpeg.org/security.html)]. One MagicYUV decoder flaw could allow remote code execution [source: [Debian](https://security-tracker.debian.org/tracker/CVE-2026-8461)]. Treat every decode as running untrusted code.

- Build or pick a 9.1 build limited to the formats we accept. Rebuild when a security release appears.
- Pass `-protocol_whitelist file,pipe` and a `-format_whitelist`. FFmpeg allows all protocols by default [source: [protocols](https://ffmpeg.org/ffmpeg-protocols.html)].
- Refuse playlists and script-like inputs: HLS, DASH, concat lists and SVG.
- Run it as a different OS user with an empty environment, no network, a read-only filesystem, one scratch folder, and limits on memory, CPU time, processes, output size and wall time.
- Limit resolution, duration, stream count and frame count after probing and before decoding.
- The media worker has no LLM keys and no key-encryption key. Its database role can touch only the run, task and asset tables. Its storage access is limited to the job's own files.

### Users' API keys

- Encrypt with AES-256-GCM from `node:crypto`, a random nonce per record, and the organisation, provider and record ID as authenticated data.
- Keep the master key in the host's secret store, never in Postgres. Store a `key_version` for rotation.
- Only the `ai` role decrypts. Show the last four characters only. Redact keys in logs and errors.
- Move to a cloud KMS when more than a few people have production access, or a customer requires it.

### Rate limits

- Put a CDN or edge proxy in front for floods.
- Use a Postgres counter for costly actions: starting a run, importing and exporting. Also cap running tasks, storage and daily spend per organisation.
- Better Auth's limiter uses memory by default, which fails with two API processes. Set its storage to the database [source: [docs](https://better-auth.com/docs/concepts/rate-limit)].

### When a sandbox becomes necessary

| Trigger | Use |
|---|---|
| Declarative JSON graphics only | No sandbox. Limit node count, text length, image size and render time. Allow no expressions, HTML, CSS, raw SVG or shader text |
| FFmpeg on public uploads | A separate media machine with no secrets, as above. Fly Machines are VMs [source: [Fly](https://fly.io/docs/machines/overview/)] |
| Media from high-risk or enterprise tenants | One short-lived VM per job |
| Any JavaScript, Python, shader or expression from a user **or an LLM** | A real sandbox from the first day |

For that last case, start with E2B: $0.000014 per vCPU-second and $0.0000045 per GiB-second, about $0.13 an hour for 2 vCPU and 2 GiB. The Pro plan is $150 a month [source: [pricing](https://e2b.dev/pricing)]. [gVisor](https://gvisor.dev/docs/) suits self-hosted containers. Running [Firecracker](https://firecracker-microvm.github.io/) ourselves makes sense only at large volume. `node:vm` is not a sandbox.

## 11. Observability

Start with JSON logs from pino, an error tracker, and SQL over `task_attempts`, which already works as the trace. Put `org_id`, `project_id`, `rev`, `run_id`, `task_id` and `attempt` on every line. Do not log prompts or media URLs by default.

Alert on:

1. Age of the oldest ready task.
2. Leases expired per hour.
3. Reserved money on runs with nothing running (should be zero).
4. Total cost marked `cost_known = false`.
5. Share of agent changesets that conflict.
6. SSE resets per hour.
7. Export failures by FFmpeg exit reason.

Add OpenTelemetry when requests cross more services than one person can follow in logs.

## 12. Deployment and cost

**Shape:** one region, one image, three roles.

| Role | Secrets | Scaling |
|---|---|---|
| `api` | Database, storage signing | Always on |
| `ai` | Database, LLM keys, master key | Always on; mostly waiting on the network. May share the `api` process at the start |
| `media` | Limited database role, job files | Starts when work is queued, stops when idle |

I priced this on Fly because its machines are VMs billed by the second. Railway or AWS also work.

**Assumptions per monthly active user [judgment]:** 2 GB stored, 30 minutes of footage imported, 10 minutes of 1080p exported. Rendering takes twice real time on 4 vCPUs; proxies run at twice real-time speed. That is 2.3 vCPU-hours per user. Benchmark this before trusting the 10,000-user column.

| Monthly USD | 10 users | 1,000 users | 10,000 users |
|---|---:|---:|---:|
| API | 7 | 27 | 132 |
| AI worker | shared | 13 | 66 |
| Media compute | 1 | 178 | 1,528 |
| Neon | 20 | 46 | 394 |
| R2 storage and requests | 1 | 41 | 410 |
| Worker egress | 0 | 14 | 140 |
| **Infrastructure total** | **about 30** | **about 320** | **about 2,700** |

- Logs, error tracking, email, backups and support plans are extra. Allow $0, $50 and $300.
- **LLM and media generation are excluded and will be the largest cost.** At five runs per user and $0.50 per run, 1,000 users cost $2,500 a month, about eight times the infrastructure. This is why budgets belong in the first version.
- Prices used: Fly `performance-1x` at $33 a month and $0.02/GB egress [source: [Fly](https://fly.io/docs/about/pricing/)]; Neon at $0.106 (Launch) and $0.222 (Scale) per CU-hour plus $0.35/GB-month [source: [Neon](https://neon.com/pricing)]; R2 at $0.0185/GB-month with free egress [source: [R2](https://developers.cloudflare.com/r2/pricing/)].
- The R2 storage rate is the new one. Subscriptions started before 1 January 2027 keep $0.015 until 15 March 2027.
- Neon sleeps after five idle minutes [source: [Neon](https://neon.com/docs/introduction/scale-to-zero)]. A worker that polls keeps it awake, so the table assumes an always-on database.

## 13. Library versions

| Library | Latest | Released | Note |
|---|---|---|---|
| Node.js | 26 | Active LTS | LTS until April 2029 [source: [schedule](https://github.com/nodejs/Release)]. Runs TypeScript directly, but only erasable syntax and not inside `node_modules` [source: [docs](https://nodejs.org/api/typescript.html)] |
| bun | 1.5.0 | 2026-12-18 | Package manager only. Do not run the server or tests on it |
| TypeScript | 7.1.2 | 2026-12-17 | Check that each tool supports version 7 before pinning |
| Hono / node-server | 5.0.6 / 2.2.0 | 2026-12-26 / 12-24 | 5.0.0 is only from 2026-12-08. The 4.13 line still gets security fixes and is the fallback |
| Vite / React | 8.4.6 / 19.3.1 | 2026-12-24 / 10-14 | Fine |
| zod | 4.6.7 | 2026-10-12 | Fine |
| Drizzle ORM | 0.45.4 stable, 1.0.0-rc.6 | 2026-10-08 (stable) | Start on stable and avoid relational queries. 1.0 converts the migration files [source: [upgrade](https://orm.drizzle.team/docs/upgrade-v1)] |
| Better Auth | 1.7.32 | 2026-12-23 | Active. I could not retrieve its advisory list; check it before launch |
| AI SDK | 7.1.21 | 2026-12-27 | Releases very often. Pin exact versions |
| Mediabunny | 1.66.8 | 2026-12-15 | MPL-2.0 |
| @napi-rs/canvas / skia-canvas | 1.2.1 / 4.0.2 | 2026-11-25 / 12-03 | Choose by the golden-frame test |
| PGlite | 0.6.4 | 2026-12-21 | Single connection [source: [docs](https://pglite.dev/docs/multi-tab-worker)]. Fine for quick query tests |
| undici / ipaddr.js | 8.14.1 / 2.5.0 | 2026-12-04 / 08-04 | For safe imports |
| pino | 10.4.0 | 2026-10-02 | Fine |

Neon supports Postgres 19.0 and 18.7 [source: [version policy](https://neon.com/docs/postgresql/postgres-version-policy)]. Use 18 locally, in CI and in Neon. Commit the lockfile and allow a few days before taking new releases.

## 14. Test these first

1. **A worker dies or stalls mid-task.** Kill it after the LLM replies but before the commit, and separately pause it past its lease. Expect one accepted result, one changeset, correct counters, and the possible double charge recorded.
2. **The user edits while an agent run is finishing, then undoes the run.** Expect the user's edits to survive both steps, in every order, including deleted clips.
3. **Preview and export disagree.** Compare browser frames, single-pass export and chunked export for the same revision, using variable-frame-rate footage, 29.97 fps, custom fonts and a cut at a chunk edge. Expect matching frames and no audio drift.

Then test SSE reconnect during a burst of commits, and hostile media against the FFmpeg limits.

## 15. Build order

1. `packages/core`: schema, ticks, operations with effects, undo, `drawFrame`. Test 3 on a short clip.
2. Commit path, snapshots and SSE.
3. Run tables with one `import` task and one `export` task on the media worker. Test 1.
4. The swarm with budgets. Test 2.

Left out until needed: Redis, CRDTs, a workflow platform, row-level security, OpenTelemetry, multiple regions, the companion, and code sandboxes.
