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
{"id":"fal/muse-image-2","kind":"image","available":false}
{"model":"fal/flux-schnell","usd":0.006,"seconds":4}
```

`available` is `false` while the server has no [key](keys-and-limits.md#keys-for-ai-providers) for
that provider.

## These cost money

| Call | Does |
|---|---|
| `POST /generate` with the same body as `estimate` | Makes it. Answers with an asset to wait for, as after an upload |
| `POST /generate/:assetId/vary` | Makes another from one you made. With another first picture, send `aspect` again, or that picture sets the shape |
| `POST /generate/:assetId/retry` | Tries a failed one again |
| `POST /generate/:assetId/transcript` | Writes down the speech. `{"language":"en"}` is optional with a key. A transcript that is there already is not paid for again, unless you send `"again":true` |

Send the first three with an [`Idempotency-Key`](limits-and-errors.md#send-again-safely), so that a
request sent twice is paid for once.

Without a key for speech, the server writes down English for free, unless `LOCAL_SPEECH` is off. Send
`{"language":"en"}` for it. English voices are free too, unless `LOCAL_VOICES` is off: the model
is `server-voice/phonon`. Send `params.language` with a voice: without it, the language is a guess
from common words. Everything else is refused without a key, and nothing is charged:

```
{"error":{"code":"no_key","message":"Add a key for fal in Settings to use this model."}} 422
```

## Keeping characters and places the same

Send pictures with a role, and use their names in the prompt:

```json
{
  "kind": "video",
  "prompt": "Mira opens the door of the bakery and sighs.",
  "references": [
    { "assetId": "ast_1", "role": "character", "name": "Mira" },
    { "assetId": "ast_2", "role": "place", "name": "the bakery" },
    { "assetId": "ast_3", "role": "firstFrame" }
  ],
  "params": { "soundAssetId": "ast_4" }
}
```

| Role | Does |
|---|---|
| `character`, `place` | Keeps it the same |
| `style` | Follows its look only |
| `base` | Pictures only: the picture to change |
| `firstFrame`, `lastFrame` | Videos only: where it starts and ends |

`references.roles` in the list of models says how many pictures a model keeps to. `soundAssetId` is a voice
you made here, for models with `ownSound`. Without `durationMs`, the clip is as long as the voice.
Models marked `old` were replaced. They still work.

We have not run these calls for real yet.

## Real people

Before anything is made, a small model reads the words, and the names of the files it starts from, usually for less than a cent. A request to show a real
person, or to speak as one, is refused with `real_person`: describe an invented person instead. You may
speak about people, as in news and history, and show or play someone who died more than a hundred years
ago. The check needs a key for Anthropic, OpenAI, or Google
Gemini, on the server or your own. Without one, nothing is made. A model decides, so it can be wrong.

Your server keeps a record of each request, also after you delete the media: the time, the words, the
model, the voice, the provider's number for the request, and a fingerprint (SHA-256) of the files it
started from and of the new file. Only the owner of the server can read it. It goes when your account is
deleted.

## Voices

`voice` takes an id from the list of models. With your own ElevenLabs key it also takes the id of a
professional clone of your own voice, once ElevenLabs has verified it. Any other voice is refused with
`voice_not_verified`, also a quick clone and a voice that somebody shares.

Say in the words how they are spoken: `[sad, slow, pause 0.5] He never came back. [happy] Until today.`

- A feeling: calm, warm, happy, excited, laughing, curious, surprised, sad, scared, angry, or whisper.
- A pace: slow or fast.
- `pause` with seconds, up to 3. Without a number it is half a second.

It holds until the next bracket. Captions and word times never have it. ElevenLabs acts on all feelings.
Sarvam gets a pace and how lively to speak, so it cannot whisper or laugh, and it says warm and curious as
usual. The free voices of the server keep only the pause. What a service cannot do is left out, and is never read aloud. Pauses are the same with every
service. ElevenLabs also reads brackets with other words, such as `[strong French accent]`.

`before` and `after` in `params` are the words around these ones. They are not spoken. ElevenLabs uses
them to keep a voice even from one file to the next.

We ran only the free calls and this refusal. `/docs/api` on your server lists every field.
