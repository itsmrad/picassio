# Making media with AI

Your program can make pictures, video, voice, music, and sound effects, and write down speech. In the
app, use [Generate](first-video.md#3-make-a-picture-with-ai-you-can-skip-this). For a program, set `API` and a key with the `generate` scope as in
[your first API call](api.md).

## Free: see the models and ask the price

```sh
curl -s $API/generate/models -H "Authorization: Bearer $PICASSIO_KEY" \
  | jq -c '.[] | {id, kind, available}' | head -3
curl -s $API/generate/estimate -H "Authorization: Bearer $PICASSIO_KEY" \
  -H 'Content-Type: application/json' -d '{"kind":"image","prompt":"a red bicycle"}'
```

```
{"id":"fal/flux-schnell","kind":"image","available":false}
{"id":"fal/flux-2-pro","kind":"image","available":false}
{"id":"fal/nano-banana-2","kind":"image","available":false}
{"model":"fal/flux-schnell","usd":0.006,"seconds":4}
```

`available` is `false` while the server has no [key](keys-and-limits.md#keys-for-ai-providers) for
that provider.

## These cost money

| Call | Does |
|---|---|
| `POST /generate` with the same body as `estimate` | Makes it. Answers with an asset to wait for, as after an upload |
| `POST /generate/:assetId/vary` | Makes another from one you made |
| `POST /generate/:assetId/retry` | Tries a failed one again |
| `POST /generate/:assetId/transcript` | Writes down the speech. `{"language":"en"}` is optional |

Send `POST /generate` with an [`Idempotency-Key`](limits-and-errors.md#send-again-safely), so that a
request sent twice is paid for once.

Without a key for the provider they are refused, and nothing is charged:

```
{"error":{"code":"no_key","message":"Add a key for fal in Settings to use this model."}} 422
```

## Voices

`voice` takes an id from the list of models. With your own ElevenLabs key it also takes the id of a
professional clone of your own voice, once ElevenLabs has verified it. Any other voice is refused with
`voice_not_verified`, also a quick clone and a voice that somebody shares.

We ran only the free calls and this refusal. `/docs/api` on your server lists every field.
