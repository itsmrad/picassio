# Connecting a user's own Claude Code / Codex to Picassio

Researched 2026-12-27 from official pages. Local CLIs: Claude Code 2.1.355, codex-cli 0.180.0. Terms change often; re-check before launch. This is not legal advice.

## Recommendation

**Build (a): a hosted remote MCP server (Streamable HTTP) that users add to their own Claude Code or Codex.**

- It is the only one of the three designs that both vendors clearly support.
- Picassio never sees, stores or relays a Claude or ChatGPT credential.
- One server serves both clients, with no local software to ship or update.
- Cost: the user types in their terminal, not in a Picassio chat panel. Picassio should show their edits live.

Start with project-scoped, expiring, revocable access tokens. Add OAuth 2.1 before public launch. Do not build the companion (b) on subscription logins without written approval from Anthropic and OpenAI.

## 1. Terms

| Design | Anthropic | OpenAI |
|---|---|---|
| (a) Remote MCP in the user's own CLI | Clearly allowed (ordinary use of Claude Code) | Clearly allowed (documented Codex feature) |
| (b) Local companion runs the official CLI | **Unclear** | **Unclear** |
| (c) Picassio server uses the user's login | Forbidden if we collect, store or relay credentials. One narrow hosted exception, below | Forbidden |

### Anthropic

Source: [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)

- "**OAuth authentication** is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications."
- "**Developers** building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow."
- "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code as described under *Can customers offer Claude Code in their products?* above."
- "Unless we've mutually agreed otherwise, preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial Terms of Service and complying with the conditions below"
- Conditions: "The Claude Code binary must not be modified. Claude Code must be installed and run as published by Anthropic, and customers may not remove, disable, or restrict any authentication method built into it" and "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf."
- "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK."

[Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview): "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."

[Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (effective 2025-10-08):
- "You may not share your Account login information, Anthropic API key, or Account credentials with anyone else."
- Prohibited: "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise."

Reading of (b): the user signs in to the unmodified binary on their own machine, which the text permits. But a Picassio companion that launches it is arguably "running Claude Code in your products" (so Commercial Terms apply), and arguably offers claude.ai rate limits for our product. Using the Agent SDK with a subscription login is the riskier variant. With the user's own API key, (b) is fine.

Correction to the assumption on (c): Anthropic does allow a platform to *host* the unmodified binary where the end user signs in themselves, under the Commercial Terms. That is not the same as our server holding their login, which is forbidden.

Branding: we may say Picassio "works with Claude Code" in plain text, but may not use Anthropic names or logos in product or feature names.

### OpenAI

[Terms of Use](https://openai.com/policies/terms-of-use/) (effective 2026-01-01):
- "You may not share your account credentials or make your account available to anyone else and are responsible for all activities that occur under your account."
- Prohibited: "Automatically or programmatically extract data or Output (defined below)."

[Sign in with ChatGPT (SIWC) Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) (effective 2026-11-04). These govern apps that use SIWC, not a user's own `codex login`:
- "Any persistent storage of Authentication Tokens must be local and under the user's control, not in a remote or managed environment."
- "Requests must originate from the user's local runtime or a remote runtime only that user controls."
- Prohibited: "Using one user's subscription to fulfill another user's requests."
- "Use the user's plan only for the application they connected."
- "Users must be able to use their ChatGPT plan through SIWC without paying you or upgrading to a paid version of your application."

[SIWC plan usage docs](https://developers.openai.com/siwc/token-sharing-open-source): "These docs explain ChatGPT plan usage for open-source and locally hosted apps. If you're interested in offering it in a paid or remotely hosted app, complete the [interest form](https://openai.com/form/sign-in-with-chatgpt-interest/)."

[App-server docs](https://learn.chatgpt.com/docs/app-server): "Use it when you want a deep integration inside your own product: authentication, conversation history, approvals, and streamed agent events."

[Auth docs](https://learn.chatgpt.com/docs/auth): "Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs. Don't expose Codex execution in untrusted or public environments."

Reading of (b): nothing quoted forbids a local program driving the user's own installed Codex, and app-server is documented for embedding. Nothing quoted explicitly grants a commercial product that use of a ChatGPT plan either. The sanctioned third-party route is SIWC, which for a paid or remotely hosted app means the interest form.

## 2. Adding the MCP server

`https://mcp.picassio.example/mcp` is a placeholder.

### Claude Code ([docs](https://code.claude.com/docs/en/mcp))

```sh
# token (the expanded value is saved in the user's Claude config)
claude mcp add --scope user --transport http picassio https://mcp.picassio.example/mcp \
  --header "Authorization: Bearer $PICASSIO_TOKEN"

# OAuth
claude mcp add --scope user --transport http picassio https://mcp.picassio.example/mcp
claude mcp login picassio        # or /mcp in a session; --no-browser over SSH
```

`.mcp.json` (keeps the token in the environment):

```json
{"mcpServers": {"picassio": {
  "type": "http",
  "url": "https://mcp.picassio.example/mcp",
  "headers": {"Authorization": "Bearer ${PICASSIO_TOKEN}"}
}}}
```

A configured `Authorization` header disables OAuth fallback for that server.

### Codex ([docs](https://learn.chatgpt.com/docs/extend/mcp))

```sh
export PICASSIO_TOKEN=...        # must be set whenever codex runs
codex mcp add picassio --url https://mcp.picassio.example/mcp --bearer-token-env-var PICASSIO_TOKEN

# OAuth
codex mcp add picassio --url https://mcp.picassio.example/mcp
codex mcp login picassio
```

`~/.codex/config.toml`:

```toml
[mcp_servers.picassio]
url = "https://mcp.picassio.example/mcp"
bearer_token_env_var = "PICASSIO_TOKEN"
```

Codex's default tool timeout is 60 s (`tool_timeout_sec`). Render or generation tools should return a job ID and be polled.

## 3. Companion (only if approved later, or with API keys)

### Claude Code

Run in an empty directory, prompt on stdin ([headless docs](https://code.claude.com/docs/en/headless)):

```sh
claude -p --model sonnet --effort medium \
  --output-format stream-json --verbose --include-partial-messages \
  --strict-mcp-config --mcp-config picassio-mcp.json \
  --tools "" --allowedTools "mcp__picassio" --permission-mode dontAsk \
  --setting-sources "" --disable-slash-commands \
  --system-prompt "You edit a Picassio project with the Picassio tools only." \
  --json-schema "$(cat schema.json)" < prompt.txt
# follow-up turn: same command plus  --resume <session_id>
```

- `--tools ""` removes file, shell and web tools. Verified: the only tools listed were `mcp__picassio__get_project` and, with a schema, `StructuredOutput`.
- `--setting-sources ""` matters. Without it, the user's skills and plugins loaded even with `--strict-mcp-config`.
- Do not use `--bare`: it does not use the subscription login.
- Cancel: send SIGINT (ends the turn), then kill. SIGTERM exits 143 and records no result.
- Version: `claude --version` gives `2.1.355 (Claude Code)`. Prefer feature detection from the `capabilities` array in `system/init`.

Events (one JSON object per line):

| Event | Fields | Status |
|---|---|---|
| `system` / `init` | `session_id`, `tools`, `mcp_servers[{name,status}]`, `model`, `permissionMode`, `apiKeySource`, `claude_code_version`, `capabilities` | Observed |
| `assistant` | `message.content[]` (`text`, `tool_use`), `message.usage` | Envelope observed (error text only); `tool_use` from docs |
| `user` | `message.content[]` with `tool_result` | Docs |
| `stream_event` | partial deltas, e.g. `event.delta.text` | Docs |
| `system` / `api_retry` | retry progress | Docs |
| `result` | `subtype`, `is_error`, `result`, `structured_output`, `session_id`, `num_turns`, `total_cost_usd`, `usage{input_tokens,output_tokens,cache_read_input_tokens,cache_creation_input_tokens}`, `modelUsage`, `permission_denials`, `terminal_reason`, `api_error_status`, `api_error_code` | Observed except `structured_output` (docs) |

**Parsing trap (observed):** a failed run returned `subtype: "success"` with `is_error: true` and exit code 1. Check `is_error`, not `subtype`. Also check `mcp_servers[].status` in `init`.

**Test limit:** two Haiku calls, both refused with 403 `oauth_not_allowed_for_organization` ("plan has ended or a payment is past due"), zero tokens. No successful turn, tool call or structured output was observed. The login in this shell's `CLAUDE_CONFIG_DIR` needs checking.

### Codex

Not executed. Flags are from local `--help` and `codex features list`; config keys from the [config reference](https://learn.chatgpt.com/docs/config-file/config-reference); events from the [non-interactive docs](https://learn.chatgpt.com/docs/non-interactive-mode).

```sh
codex exec --json --skip-git-repo-check --ignore-user-config --ignore-rules \
  -s read-only --web-search disabled --no-subagents \
  -m "$MODEL" --effort medium \
  --disable shell_tool --disable unified_exec --disable view_image \
  --disable image_generation --disable apps --disable plugins --disable hooks \
  --disable multi_agent --disable browser_use --disable computer_use \
  -c 'mcp_servers.picassio.url="https://mcp.picassio.example/mcp"' \
  -c 'mcp_servers.picassio.bearer_token_env_var="PICASSIO_TOKEN"' \
  -c 'mcp_servers.picassio.required=true' \
  -c 'mcp_servers.picassio.default_tools_approval_mode="approve"' \
  -c 'approval_policy="never"' \
  --output-schema schema.json - < prompt.txt

# follow-up turn: shared flags go before "resume"
codex exec <same flags> resume <thread_id> - < prompt.txt
```

Verify before relying on it:
- `-c` is marked deprecated in 0.180 help. The alternative is a `-p <profile>` config file.
- No documented flag removes the patch tool; the read-only sandbox is what blocks writes.
- The config reference says `unified_exec` user opt-outs are ignored. `shell_tool=false` is what disables command tools. Confirm the final tool list with a real run.
- `--ignore-user-config` still uses the user's login.

Events: `thread.started {thread_id}`, `turn.started`, `item.started` / `item.completed {item{id,type,...}}` (agent messages, reasoning, MCP tool calls and others), `turn.completed {usage{input_tokens,cached_input_tokens,output_tokens,reasoning_output_tokens}}`, `turn.failed`, `error`. With a schema, the final `agent_message` text is the JSON.

Cancel: `exec` has no cancel command, so signal the process group. If clean cancel is needed, use [app-server](https://learn.chatgpt.com/docs/app-server) over stdio instead: `thread/start`, `thread/resume`, `turn/start` (takes `effort`, `outputSchema`), `turn/interrupt`, `thread/tokenUsage/updated`, `turn/completed` (check `turn.status`).

Version and login checks: `codex --version` (`codex-cli 0.180.0`), `codex login status`.

## 4. Authorization for the hosted server

| | Access token (PAT) | OAuth 2.1 |
|---|---|---|
| Claude Code | `--header`, `headers`, `headersHelper` | `claude mcp login`; dynamic registration (DCR), Client ID Metadata Documents (CIMD), or a pre-set `--client-id` |
| Codex | `bearer_token_env_var`, `http_headers` | `codex mcp login`; CIMD, DCR, or `--oauth-client-id` |
| User effort | Copy a token | Browser click |
| Our effort | Small | Authorization server and metadata |
| Unattended runs | Works | Sign in interactively first; `claude -p` cannot run the flow |

The [MCP authorization spec 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) requires servers to publish Protected Resource Metadata (RFC 9728) and clients to send resource indicators (RFC 8707). It recommends CIMD and marks DCR deprecated, kept for compatibility. A pasted PAT is outside that OAuth flow.

Plan:
1. **Now:** PAT, scoped to one project, hashed at rest, expiring, revocable, shown once.
2. **Before public launch:** OAuth 2.1 with PKCE, using a hosted identity provider rather than our own server. Support CIMD with DCR fallback, and validate token audience.
3. Either way: enforce project permissions on every tool call, mark read-only tools, and require confirmation for destructive or credit-spending actions on the server. Project content returned by tools can carry prompt injection.
