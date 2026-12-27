# Codenaya: what Picassio can reuse

Source: `/home/ubuntu/code/projects/codenaya`, read at `origin/main` 48634350c (2026-12-24). The working checkout is older (1b98edbbe, 2026-11-16). Read-only; nothing was run. All paths below are in Codenaya.

## 1. License verdict

`LICENSE` is AGPL-3.0; `package.json` and README say `AGPL-3.0-only`. The copyright line is "Codenaya contributors". There is no CLA or copyright assignment; `CONTRIBUTING.md` only says contributions are under the same license (inbound = outbound).

The owner can relicense code **they wrote**. They cannot relicense other people's code without their written permission, or vendored third-party code beyond that code's own license.

**Safe to move under a new license (owner-authored, post-dates the scaffold phase, no other git author):**
- `src/features/integrations/server/{crypto/**, url-guard.ts, mcp/**}`
- `src/features/ai-providers/**`, except `registry.ts`, `catalog.ts`, `server/{ai-sdk-model,editor-model,platform-model}.ts`
- `src/features/sandbox-preview/server/**`
- `src/features/conversations/inngest/{loop-detector.ts, build-check-gate.ts, lib/**}`, newer components

This assumes "Anupam", "Anupam Das" and "itsmrad" are all the owner. Authorship by git does not prove code was not pasted from elsewhere.

**Needs care:**

| What | Issue | Action |
|---|---|---|
| Files touched by others: `ai-providers/{registry,catalog}.ts`, `server/{ai-sdk-model,editor-model,platform-model}.ts` (sunny.html, EroNiiChan); `src/lib/rate-limit.ts` (sunny.html); `agent-run.tsx`, `chat-message.tsx` (hr5ht, sunny.html); `agent-model-select.tsx` (EroNiiChan, Harshit Garg); `conversation-sidebar.tsx` (EroNiiChan); `process-message.ts`, `constants.ts`, some tools (hr5ht) | Third-party copyright in part | Get permission, or drop their lines (`git blame`; shares are small, `ai-sdk-model.ts` is ~45% sunny.html) |
| `src/components/ai-elements/*` | Looks like Vercel AI Elements (registry in `components.json`; upstream Apache-2.0). Local edits. **Missing from THIRD_PARTY_NOTICES.md** | Reinstall from upstream, keep notice |
| `src/components/ui/*` | shadcn/ui (MIT); `components.json` also lists the Aceternity registry, so `custom-cursor`, `site-cursor`, `bracket-cursor`, `spotlight` may be Aceternity (own terms) | Regenerate shadcn; skip the rest |
| Scaffold phase, commits "01: project setup" … "16: billing & final polish" (Feb–Mar 2026) | **Inference, unverified:** the chapter list and stack match the public "Polaris" AI-IDE tutorial (Code with Antonio). No reference to it in the repo | Ask the owner. If so, don't copy files born in that phase (`process-message.ts`, `conversation-sidebar.tsx`, first agent tools, IDE layout) until the tutorial's terms are checked |
| `globals.css` chat keyframes (Beautiful UI, MIT), `integrations/community-catalog.json` (awesome-mcp-servers, MIT) | Listed in `THIRD_PARTY_NOTICES.md` | Keep notices if copied |
| `.agents/skills/**` | Third-party skills | Don't copy |

## 2. Area notes

- **Auth:** Clerk (`src/proxy.ts`, `convex/auth.ts`, `convex/auth.config.ts`, `src/features/auth/server/require-user-id.ts`). Ownership is checked at three boundaries (`docs/ENGINEERING.md` §1, ADR 0001). Heavily Convex + Clerk + Next. Take the pattern, not the code.
- **Agent loop:** Inngest + `@inngest/agent-kit` 0.13.2 with **three patch-package patches** (`patches/`): initial, OpenAI length cutoff, broken tool JSON. `process-message.ts` is 1272 lines. Very coupled. Do not adopt AgentKit without a reason.
- **Streaming:** token streaming is bolted on. `convex/modelRelay.ts` + `server/{model-relay,relay-claim,stream-assembler}.ts` exist because Inngest returns whole replies and a Next function is cut at 300 s (ADR 0019). Off by default, never used for BYOK. A long-lived Node worker streaming into Postgres avoids all of this.
- **BYOK:** AES envelope encryption, KEK providers local / GCP KMS / AWS KMS, AAD bound to an immutable `secretRef`, masked preview, HMAC fingerprint, rewrap for rotation. No silent fallback to the platform key (ADR 0002). Providers: openrouter, openai, anthropic, groq, custom.
- **Claude Code / Codex integration:** none found (grep of `src`, `convex`, `scripts`). Build it fresh.
- **Sandbox:** clean vendor-neutral seam (ADR 0015): `server/provider/{types,e2b,blaxel,daytona,registry,failover,ids,helpers}.ts`. Ownership lives in sandbox metadata. For Picassio it is relevant only if agent-written code or renders must run isolated; skip otherwise.
- **Persistence:** Convex tables in `convex/schema.ts`, `conversations.ts`, `messageQueue.ts`, `liveText.ts`, `checkpoints.ts`. Fully Convex; redesign in Postgres. Ideas: one active run per project enforced in one transaction, server-side message queue and "steer" (ADR 0020), live-text row separate from the final message.
- **UI:** React + Tailwind 4 + shadcn. Resizable panels are `allotment` (`project-id-layout.tsx`, overrides in `globals.css` ~l.267). Tokens are in `globals.css` (`@theme`, `:root`, `.dark`; text pairs held to 4.5:1). Model picker: `conversations/components/agent-model-select.tsx`.
- **Testing:** Vitest (node; `convex-test` for Convex), Playwright with a Clerk test-user pool and a stub LLM (`e2e/stub-provider.ts`), live agent eval (`scripts/agent-eval/`, `docs/EVAL.md`). CI (`.github/workflows/ci.yml`): tsc, lint, test, build, first-load JS budget, public-HTML check. e2e is not in CI. No component tests.
- **Config:** `.env.example` (documents where each var goes), Infisical (`.infisical.json`, `dev:infisical`), feature flags by env, runtime platform model choice in `/admin` (ADR 0006). Secrets are read per request, not at module load.

## 3. Reuse table

Coupling: none = plain TS/Node; low = imports to swap; high = Convex/Next/Inngest is structural.

| File(s) | Purpose | Coupling | Verdict | What to change |
|---|---|---|---|---|
| `integrations/server/crypto/**` (+ tests) | Envelope encryption, KMS, rotation | none (sibling imports only, `node:crypto`) | **copy** | Rename env vars and `codenaya:` derivation labels (**before** storing any data). Drop unused KMS adapters |
| `ai-providers/server/sealed-key.ts` | Seal/open user API keys | low (imports sealer, `maskSecret`) | **copy/adapt** | Table names, drop sandbox table |
| `integrations/server/url-guard.ts`, `server/mcp/guarded-fetch.ts`, `ai-providers/server/base-url.ts` | SSRF guard for user URLs | none | **copy** | `base-url` reads `AI_PROVIDERS` |
| `ai-providers/{registry,model-choice,auto-route}.ts`, `server/{ai-sdk-model,test-connection}.ts` | Provider list, model build, key test | low to none | **adapt** | Replace model list; add image/video/audio providers; clear sunny.html lines |
| `ai-providers/server/{resolve-run-model,agentkit-model}.ts` | Per-run model resolution | high | learn from | Keep the rule: re-validate key ownership in the worker |
| `conversations/inngest/loop-detector.ts`, `lib/{json-args,output-limit,unknown-tools,trim-file-history,ownership-guard}.ts` | Agent-loop guardrails | logic none, types from AgentKit | **adapt** | Swap message types; these are the hard-won parts |
| `conversations/inngest/{process-message,swarm-worker}.ts`, `tools/*` | Agent run, swarm | high | learn from | Keep the tool shape: factory scoped by project, zod parse, `Error: …` strings back to the model |
| `integrations/server/mcp/{redact,fingerprint,approval,call-tool,discover-tools}.ts` | MCP tools with redaction, drift gate, approval | low (`convex-approval.ts`, `build-agent-tools.ts` excluded) | adapt later | Only when Picassio adds MCP; `redact.ts` is useful now |
| `ai-providers/server/stream-assembler.ts` | SSE chunks to final reply | none | **copy** if not using the AI SDK's own streaming | — |
| `sandbox-preview/server/provider/**` | E2B/Blaxel/Daytona seam | low (`e2b-templates`, account files use Convex) | adapt if needed | Take `types`, `e2b`, `helpers`, `ids` only |
| `conversations/components/{chat-composer,agent-model-select,agent-run,message-queue-list}.tsx` | Chat UI | medium (Convex `Id`/hooks) | adapt / learn | Replace `Id<>` with strings, hooks with your data layer |
| `src/components/ai-elements/*` | Chat primitives | none | take from upstream | Don't copy the local fork |
| `globals.css` token block, `components.json` | Design tokens | low (Tailwind 4; Clerk import) | **copy** tokens | Drop Clerk theme, landing CSS; new brand colours |
| `src/features/ai-providers/components/*` | Key management UI | medium (Convex hooks) | adapt | New data hooks |
| `src/lib/{parse-json-body,rate-limit,format-duration,utils}.ts` | Route helpers | low (`parse-json-body` uses `next/server`) | adapt | Rate limiter is per instance only; use Postgres if >1 instance |
| `vitest.config.mts`, `ci.yml`, `e2e/stub-provider.ts`, `scripts/first-load-js.mjs` | Test/CI setup | low | **adapt** | Add a Postgres service to CI so integration and e2e can run there |

## 4. Lessons that apply (from its docs)

Note: `CLAUDE.md` is mostly generic LLM coding guidance. The substance is in `HANDOVER.md`, `LOOP_LOG.md`, `docs/ENGINEERING.md` and `docs/adr/`.

1. **Code-complete is not working.** MCP shipped in 9 PRs with 398 tests and had never run against a real provider (`HANDOVER.md` §4). Smoke-test each provider (especially media generation) before building more on it.
2. **Secrets never become job/step output** (ADR 0002). Job queues persist payloads and results. Resolve keys in memory inside the worker.
3. **A job event is a trust boundary.** Re-validate model, key and ownership in the worker, not only in the API route.
4. **BYOK never falls back silently** to the platform key (ADR 0002).
5. **Bind ciphertext to its row (AAD)**; one KEK per environment; losing it loses the keys (`HANDOVER.md` §1, §3).
6. **Field allowlists** for client projections, never denylists. No "reveal secret" endpoint (`HANDOVER.md` §3).
7. **Redact everything from remote servers** through one exit; what the model sees is stored and replayed. **Destructive tools fail closed.**
8. **The server owns the message queue**; only Stop cancels a run; pause the queue after errors (ADR 0020). Client-held queues were lost with the tab.
9. **Keep large content out of listed rows** (ADR 0008: one list query was ~95% of DB reads). For Picassio: timeline JSON and transcripts in their own tables; don't bump `project.updatedAt` on every autosave.
10. **Bound every read, batch large deletes**, typed error codes, identical 404 for missing and foreign ids (`ENGINEERING.md` §3–4). Codenaya's ~110 plain `throw`s and several 700–1800 line files are the debt from skipping this early.
11. **Put the provider seam in first** for sandboxes and, for Picassio, generation vendors; direct SDK calls spread to ~10 files (ADR 0015).
12. **Architecture drift is real:** `LOOP_LOG.md` records 7 mutually importing feature pairs. Enforce import direction in lint from day one. Playwright: 2 workers max against one dev server.

## Not checked

Test files were not read or run; most modules were judged from imports, headers and ADRs, not line by line. `mobile/` was ignored. Upstream licenses (AI Elements, shadcn, Aceternity, the tutorial) were not verified online.
