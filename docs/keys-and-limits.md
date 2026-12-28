# Keys and spending limits

## Your API keys

An **API key** lets your own program work with your projects. It starts with `pcs_live_`.

There is no screen for keys yet. Make them with the API while signed in. First
[sign in from the command line](api.md#1-make-a-key), which saves `cookies.txt`.

### Make a key

```sh
curl -s -b cookies.txt $PICASSIO/api/api-keys \
  -H 'Origin: http://localhost:5173' -H 'Content-Type: application/json' \
  -d '{"name":"My script","scopes":["read","edit","export"],"monthlyLimitUsd":5}'
```

`Origin` must be your server's `APP_URL`. The answer holds the key **once**. Copy it now; it cannot
be shown again.

| Field | Meaning |
|---|---|
| `scopes` | `read` look, `edit` change projects and upload, `generate` may spend money, `export` export and share videos |
| `projectId` | Optional. The key works in this project only |
| `expiresAt` | Optional. Such as `2027-06-01T00:00:00Z` |
| `monthlyLimitUsd` | Optional. The most the key may spend in a calendar month (UTC) |

A key can never see or make keys, manage webhooks, or change your account.

### See and remove keys

```sh
curl -s -b cookies.txt $PICASSIO/api/api-keys | jq -c '.[] | {name, last4, scopes, monthlyLimitUsd, spentUsd}'
curl -s -b cookies.txt -X DELETE $PICASSIO/api/api-keys/KEY_ID -H 'Origin: http://localhost:5173'
```

```
{"name":"My script","last4":"3rxw","scopes":["read","edit","export"],"monthlyLimitUsd":5,"spentUsd":0}
{"ok":true}
```

A removed key stops working at once.

## Spending limits

Every paid AI call first sets money aside, and is refused if it could pass a limit:

- the key's `monthlyLimitUsd`,
- the budget of a run (a video made in steps),
- `PLATFORM_LIMIT_USD` (5 by default): the most the server's own provider key may ever spend.

If a call is cut off and nobody knows whether it was charged, Picassio counts it in full.

## Keys for AI providers

AI work, such as writing down speech, uses a provider's key and **costs money** at that provider. The
person who runs the server adds keys to `.env.local` (`npm run dev`) or `.env` (Docker Compose), then
restarts. [Which keys do what](../CREDENTIALS_REQUIRED.md).

A signed-in person can also save their own key, which is then used for them: send
`PUT /api/providers/anthropic/key` (or another provider's name) with `{"key":"..."}`. There is no screen
for this yet, although some error messages say "in Settings".

```
ELEVENLABS_API_KEY=
SARVAM_API_KEY=
FAL_KEY=
PLATFORM_LIMIT_USD=5
```

The keys in the file serve everyone who can sign in. To try the generate calls, see
[making media with AI](generate.md).
