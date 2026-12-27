# Picassio: credentials to provision

Checked 27 Dec 2026. Prices in USD, before tax. Env var names are proposed (the repo has no code yet).

## Start here

**Minimal set: Neon, one LLM key (Anthropic), fal.ai, ElevenLabs, plus one self-generated auth secret.** R2 is next, once renders must survive a restart or be shared.

**Testing budget: cap at $100 for the first month.** This is an estimate: Anthropic $25, fal $50, ElevenLabs $6 (Starter), $19 buffer. Neon, R2, Infisical, Sentry and Resend fit free tiers. Use prepaid credit with auto-recharge **off** where offered, and set budget alerts.

**No Redis:** the job queue runs on Postgres (`SELECT … FOR UPDATE SKIP LOCKED`), so there is no queue service or credential.

## 1. Required immediately (all mandatory except where noted)

| Service / purpose | Setup URL | Env vars | Permissions, recommended config | Cost | Free/local alternative | Blocked without it |
|---|---|---|---|---|---|---|
| **Neon Postgres**: app data and job queue | [console.neon.tech](https://console.neon.tech) | `DATABASE_URL` (pooled, host has `-pooler`), `DATABASE_URL_UNPOOLED` (direct) | One project, a branch each for dev and staging. Use direct for migrations and `LISTEN/NOTIFY`. Worker polling keeps compute awake | Free: 100 CU-h and 1 GB per project. Launch $0.106/CU-h, $0.35/GB-mo ([pricing](https://neon.com/pricing)) | Local Postgres | Everything |
| **Auth secret**: signs sessions | none; `openssl rand -base64 32` | `AUTH_SECRET` | Different per env. Also a separate `ENCRYPTION_KEY` to encrypt users' own (BYOK) keys at rest; losing it loses those keys | $0 | n/a | Login, BYOK storage |
| **Anthropic**: chat agent | [API keys](https://platform.claude.com/settings/keys) | `ANTHROPIC_API_KEY` | Separate "picassio-dev" workspace with a spend limit | Sonnet 5.6 $2 in / $10 out per MTok ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)) | Local model via Ollama (weaker) | Chat agent |
| **fal.ai**: image and video generation | [keys](https://fal.ai/dashboard/keys) | `FAL_KEY` | "API" scope, not "Admin". Prepay $20–50 | Per output; video about $0.04–0.17/s ([pricing](https://fal.ai/pricing)) | Mock provider; ComfyUI needs a GPU | AI image and video generation |
| **ElevenLabs**: voice, SFX, music | [API keys](https://elevenlabs.io/app/settings/api-keys) | `ELEVENLABS_API_KEY` | Restrict to TTS, sound effects, music, STT, voices read; set a key credit limit | Starter $6/mo (needed for commercial music); SFX $0.12/min, music $0.15/min ([pricing](https://elevenlabs.io/pricing/api)) | Piper or Kokoro for TTS | Voiceover, SFX, music |

## 2. Required for live integration testing

| Service / purpose | Setup URL | Env vars | Permissions, recommended config | Cost | Free/local alternative | Blocked without it | Need |
|---|---|---|---|---|---|---|---|
| **Cloudflare R2**: media and exports | [dashboard](https://dash.cloudflare.com/) → R2 | `S3_ENDPOINT`, `S3_REGION=auto`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Token: Object Read & Write, that bucket only. Private bucket, presigned URLs, CORS for app origin, one bucket per env | 10 GB free, then $0.015/GB-mo; egress free ([pricing](https://developers.cloudflare.com/r2/pricing/)) | MinIO-compatible server or local disk | Persistent uploads, shared exports | Mandatory (cloud) |
| **Google OAuth**: sign-in | [OAuth clients](https://console.cloud.google.com/auth/clients) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Scopes `openid email profile` only. Redirect URI must match the auth library. Keep in Testing with test users | $0 | Email magic link or dev login | Google sign-in | Optional if email login |
| **OpenAI**: provider test | [API keys](https://platform.openai.com/api-keys) | `OPENAI_API_KEY` | Restricted project key, project budget | gpt-6.2-sol $2 in / $10 out per MTok ([pricing](https://developers.openai.com/api/docs/pricing)) | OpenRouter | OpenAI path untested | Optional |
| **Google Gemini**: provider test | [AI Studio](https://aistudio.google.com/apikey) | `GEMINI_API_KEY` | Paid tier for user data: free-tier content is used to improve Google products | Free tier; 3.8 Flash $0.75/$3.75, **doubles 1 Jan 2027** ([pricing](https://ai.google.dev/gemini-api/docs/pricing)) | Free tier for synthetic data | Gemini path untested | Optional |
| **OpenRouter**: one key, many models | [keys](https://openrouter.ai/settings/keys) | `OPENROUTER_API_KEY` | Set a key credit limit | Model price plus 5.5% platform fee ([pricing](https://openrouter.ai/pricing)) | 25+ free models, 50 req/day | OpenRouter path untested | Optional |
| **Claude Code access** | [setup](https://code.claude.com/docs/en/setup) | none | User runs `claude` and logs in on **their own machine**. Never copy or upload its auth files | User's own plan | Anthropic API key | Claude Code bridge | Optional |
| **Codex access** | [auth](https://learn.chatgpt.com/docs/auth) | none | User runs `codex login` on their own machine; same rule | User's own plan | OpenAI API key | Codex bridge | Optional |

## 3. Required before production deployment

| Service / purpose | Setup URL | Env vars | Permissions, recommended config | Cost | Free/local alternative | Blocked without it | Need |
|---|---|---|---|---|---|---|---|
| **Infisical**: secrets | [app.infisical.com](https://app.infisical.com) | `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET`, `INFISICAL_PROJECT_ID` (deploy only) | Project `picassio`, envs `dev`/`staging`/`prod`. Read-only machine identity per env | Free: 5 identities, 3 environments ([pricing](https://infisical.com/pricing)) | Uncommitted `.env` | Managed secrets | Mandatory (our choice); set up early |
| **Hosting**: web and render worker | [Hetzner](https://www.hetzner.com/cloud), [Railway](https://railway.com) | `APP_URL` | One VPS running web + FFmpeg worker in Docker; renders are long and CPU-heavy, so avoid serverless-only | Hetzner from about €6/mo; shared plans may be out of stock ([pricing](https://www.hetzner.com/cloud)). Railway Hobby $5 minimum + usage ([pricing](https://railway.com/pricing)) | Your own server | Public app | Mandatory |
| **Domain + HTTPS** | any registrar | `APP_URL` | Needed for OAuth verification, email, privacy policy and terms pages | About $10–20/yr (estimate) | Host subdomain (testing only) | App reviews, email | Mandatory |
| **Resend**: verification and reset email | [API keys](https://resend.com/api-keys) | `RESEND_API_KEY`, `EMAIL_FROM` | "Sending access" only, one domain; add SPF/DKIM | Free 3,000/mo, 100/day ([pricing](https://resend.com/pricing)) | Console log or Mailpit in dev | Email login and reset | Mandatory if email auth |
| **Sentry**: errors | [signup](https://sentry.io/signup/) | `SENTRY_DSN`, `SENTRY_AUTH_TOKEN` (source maps) | Scrub API keys and prompts | Developer free, 1 user ([pricing](https://sentry.io/pricing/)) | Logs | Error alerts | Recommended |

## 4. Optional

| Service / purpose | Setup URL | Env vars | Permissions, recommended config | Cost | Free/local alternative | Blocked without it |
|---|---|---|---|---|---|---|
| **Replicate**: second aggregator | [tokens](https://replicate.com/account/api-tokens) | `REPLICATE_API_TOKEN` | Set a spend limit | Per model, e.g. FLUX dev $0.025/image ([pricing](https://replicate.com/pricing)) | fal.ai | Replicate-only models |
| **Transcription**: captions | [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | `TRANSCRIPTION_PROVIDER=local` | Default, no key | $0 (our CPU) | it is the default | Nothing |
| OpenAI / [Deepgram](https://deepgram.com/pricing) / ElevenLabs Scribe transcription | as above; Deepgram console | `OPENAI_API_KEY`, `DEEPGRAM_API_KEY`, `ELEVENLABS_API_KEY` | Speech-to-text access only | Deepgram $200 free credit; Scribe about $0.20/h ([pricing](https://elevenlabs.io/pricing/api)) | local Whisper | Faster transcription |
| **Pexels**: stock photo/video | [API](https://www.pexels.com/api/) | `PEXELS_API_KEY` | Show attribution | Free | Openverse | Pexels search |
| **Pixabay**: stock media | [API docs](https://pixabay.com/api/docs/) | `PIXABAY_API_KEY` | Cache results 24 h; no hotlinking | Free | Openverse | Pixabay search |
| **Openverse**: CC media | [API](https://api.openverse.org/v1/) | none | No key; anonymous rate limits, show licence | Free | n/a | n/a |
| **E2B**: sandbox for agent code | [dashboard](https://e2b.dev/dashboard) | `E2B_API_KEY` | Only if the agent runs code | Hobby free with $100 credit, then usage ([pricing](https://e2b.dev/pricing)) | Local Docker | Sandboxed code tools |
| **YouTube publishing** (**app review**) | [enable API](https://console.cloud.google.com/apis/library/youtube.googleapis.com) | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | Scope `youtube.upload` (add `youtube.readonly` only if needed) | Free; 100 uploads/day ([quota](https://developers.google.com/youtube/v3/determine_quota_cost)) | Download and upload by hand | Direct YouTube publish |
| **Instagram publishing** (**app review**) | [Meta apps](https://developers.facebook.com/apps) | `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` | `instagram_business_basic`, `instagram_business_content_publish`; professional accounts only; media at a public/presigned URL | Free ([guide](https://developers.facebook.com/docs/instagram-platform/content-publishing/)) | Download and post by hand | Direct Instagram publish |

## App-review lead times (start early if publishing matters)

| App | Testing without review | For public users | Plan for (estimate, not an official SLA) |
|---|---|---|---|
| Google sign-in | Yes | Basic scopes: brand verification only | Days |
| YouTube | Yes, listed test users; refresh tokens expire after 7 days in Testing | Sensitive-scope OAuth verification; audit for more quota | 2–6 weeks |
| Instagram | Yes, your own/tester accounts | Business Verification **then** App Review for Advanced Access | 2–8 weeks |

YouTube changed on [2 Nov 2026](https://developers.google.com/youtube/v3/revision_history): uploads from unverified API projects are no longer forced private. OAuth verification still applies.

## Loading values into Infisical without pasting them in chat

Run these yourself in your own terminal. Never paste a value into chat or type it as a command argument.

```sh
infisical login
cd ~/code/picassio && infisical init          # pick project "picassio"
umask 077; f=$(mktemp)                        # outside the repo
"${EDITOR:-nano}" "$f"                        # lines of NAME=value
infisical secrets set --file="$f" --env=dev   # repeat per env with that env's values
rm -f "$f"
infisical run --env=dev -- npm run dev        # inject at runtime
```

- `secrets set` prints a table with values masked; do not add `--show-values`.
- EU account: add `--domain https://eu.infisical.com`.
- Agents only need to know variable names. Verify with the app's health check, not by printing secrets.
