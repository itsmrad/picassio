# Keys and spending limits

## Your API keys

An **API key** lets your own program work with your projects. It starts with `pcs_live_`.

Open **Settings**, then **API keys**, and choose **Create a key**. Give it a name, say what it may do,
and choose its projects and when it stops working. A key that may spend money starts with a limit of $10
a month. **Copy the key then**; you cannot see it again.

| What it may do | Meaning |
|---|---|
| **Read** | See projects and files |
| **Edit** | Change projects and add files |
| **Generate** | Make things with AI, which **costs money** |
| **Export** | Save and share finished videos |

The list shows when each key was last used and what it spent this month. **Revoke** stops a key at once.
A key can never see or make keys, manage webhooks, or change your account.

## Spending limits

Every paid AI call first sets money aside, and is refused if it could pass a limit:

- the monthly limit of an API key,
- the budget of a run (a video made in steps),
- what you set for one message and for one month under **Settings**, then **Usage limits**,
- `PLATFORM_LIMIT_USD` (5 by default): the most the server's own provider key may ever spend.

**Usage limits** are your own. Claude Code and Codex run on your plan, so they have no limit until you choose
one: Low, Normal, High, or your own numbers. They can also stop when a part of your plan is left. For paid
services, Normal is $1.50 for one message: a third of it for the answer, the rest for what is made. An
expensive film always shows its price first. When you agree to a price, that sum counts for the work instead of
the limit for one message, but never passes your limit for the month. The month counts what your own keys
cost. An API key can neither see nor change any of this, and keeps its own limit.

If a call is cut off and nobody knows whether it was charged, Picassio counts it in full.

## Keys for AI providers

AI work uses a provider's key and **costs money** at that provider. Open **Settings**, then **Your
keys**, choose **Add key**, paste it, and choose **Check and save**. You need only the keys for what you
want to make. A saved key is stored encrypted and never shown again. You pay the provider directly.

**Spending**, on the same settings pages, shows what was spent by company and by project.

No money for video? [Modal gives $30 a month for free](video-on-modal.md).

The person who runs the server can also share a key with everyone who can sign in: add it to
`.env.local` (`npm run dev`) or `.env` (Docker Compose), then restart.
[Which keys do what](../CREDENTIALS_REQUIRED.md).

```
ANTHROPIC_API_KEY=
ELEVENLABS_API_KEY=
SARVAM_API_KEY=
FAL_KEY=
MODAL_KEY=
PLATFORM_LIMIT_USD=5
```
