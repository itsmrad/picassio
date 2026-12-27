# T3 Code research (for Picassio's local agent companion)

- Source: <https://github.com/pingdotgg/t3code> (right repo: pingdotgg, "T3 Tools Inc."), commit `fb230fa425ef3a065080bdc601bd234de8ab6f6f` (2026-12-27), shallow clone. Read only; nothing installed or run from it.
- Paths below are repo-relative. Short names: `ORCH` = `apps/server/src/orchestration-v2`, `CLAUDE` = `ORCH/Adapters/ClaudeAdapter.ts` (20k lines), `CODEX` = `ORCH/Adapters/CodexAdapter.ts` (12k lines).
- Coverage: targeted reading of source, mostly by search plus excerpts. Not a full read. Mobile, desktop, relay/cloud pairing and the other providers were not studied.
- Wire names for Codex were cross-checked against the locally installed `codex-cli 0.180.0` (`codex app-server generate-ts`); Claude flags against `claude 2.1.355` and the SDK docs. None of the sketches below has been executed.

## 0. Bottom line

- **License:** MIT. Code is reusable with the notice. Name and branding are not.
- **Claude Code:** `@anthropic-ai/claude-agent-sdk` `query()` with a streaming input queue, pointed at the user's own `claude` binary.
- **Codex:** spawn the user's `codex app-server` and speak newline-delimited JSON-RPC over stdio.
- **Do not fork it.** It is an Effect application (orchestrator 22k lines, projection store 15k, Claude adapter 20k). Copy a few leaf pieces and learn the rest.
- **Open risk, resolve before shipping:** Anthropic's policy on subscription auth in third-party products (§2.7).

## 1. License

`LICENSE`: MIT, `Copyright (c) 2026 T3 Tools Inc.`

**Reuse requires:** include that copyright line and the full MIT permission notice "in all copies or substantial portions". In practice: keep a `THIRD_PARTY_LICENSES` entry with the full text, and a header on each copied or adapted file, for example:

```ts
// Adapted from T3 Code (https://github.com/pingdotgg/t3code, commit fb230fa)
// Copyright (c) 2026 T3 Tools Inc. MIT License, see THIRD_PARTY_LICENSES.
```

No NOTICE file, no copyleft, no patent clause.

**Not covered by MIT** (`TRADEMARK.md`): the names T3 Code, T3 Connect, T3 Tools, the T3 wordmark, logos, icons, `assets/`, trade dress.

**Third-party code inside the repo** (`third-party-licenses.config.json`), with its own notices if copied:

| Part | License / holder |
|---|---|
| `apps/web/src/components/files/office/` | MIT, opencode (`LICENSE.opencode`) |
| `packages/shared/src/qrCode.ts` | MIT, Project Nayuki (file header) |
| `native/libghostty-vt/` | MIT, Mitchell Hashimoto and Ghostty contributors |
| `packages/terminal-ghostty/src/fonts/` | own `LICENSE` (not read) |
| keyboard assist (`softwareKeyboard.ts`) | MIT, Drifty Co. |
| Apple Speech engine | MIT, Callstack / S. Rybczak |
| notification sound | CC0 |

None of these is in the reuse table (§6). `packages/effect-codex-app-server/src/_generated` is generated from the `openai/codex` schema at ref `687a119f` (`scripts/generate.ts:20-22`); generate your own instead.

`@anthropic-ai/claude-agent-sdk` and the `claude` binary are **not** MIT-by-association; they are under Anthropic's terms.

## 2. Driving Claude Code

### 2.1 SDK, not raw CLI

- Dependency: `@anthropic-ai/claude-agent-sdk` `0.3.326` (`apps/server/package.json:37`).
- The user's binary is passed as `pathToClaudeCodeExecutable` from a `binaryPath` setting that defaults to `claude` (`packages/contracts/src/settings.ts:916`, `CLAUDE:3238`).
- Option builder: `makeClaudeQueryOptions`, `CLAUDE:~3060-3260`.

### 2.2 Session create / resume

- New: T3 picks the UUID and passes `sessionId`. Resume: `resume: nativeThreadId`, optionally `resumeSessionAt: <message uuid>` (`CLAUDE:3131-3133`, `3208`).
- Fork and history reads use SDK `forkSession` / `getSessionMessages`, run in a worker process (`CLAUDE:1695-1745`).
- One long-lived `query()` per session; `prompt` is an async iterable fed from a queue, one `SDKUserMessage` per turn (`CLAUDE:1973-1979`, `~3940-3955`).
- "Session to resume is gone" is detected and becomes a fresh session with the history handed over (`CLAUDE:521-530`, `937`).
- Before reopening a session, wait for the previous CLI process to exit (10 s cap) (`CLAUDE:1946-1964`).

### 2.3 Interrupt and steer

- Stop: `query.interrupt()` (`CLAUDE:2667-2687`), then wait up to 10 s for confirmation (`CLAUDE:506`). On timeout the turn **stays open** and the user is offered a force stop (`CLAUDE:18405-18428`). Force = `close()`.
- Steer (message during a running turn): push another user message with `priority: "next"`; `"now"` can cut off a reply or tool (`CLAUDE:18515-18521`).

### 2.4 Permissions

- A `canUseTool` callback is installed in every mode, because `AskUserQuestion` and ask rules come through it too (`CLAUDE:16159-16455`).
- The callback raises a persisted "runtime request", then blocks on a deferred until the UI answers.
- Result mapping (`CLAUDE:5685-5745`): accept → `{behavior:"allow", updatedInput}`; accept for session → also `updatedPermissions` rewritten to `destination:"session"`; decline → `{behavior:"deny", message}` (user's feedback in the message); cancel → deny with `interrupt:true`.
- `ExitPlanMode` is captured as a plan card and denied with "wait for the user" (`CLAUDE:~16330-16352`). `AskUserQuestion` answers go back in `updatedInput.answers` (`~16270-16295`).

### 2.5 Streaming

- `includePartialMessages: true` (`CLAUDE:3204`). `stream_event` → `message_start`, `content_block_start/delta` (`text_delta`, `thinking_delta`), `message_delta` (usage) (`CLAUDE:14153-14300`). `result` ends the turn. `system/init` carries `session_id`.
- Text deltas are coalesced and flushed every 50 ms (`CLAUDE:11740`, `ORCH/Adapters/ProviderTextDeltaCoalescer.ts`).
- Subagent frames are told apart by `parent_tool_use_id`.

### 2.6 Custom MCP tools

T3 runs one **HTTP MCP server inside its own server** and gives each session a bearer token (`CLAUDE:3383-3413`):

```ts
mcpServers: { "t3-code": { type: "http", url, headers: { Authorization }, timeout: 65 * 60 * 1000 } },
allowedTools: ["mcp__t3-code__*"]   // read-only sandbox: explicit read-tool list
```

- Tokens: random, stored hashed, scoped to a thread/session, revoked with it, die after 24 h idle (`apps/server/src/mcp/McpSessionRegistry.ts:71-75, 119-166, 217-234`). `/mcp` refuses any browser `Origin` (`apps/server/src/httpCors.ts:21`).
- The SDK would put `mcpServers` (with the token) on the CLI's argv. T3 sends credentials over stdin instead (`CLAUDE:1980-1981`, `ORCH/Adapters/ClaudeStdio.ts`).

### 2.7 Policy (check before building the product around this)

From Anthropic's docs, read 2026-12-27:

- [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview): "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."
- [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): developers building with the Agent SDK should use API keys and may not route requests through Free/Pro/Max credentials for users, or collect or relay claude.ai tokens. It also says this does not prevent an end user signing in to the **unmodified** Claude Code binary with their own subscription. Running Claude Code in your product requires agreeing to the Commercial Terms, leaving the binary and its auth methods intact, and not paying for or reselling usage. No "Claude Code" or Anthropic names/logos in product or feature names.

A local companion driving the user's own binary sits between those two statements. My reading: get Anthropic's written confirmation; support the user's API key as a first-class option; never touch their credentials; say "works with Claude Code" in plain text only. OpenAI's terms for Codex were **not** checked.

### 2.8 Recommended sketch for Picassio

The isolation options are my recommendation (verified in the SDK docs), **not** what T3 does: T3 is a coding agent and loads user settings and built-in tools.

```ts
import { query } from "@anthropic-ai/claude-agent-sdk";

const q = query({
  prompt: inbox,                          // AsyncIterable<SDKUserMessage>
  options: {
    pathToClaudeCodeExecutable: userClaude,
    cwd: projectScratchDir,
    ...(saved ? { resume: saved } : { sessionId: randomUUID() }),
    includePartialMessages: true,
    permissionMode: "default",            // set explicitly: settings can change the default
    settingSources: [],                   // no user/project allow rules or hooks
    strictMcpConfig: true,                // also drops the user's claude.ai connectors
    tools: [],                            // no Bash/Read/Edit
    // token may show up on the CLI's argv (trap 4): make it short-lived and session-scoped
    mcpServers: { picassio: { type: "http", url, headers: { Authorization: `Bearer ${tok}` } } },
    allowedTools: ["mcp__picassio__read_project"],  // read tools only; these skip canUseTool
    canUseTool: async (name, input, { signal, toolUseID }) =>
      (await askUser(name, input, signal))
        ? { behavior: "allow", updatedInput: input }
        : { behavior: "deny", message: "User declined." },
    systemPrompt: { type: "preset", preset: "claude_code", append: PICASSIO_RULES },
  },
});

inbox.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });

for await (const m of q) {
  if (m.type === "system" && m.subtype === "init") save(m.session_id);
  else if (m.type === "stream_event") onDelta(m.event);      // content_block_delta / text_delta
  else if (m.type === "assistant" || m.type === "user") onItems(m); // tool_use / tool_result
  else if (m.type === "result") endTurn(m);
}
await q.interrupt();   // stop button
```

Raw CLI equivalent, only if the SDK cannot be used (the control protocol for approvals is SDK-internal and I did not verify it):
`claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --session-id <uuid> | --resume <id> --mcp-config <file> --strict-mcp-config --setting-sources "" --tools "" --permission-mode default`

## 3. Driving Codex

### 3.1 Process and framing

- `codex app-server` (+ user launch args; `-c thread_unload_delay_secs=0` in one case) (`apps/server/src/provider/codexLaunchArgs.ts:27`). The help text marks app-server **experimental**.
- One JSON object per line on stdin/stdout, request/response/notification by `id`/`method`, **no `jsonrpc` field** (`packages/effect-codex-app-server/src/protocol.ts:123, 480-500`). Stray non-protocol lines are skipped; incoming message size is capped.
- **One app-server serves many threads**; frames are routed by thread/turn id (`CODEX:2215`).
- Handshake: `initialize {clientInfo, capabilities:{experimentalApi:true, optOutNotificationMethods}}` then notification `initialized`; 30 s timeout; version parsed from `userAgent` for feature gates (`CODEX:2783-2844`, `433-436`).

### 3.2 Methods used

| Purpose | Method | Ref |
|---|---|---|
| create / resume / fork | `thread/start`, `thread/resume`, `thread/fork` (fallback `thread/unarchive`) | `CODEX:10283, 9432-9460, 11809` |
| run / add / stop | `turn/start`, `turn/steer` (`expectedTurnId`), `turn/interrupt` (`threadId`,`turnId`; retried 1 s × 30 on overload) | `CODEX:9709, 10664, 3035-3043` |
| history, config | `thread/read`, `thread/list`, `config/read`, `thread/compact/start`, `thread/unsubscribe` | `CODEX:1363-1396, 9519, 9565, 10455` |
| MCP | `mcpServerStatus/list`, `config/mcpServer/reload`, `mcpServer/oauth/login` | `CODEX:11444-11482` |

Each request has a deadline (2 min for thread/turn starts, `CODEX:647`); a wedged app-server is retired and respawned.

### 3.3 Events

`turn/started`, `item/started`, `item/completed`, `item/agentMessage/delta {threadId,turnId,itemId,delta}`, `item/reasoning/summaryTextDelta`, `item/reasoning/textDelta`, `item/commandExecution/outputDelta`, `item/plan/delta`, `turn/plan/updated`, `thread/tokenUsage/updated`, `account/rateLimits/updated`, `mcpServer/startupStatus/updated`, `error`, `thread/closed`, `turn/completed` (handlers `CODEX:6389-9200`). `turn.status`: `completed | interrupted | failed | inProgress`.

### 3.4 Approvals (server → client **requests**, answered with the same `id`)

- `item/commandExecution/requestApproval`, `item/fileChange/requestApproval` → `{decision: "accept"|"acceptForSession"|"decline"|"cancel"}` (`CODEX:7529, 7612`).
- `mcpServer/elicitation/request` → `{action: "accept"|"decline"|"cancel", content?, _meta?}`. **MCP tool approvals arrive here** (`CODEX:7747`, `apps/server/src/provider/CodexMcpElicitation.ts:310`).
- Also `item/permissions/requestApproval`, `item/tool/requestUserInput`, legacy `execCommandApproval`, `applyPatchApproval` (`CODEX:7685-8051`).

### 3.5 Policy mapping (`CODEX:868-945`)

| T3 mode | `approvalPolicy` | turn `sandboxPolicy.type` |
|---|---|---|
| approval-required | `untrusted` | `readOnly` |
| auto-accept-edits / auto | `on-request` (auto: `approvalsReviewer:"auto_review"`) | `workspaceWrite` |
| full-access | `{granular:{...}}` | `dangerFullAccess` |

`thread/start` / `resume` take `sandbox: "read-only"|"workspace-write"|"danger-full-access"`; `turn/start` takes the `sandboxPolicy` object. On resume T3 loads with read-only unless full access, because Codex may continue an active goal with the old permissions before the new turn (`CODEX:950-972`).

### 3.6 MCP wiring

Per thread, through `config` on `thread/start`/`resume` using dotted keys (`CODEX:1983-2012`); unwanted servers are turned off with `mcp_servers.<name>.enabled=false` (`CODEX:2068`).

### 3.7 Sketch

```jsonc
→ {"id":1,"method":"initialize","params":{"clientInfo":{"name":"picassio","title":"Picassio","version":"0.1.0"},
     "capabilities":{"experimentalApi":true,"requestAttestation":false}}}
← {"id":1,"result":{"userAgent":"..."}}
→ {"method":"initialized"}
→ {"id":2,"method":"thread/start","params":{"cwd":"/scratch/p1","sandbox":"read-only","approvalPolicy":"on-request",
     "developerInstructions":"...","config":{"mcp_servers.picassio":
       {"url":"http://127.0.0.1:PORT/mcp","http_headers":{"Authorization":"Bearer T"},"tool_timeout_sec":600}}}}
← {"id":2,"result":{"thread":{"id":"<threadId>"}}}          // persist; later: thread/resume {"threadId":...}
→ {"id":3,"method":"turn/start","params":{"threadId":"<threadId>","input":[{"type":"text","text":"...","text_elements":[]}]}}
← {"id":3,"result":{"turn":{"id":"<turnId>"}}}
← {"method":"item/agentMessage/delta","params":{"threadId":"…","turnId":"…","itemId":"…","delta":"Hi"}}
← {"id":90,"method":"mcpServer/elicitation/request","params":{"threadId":"…","turnId":"…","serverName":"picassio","mode":"form",...}}
→ {"id":90,"result":{"action":"accept","content":{},"_meta":null}}
← {"method":"turn/completed","params":{"threadId":"…","turn":{"status":"completed",...}}}
→ {"id":4,"method":"turn/interrupt","params":{"threadId":"…","turnId":"…"}}     // stop button
```

Unresolved for Picassio: a read-only sandbox still lets Codex run read-only shell commands and read the user's files. I did not find or verify a supported way to remove its shell tool.

## 4. Architecture

### 4.1 Provider adapter

`packages/provider-core/src/server/ProviderAdapter.ts`:

- Adapter: `getCapabilities`, `planSelectionTransition`, `openSession` (`:1210-1231`).
- Session runtime (`:919-1184`): `ensureThread`, `resumeThread`, `startTurn`, `steerTurn`, `interruptTurn`, `respondToRuntimeRequest`, `readThreadSnapshot`, `rollbackThread`, `forkThread`, event stream, `invalidated`; optional `stopTask`, `compactThread`, `applyModelSelection`.
- App ids and native ids are separate (`providerThread.nativeThreadRef.nativeId`).

Picassio needs only: `openSession / startTurn / steer / interrupt / respond / events / close`.

### 4.2 Normalized events

`ProviderAdapterEvent` (`ProviderAdapter.ts:155-336`): `app_thread.created`, `provider_session.updated`, `provider_thread.updated`, `provider_turn.updated`, `node.updated`, `subagent.updated`, `message.updated`, `turn_item.updated`, `steer.updated`, `command_output.delta`, `runtime_request.updated`, `plan.updated`, `turn.terminal`, and a few more.

The useful idea: mostly **entity snapshots ("this item is now X")**, not fine deltas. Upserts are idempotent; only high-volume text/output is delta-shaped. Domain model: thread → run → attempt → node/turn item, plus runtime request (approval/question).

### 4.3 Persistence, ordering, replay

- SQLite. `orchestration_v2_events(sequence INTEGER PK AUTOINCREMENT, event_id UNIQUE, command_id, thread_id, run_id, …, payload_json)` plus `projection_*` tables holding indexed columns + `payload_json` (`apps/server/src/persistence/Migrations/055_OrchestrationV2.ts`).
- Client writes are **commands with a `commandId`**; `command_receipts(command_id PK, result_sequence, status, error)` makes retries idempotent.
- Events and projections commit in one transaction, then publish (`ORCH/EventSink.ts:393-415, 472`).
- Side effects (start turn, continue after restart) go through a leased **outbox** (`ORCH/EffectOutbox.ts`).
- Subscribe: client sends `afterSequence` + `eventLogId`. Server subscribes live first, then replays; if the gap is over 128 events or 1 MiB, the cursor is from another log, or it was pruned, it sends a fresh snapshot (`ORCH/ThreadStream.ts:31-33, 129-147`; `apps/server/src/ws.ts:1620-1760`). A `synchronized` marker says "caught up".
- Client drops anything with `sequence <= state.sequence` (`packages/client-runtime/src/state/threadStream.ts:63`), resumes from its cache with `afterSequence` (`environmentThreads.ts:1898`).

### 4.4 Error recovery

`ORCH/ProviderRuntimeRecoveryService.ts`: on startup and shutdown, every non-terminal run is marked interrupted/cancelled with a visible "server restarted" detail (`:363`), pending approvals **expire** (`:803`), and continuation is queued only when configured; a user prompt that may not have been sent is held for explicit review (`~:553`). Copy this rule set: never silently resend, never leave a spinner or a dead approval button.

### 4.5 Auth and pairing (browser ↔ server)

- One-time pairing code: 12 chars from a 32-symbol alphabet without look-alikes (`packages/contracts/src/auth.ts:293-294`), rejection-sampled, 5 min TTL, consumed atomically (`apps/server/src/auth/PairingGrantStore.ts:326, 347-376, 647-660`).
- Exchanged for a 30-day session (cookie, bearer or DPoP-bound); WebSocket uses a 5-minute `wsTicket` minted over authenticated HTTP (`auth/SessionStore.ts:496-497`, `auth/http.ts:177`).
- Scopes per RPC (`auth/RpcAuthorization.ts`), revocable clients, Origin check (`auth/EnvironmentAuth.ts:853-875`; a missing Origin is allowed).

For Picassio (my recommendation, not from T3): have the companion **dial out** to Picassio over WSS after a one-time code. A hosted web page calling `127.0.0.1` runs into browser local-network permission prompts, CORS and DNS-rebinding issues.

## 5. Chat UI patterns worth copying

| Pattern | Where |
|---|---|
| Split streaming markdown into top-level blocks so finished blocks do not re-render; fall back to one block for document-wide syntax (footnotes, reference links, raw HTML) | `packages/shared/src/markdownStreamBlocks.ts` (512 lines, no imports), used at `apps/web/src/components/ChatMarkdown.tsx:944` |
| Do not run heavy renderers (highlight, preview, "run" button) until the code fence is closed | `ChatMarkdown.tsx:2297-2343` |
| Coalesce deltas server-side (50 ms) | §2.5 |
| Tool calls as rows with status, grouped when consecutive, details on demand | `chat/TimelineWorkEntryRow.tsx`, `TimelineWorkGroupRows.tsx` |
| Approval in two places: a timeline row and composer buttons. Cancel turn / Decline / Always allow this session / Approve once | `chat/TimelinePendingApprovalRow.tsx`, `ComposerPendingApprovalActions.tsx:25-45` |
| Sending while running = steer or queue (modifier click picks the other); queue is visible, reorderable, editable | `chat/ComposerPrimaryActions.tsx:~470-500`, `QueuedRunsControl.tsx`, `ORCH/QueuedRunOrder.ts` |
| Optimistic user message reconciled by client-generated message id | `chat/optimisticUserMessages.ts` |
| Follow-the-bottom that yields to user scrolling; virtualized list (`@legendapp/list`) | `chat/useTimelineFollow.ts`, `timelineScrollAnchoring.ts` |
| Stop that admits failure ("still running, force stop?") | §2.3 |

## 6. Reuse table

| Module | What it does | Lines | Drags in | Verdict |
|---|---|---|---|---|
| `packages/shared/src/markdownStreamBlocks.ts` | stream-safe block splitter | 512 | nothing | **Copy** (with its test; test uses `wordsHast`, so rewrite assertions) |
| `ORCH/ThreadStream.ts` `decideThreadResume` | replay vs snapshot | ~20 | nothing | **Copy** the function, not the file (675) |
| `packages/client-runtime/src/state/threadStream.ts` | cursor dedupe reducer | 131 | contracts, Effect types | **Adapt** |
| `CLAUDE:5685-5745` permission mapping | decision → `PermissionResult` | ~60 | SDK types | **Adapt** |
| `CODEX:868-945` policy mapping | mode → approval/sandbox | ~80 | Effect, generated schema | **Adapt** the table |
| `apps/server/src/provider/CodexMcpElicitation.ts` | elicitation ↔ approval UI | 360 | Effect schema | **Adapt** the response rules |
| `apps/server/src/mcp/McpSessionRegistry.ts` | per-session MCP tokens | 263 | Effect services, contracts | **Learn** (rewrite in ~50 lines) |
| `ORCH/QueuedRunOrder.ts` | queue ordering | 110 | domain model | **Learn** |
| `Migrations/055_OrchestrationV2.ts` | event + projection schema | 329 | Effect SQL | **Learn** (events + receipts only) |
| `auth/PairingGrantStore.ts`, `SessionStore.ts`, `EnvironmentAuth.ts` | pairing, sessions, DPoP | 4.2k | Effect, own DB | **Learn** |
| `packages/effect-codex-app-server` | typed app-server client | 1.3k + generated | Effect | **Learn**; use `codex app-server generate-ts` and a ~100-line client |
| `CLAUDE`, `CODEX` adapters | full provider adapters | 20k, 12k | Effect, whole orchestrator | **Learn** (read for edge cases) |
| `ProviderAdapter.ts` | adapter interface | 1.2k | Effect, contracts | **Learn** (keep the 6-method core) |
| `ORCH/EventSink.ts`, `EffectOutbox.ts`, `ProjectionStore.ts`, `Orchestrator.ts` | event sourcing engine | 2k, 1.2k, 15k, 22k | everything | **Do not copy** |
| `ChatMarkdown.tsx`, `MessagesTimeline*.ts(x)` | chat UI | 2.7k, 2.5k + 3.6k | Effect atoms, `gt-react`, `@pierre/*`, app stores | **Learn** |

## 7. Traps

1. **Policy** (§2.7). Biggest one.
2. `allowedTools`, settings allow rules and permissive modes **skip `canUseTool`**. Without `settingSources: []` the user's own rules apply inside your app.
3. Without `strictMcpConfig`, the user's MCP servers and claude.ai connectors (mail, drive) are available to the agent. Codex likewise loads servers from the user's config unless disabled.
4. MCP bearer tokens on the command line are visible in the process list.
5. Long MCP tools (renders, generation jobs) need raised timeouts; T3 uses 65 min. Prefer "start job, poll status" tools.
6. Interrupt is a request, not a guarantee. Keep the turn open until confirmed; kill the process tree as the fallback.
7. Resume can fail (session store gone, or changed by a terminal `claude --resume`, `CLAUDE:1637`). Keep your own transcript.
8. Codex app-server is experimental and version-sensitive: T3 gates features by version and pins a schema ref. Record the minimum version you test.
9. Approvals die with the process. Expire them on restart.
10. Replaying a long delta log to a reconnecting client: cap it and snapshot.
11. Copying any orchestrator file pulls in Effect and the contracts package.
