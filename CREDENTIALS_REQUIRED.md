# Keys and accounts

Nothing here is needed to run Picassio on your own computer. Each row adds something. Put values in
`.env.local` (see `.env.example`), never in chat or in Git. Prices are in US dollars, checked on
27 December 2026; look at the provider's page before you buy.

On `main` today only the Anthropic key is read. fal, ElevenLabs, Sarvam, and adding keys in the app
come with the next merges: [ROADMAP.md](ROADMAP.md) says what works.

## AI

People will also be able to add their own keys in the app. Keys here pay for everyone else, up to `PLATFORM_LIMIT_USD`.

| Service | Adds | Setting | Access to give | Cost | State |
|---|---|---|---|---|---|
| [Anthropic](https://platform.claude.com/settings/keys) | Editing agent, whole videos | `ANTHROPIC_API_KEY` | A key in its own workspace with a spending limit | By use; small model calls cost less than a cent | Checked live |
| [fal](https://fal.ai/dashboard/keys) | Pictures, video, music | `FAL_KEY` | The "API" preset, not "FULL" | Prepaid, by use | **Account has no credit**, so not checked live |
| [ElevenLabs](https://elevenlabs.io/app/settings/api-keys) | Voices, sound effects, transcripts, music | `ELEVENLABS_API_KEY` | Speech, sound effects, transcripts, music | Free tier; **music needs a paid plan** | Checked live, except music |
| [Sarvam](https://dashboard.sarvam.ai) | Indian-language voices and transcripts | `SARVAM_API_KEY` | Default | By use | Hindi and English checked live |
| [OpenAI](https://platform.openai.com/api-keys) | Pictures without fal, and an editing agent | `OPENAI_API_KEY` | Images, responses, and the list of models | By use; about $0.01 a picture | Not checked live |
| [Google Gemini](https://aistudio.google.com/apikey) | Pictures without fal, and an editing agent | `GEMINI_API_KEY` | Default, with billing on: the picture model has no free tier | By use; about $0.04 a picture | Not checked live |

## Hosting

| Service | Adds | Setting | Access to give | Cost | State |
|---|---|---|---|---|---|
| [Neon](https://console.neon.tech) | Database, private files, live updates, share pages | `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `AWS_*`, `S3_BUCKET`, `NEON_REALTIME_*`, `SHARE_URL`; `neon deploy` fills most in | One project | Free tier, then by use | Checked live |
| None, make your own: `openssl rand -base64 32` | Sign-in and stored keys in production | `AUTH_SECRET`, `ENCRYPTION_KEY` (two different values) | | Free | Required in production. Losing `ENCRYPTION_KEY` loses the saved provider keys |
| [Google sign-in](https://console.cloud.google.com/auth/clients) | "Continue with Google" | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `openid email profile` | Free | Not set up; email sign-in works |
| Any mail server | Confirming email addresses, resetting passwords | `SMTP_URL`, `MAIL_FROM` | Sending only | By provider | Not set up; tested with a local one |

Any Postgres and any storage that speaks the S3 protocol work in place of Neon.
