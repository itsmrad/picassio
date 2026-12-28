# Limits and errors

## Errors

Every error has the same shape. Use `code` in programs; `message` is for people and may change.

```json
{"error":{"code":"not_found","message":"Project was not found."}}
```

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid` | The request is wrong. The message says which field |
| 401 | `invalid_key`, `expired_key`, `signed_out` | Make a new key, or sign in |
| 402 | `key_limit`, `run_limit`, `platform_limit` | A [spending limit](keys-and-limits.md) was reached |
| 403 | `missing_scope`, `one_project`, `not_for_keys` | This key may not do that |
| 404 | `not_found` | No such thing, or it is not yours |
| 409 | `changed_meanwhile`, `undo_blocked` | Read again, then decide |
| 422 | `no_key` | Neither you nor the server has a [key](keys-and-limits.md#keys-for-ai-providers) for that provider |
| 422 | `overlap`, `locked`, and others | The edit cannot be done |
| 429 | `too_many` | Slow down |
| 500 | `internal` | Our fault. Try again |

Real answers, with the status after each:

```
{"error":{"code":"invalid_key","message":"This API key is not valid. Create one in Settings."}} 401
{"error":{"code":"missing_scope","message":"This API key needs the \"generate\" scope."}} 403
{"error":{"code":"overlap","message":"Clips \"clip_1\" (0-5000 ms) and \"clip_3\" (0-1000 ms) would overlap on track \"Main\". Use a free time or another track."}} 422
```

## Do not overwrite a person's work

Send `baseRevision`, the revision you read. If someone has changed the same thing, or moved, added, or removed a clip since, you get:

```
{"error":{"code":"changed_meanwhile","message":"The user changed this in the meantime: clip:clip_2.text. Read the project again before editing it."}} 409
```

This protects edits made in the app and by other programs.

## Send again safely

If no answer comes, send the same request with the same `commitId` (any text up to 64 characters).
The edit is saved once, and both answers give the same revision.

`POST /generate`, its `/vary` and `/retry`, and `POST /runs` cost money. Send them with an
`Idempotency-Key` header: any text of 1 to 200 characters, a new one for each thing you want. All your
API keys share them. Sent again with the same key, a request answers with the asset or run that was
started first, and you pay once. This is so even when that one failed: to try again, use a new key.
`/retry` knows only the key of the last try. A key used before for another request, or for media you
removed since, gets `409` and `key_used`.

```sh
curl -s $API/generate -H "$AUTH" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: cover-for-monday' -d '{"kind":"image","prompt":"a red bicycle"}'
```

## Fields nobody knows

A field with a wrong name is refused with `400`, so a misspelled limit is never left out in silence.
JSON needs the header `Content-Type: application/json`.

## Request limits

| For | Requests a minute |
|---|---|
| One key | 600 |
| One person, all keys and the app | 3000 |
| One network address | 6000 |
| Requests that start generating | 60 |
| Requests that start exporting or sharing | 20 |

Over a limit you get `429` and a `retry-after` header with the seconds to wait:

```
HTTP/1.1 429 Too Many Requests
retry-after: 29
{"error":{"code":"too_many","message":"Too many requests. Try again in 29 seconds."}}
```

One person can have 100 [event streams](events.md) open at once. The next one gets `429` without
`retry-after`: close another one first.

## Sizes

- JSON body: 10 MB. Upload part: 16 MB (`partBytes`). File: 4 GB.
- One commit: 2000 operations.
- One project: 100 tracks, 5000 clips on a track, and 24 hours. An edit that goes past this is refused.
