# Picassio: AI media providers (researched 2026-12-27)

USD, list prices. Prices and model IDs move weekly: keep them in data, not code.
**Unverified** = not confirmed on an official page. **Judgment** = my opinion, not a benchmark.
No paid calls were made. Error shapes marked *(probed)* come from calls with a deliberately invalid key.

## 0. Read first (traps)

| Trap | Detail |
|---|---|
| OpenAI video is gone | Sora 2 and the Videos API shut down 2026-09-24 ([deprecations](https://developers.openai.com/api/docs/deprecations.md)) |
| OpenAI TTS dies in 10 days | `tts-1`, `tts-1-hd`, `gpt-4o-mini-tts` shut down **2027-01-06**; replacement is Realtime `gpt-realtime-2.1-mini`. Do not build `/v1/audio/speech` |
| OpenAI `whisper-1` | Shuts down 2027-02-26. It is OpenAI's route to word timestamps ([STT guide](https://developers.openai.com/api/docs/guides/speech-to-text.md)) |
| Google Veo is gone | All Veo 3.1 Gemini API models shut down 2026-10-22; use `gemini-omni-1.2-flash` ([veo](https://aistudio.google.com/docs/veo.md)) |
| ElevenLabs defaults are deprecated | Music defaults to `music_v1` (removed 2027-01-31), SFX to `eleven_text_to_sound_v2` (removed 2027-03-01). **Always send `model_id`** ([models](https://elevenlabs.io/docs/overview/models.md)) |
| Replicate deletes outputs after 1 hour | Copy immediately ([retention](https://replicate.com/docs/topics/predictions/data-retention)) |
| Openverse anonymous search is 10/day | Header `x-ratelimit-limit-anon_search: 10/day` *(probed)*. Register for a token |
| Price cliffs on 2027-01-01 | Gemini 3.8 Flash and 3.8 TTS prices double ([pricing](https://ai.google.dev/gemini-api/docs/pricing)) |
| ElevenLabs free tier | Non-commercial only ([terms](https://elevenlabs.io/terms-of-use)) |
| fal `COMPLETED` is not success | A failed request also ends `COMPLETED`, with `error` / `error_type` set |
| Gemini key errors | Invalid key is HTTP **400** `API_KEY_INVALID`, not 401 *(probed)* |

## 1. Access class

| Class | Services |
|---|---|
| Public first-party API | fal, OpenAI, Gemini API, ElevenLabs, Replicate, Anthropic, Openverse, Pexels, Pixabay, Higgsfield ([docs](https://docs.higgsfield.ai/docs)) |
| Via aggregator (fal/Replicate) | Kling, Seedance, MiniMax H3, Wan, FLUX, Topaz, SeedVR, sync-3, VEED lip sync |
| Consumer app only / closed | **Suno**: partner-only developer beta, no self-serve keys ([third-party report](https://treblo.com/developers/guides/suno-api), unverified on suno.com). **Midjourney**: no public API, automation banned ([guidelines](https://docs.midjourney.com/hc/en-us/articles/32013696484109-Community-Guidelines)) |

- Do **not** integrate "Suno API" or "Midjourney API" resellers: they automate consumer accounts and put the user's account at risk.
- **Higgsfield is not app-only**: it has a separate API with its own dollar balance (app subscription does not pay for it), base `https://api.higgsfield.ai`, `Authorization: Key <id>:<secret>` ([docs](https://docs.higgsfield.ai/docs/api-reference/overview); read via search summary, shapes and prices unverified). Not in the first set.

## 2. Recommended defaults

"Best" is judgment. No provider publishes comparable latency; measure it (fal returns `metrics.inference_time`; its [analytics API](https://fal.ai/docs/platform-apis/v1/models/analytics.md) gives percentiles).

| Capability | Default | Price | Premium |
|---|---|---|---|
| Text-to-video | fal `minimax/h3-max/text-to-video` | $0.05/s 480p, $0.08 768p, $0.16 1080p | `bytedance/seedance-2.5/us/text-to-video` ~$0.47/s 720p |
| Image-to-video | fal `minimax/h3-max/image-to-video` | same | `fal-ai/kling-video/v3/pro/image-to-video` $0.112/s silent, $0.168 audio |
| Video-to-video | fal `fal-ai/wan/v2.7/edit-video` | $0.10/s 720p, $0.15 1080p | `fal-ai/kling-video/o3/pro/video-to-video/edit` $0.168/s |
| Text-to-image | fal `fal-ai/flux/schnell` | $0.003/MP | `fal-ai/flux-2-pro` $0.03 first MP + $0.015/extra |
| Image edit | fal `fal-ai/flux-2-pro/edit` | $0.03 + $0.015 per extra in/out MP | `fal-ai/nano-banana-2/edit` $0.08 (1K) |
| TTS | ElevenLabs `eleven_v4_turbo` | $0.04/1k chars | `eleven_v4` $0.08 |
| STT (word times) | ElevenLabs `scribe_v2` | $0.20/hour | `scribe_v3` $0.20/hour |
| Music | ElevenLabs `music_v2_5` | $0.15/min | Gemini `lyria-4` $0.10/song |
| SFX | ElevenLabs `eleven_text_to_sound_v3` | $0.12/min | fal `cassetteai/sound-effects-generator` $0.01/gen (cheap) |
| Lip sync | fal `veed/lipsync` | $0.40/min | `fal-ai/sync-lipsync/v3` $8/min |
| Upscale image | fal `fal-ai/seedvr/upscale/image` | $0.001/MP | `fal-ai/topaz/upscale/image` $0.08 ≤24MP |
| Upscale video | fal `fal-ai/seedvr/upscale/video` | $0.001/MP of w×h×frames | `fal-ai/topaz/upscale/video` $0.01-0.08/s |
| Video understanding | Gemini `gemini-3.8-flash` | $0.75/$3.75 per MTok (2x from 2027-01-01) | `gemini-helium` $1.50/$7.50 |
| Orchestration LLM | Anthropic `claude-sonnet-5-6` | $2/$10 per MTok | `claude-opus-5-6` $4/$20 |

## 3. fal.ai

Sources: [queue](https://fal.ai/docs/documentation/model-apis/inference/queue.md), [webhooks](https://fal.ai/docs/documentation/model-apis/inference/webhooks.md), [errors](https://fal.ai/docs/documentation/model-apis/errors.md), [CDN](https://fal.ai/docs/documentation/model-apis/fal-cdn.md), [expiration](https://fal.ai/docs/documentation/model-apis/media-expiration.md), [concurrency](https://fal.ai/docs/documentation/model-apis/concurrency-limits.md), [pricing](https://fal.ai/docs/documentation/model-apis/pricing.md). Per model: `https://fal.ai/models/<endpoint-id>/llms.txt` (schema + price; OpenAPI linked there).

- Base `https://queue.fal.run`; platform API `https://api.fal.ai/v1`
- Auth `Authorization: Key $FAL_KEY` (server only)

```
POST https://queue.fal.run/{endpoint_id}[?fal_webhook=<url>]      body = model input JSON
 -> {"request_id","response_url","status_url","cancel_url","queue_position"}
GET  {status_url}?logs=1
 -> {"status":"IN_QUEUE"|"IN_PROGRESS"|"COMPLETED","queue_position","logs":[],"metrics":{"inference_time"},"error"?,"error_type"?}
GET  {status_url}/stream      SSE of the same objects
GET  {response_url}           model output
PUT  {cancel_url}             202 {"status":"CANCELLATION_REQUESTED"} | 400 {"status":"ALREADY_COMPLETED"}
```

**Store the returned URLs.** For nested IDs they drop the sub-path (`fal-ai/flux/schnell` -> `.../fal-ai/flux/requests/{id}`). Cancel of an in-progress job is best effort.

**Webhook** body: `{"request_id","gateway_request_id","status":"OK"|"ERROR","payload":{...},"error"?,"payload_error"?}`. Verify ED25519 signature using headers `X-Fal-Webhook-{Request-Id,User-Id,Timestamp,Signature}` and fal's JWKS. Answer 2xx within 15s; up to 31 retries; no redirects; be idempotent. A desktop/local BYOK app should just poll.

**Files**: inputs are public URLs or (small) data URIs; upload with the official SDK (`@fal-ai/client`). Outputs are public CDN URLs. Retention is configurable and the default is not stated: **always download**. Set it per request: `X-Fal-Object-Lifecycle-Preference: {"expiration_duration_seconds":3600}`; `X-Fal-Store-IO: 0` disables payload storage.

**Key check (free)**: `GET https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai/flux/dev`; bad key -> 401 `{"error":{"type":"authorization_error","message":"..."}}` *(probed)*.

**Errors**: model validation `422 {"detail":[{"loc","msg","type","url","ctx"}]}` with header `X-Fal-Needs-Retry`; e.g. `type:"content_policy_violation"`. Request errors `{"detail":"...","error_type":"request_timeout"}` + `X-Fal-Error-Type` (503/504 for runner problems).

**Limits**: concurrency 2 for new accounts, up to 40 with purchases. Queue requests are never rejected for concurrency; direct `run` returns 429.

**Estimates**: `POST https://api.fal.ai/v1/models/pricing/estimate` `{"items":[{"endpoint_id","input":{...}}]}` -> `{"cost_subtotal","cost_discount","cost_total","pricing","items":[...]}` (strings). Use this instead of hard-coding. Not billed for server errors or queue time.

**Commercial terms**: check [ToS](https://fal.ai/legal/terms-of-service) and each model's licence; output rights vary by model (**not verified per model**).

### Models and inputs

`*` = required. Video output `{"video":{"url"}}`, image `{"images":[{"url"}]}`.

| Capability | Endpoint | Price | Inputs |
|---|---|---|---|
| T2I cheap | `fal-ai/flux/schnell` | $0.003/MP | `prompt*`, `image_size` (`square_hd`, `landscape_16_9`, `portrait_16_9`… or object), `num_images` 1-4, `num_inference_steps` 1-12, `seed`, `output_format` |
| T2I cheap | `fal-ai/z-image/turbo` | $0.005/MP | `prompt*`, `image_size`, `num_images`, `seed` |
| T2I best | `fal-ai/flux-2-pro` | $0.03+ | `prompt*`, `image_size` (≥256²), `seed`, `safety_tolerance` "1"-"5", `output_format` jpeg/png |
| T2I best | `fal-ai/nano-banana-2` | $0.06 0.5K, $0.08 1K, $0.12 2K, $0.16 4K | `prompt*` (3-50k), `aspect_ratio` (auto, 21:9…1:8), `num_images` 1-4, `output_format` |
| Edit | `fal-ai/flux-2-pro/edit` | see §2 | `prompt*`, `image_urls*`, `image_size` |
| Edit | `fal-ai/nano-banana-2/edit` | as T2I | `prompt*`, `image_urls` (≤14 refs), `aspect_ratio` |
| T2V cheap | `minimax/h3-max/text-to-video` | §2 | `prompt*`, `duration` 0.92-15 (5), `resolution` 480P/768P/1080P, `aspect_ratio` 21:9, 16:9, 4:3, 1:1, 3:4, 9:16, `generate_audio`, `seed`, `target_audio_url` |
| T2V best | `bytedance/seedance-2.5/us/text-to-video` | ~$0.22 480p, $0.47 720p, $1.16 1080p, $1.84 4K per s | `prompt*`, `duration` "auto"/"4"-"30", `resolution` 480p-4k, `aspect_ratio`, `generate_audio`, `draft` |
| I2V cheap | `minimax/h3-max/image-to-video` | §2 | as T2V + `image_url`, `end_image_url` (no aspect; follows image) |
| I2V best | `fal-ai/kling-video/v3/pro/image-to-video` | §2 | `start_image_url*` (≥300px, AR 0.4-2.5), `prompt` or `multi_prompt`, `duration` "3"-"15", `generate_audio`, `end_image_url`, `elements`, `negative_prompt` |
| I2V best | `bytedance/seedance-2.5/us/image-to-video` | as T2V | `image_url*`, `end_image_url`, as T2V |
| V2V cheap | `fal-ai/wan/v2.7/edit-video` | §2 | `prompt*`, `video_url*`, `reference_image_url`, `resolution`, `aspect_ratio`, `duration`, `audio_setting` |
| V2V best | `fal-ai/kling-video/o3/pro/video-to-video/edit` (`…/standard/…` $0.126/s) | $0.168/s | `prompt*`, `video_url*`, `image_urls`, `keep_audio`, `elements` |
| TTS cheap | `fal-ai/kokoro/american-english` | $0.02/1k | `prompt`, `voice`, `speed` |
| TTS best | `fal-ai/elevenlabs/tts/eleven-v3` | $0.10/1k | `text*`, `voice`, `timestamps`, `language_code`, `output_format` -> `{"audio","timestamps"}` |
| STT | `fal-ai/elevenlabs/speech-to-text/scribe-v2` | $0.008/min | `audio_url*`, `language_code`, `diarize`, `keyterms` -> `{"text","words":[...]}` |
| STT | `fal-ai/whisper` | GPU-time | `audio_url*`, `chunk_level`, `diarize` -> `{"text","chunks"}` |
| Music cheap | `fal-ai/minimax-music/v2.6` | $0.15/track | `prompt*`, `lyrics`, `is_instrumental` -> `{"audio"}` |
| Music best | `fal-ai/elevenlabs/music` | $0.60/min rounded up (4x direct) | `prompt` or `composition_plan`, `music_length_ms`, `force_instrumental` |
| SFX cheap | `cassetteai/sound-effects-generator` | $0.01 | `prompt*`, `duration*` -> `{"audio_file"}` |
| SFX best | `fal-ai/elevenlabs/sound-effects/v2` | $0.002/s | `text*`, `duration_seconds`, `loop`, `prompt_influence` |
| Lip sync | `veed/lipsync`; `fal-ai/sync-lipsync/v3`; `fal-ai/latentsync` ($0.20 ≤40s, then $0.005/s) | | `video_url*`, `audio_url*` |
| Upscale image | `fal-ai/seedvr/upscale/image`; `fal-ai/topaz/upscale/image` | §2 | `image_url*`, `upscale_factor` |
| Upscale video | `fal-ai/seedvr/upscale/video`; `fal-ai/topaz/upscale/video` | §2 (Topaz 60fps 2x) | `video_url*`, `upscale_factor`, `target_fps` (Topaz) |
| Video understanding | `fal-ai/video-understanding` | $0.01/5s | `video_url*`, `prompt*`, `detailed_analysis` -> `{"output"}` |

## 4. OpenAI

- Base `https://api.openai.com/v1`; auth `Authorization: Bearer $KEY`
- **Key check**: `GET /v1/models`. Bad key 401 `{"error":{"message","type":"invalid_request_error","param":null,"code":"invalid_api_key"}}` *(probed)*. A restricted key may lack scopes, so a valid key can still 401/403 on a specific endpoint.
- **Errors** ([codes](https://developers.openai.com/api/docs/guides/error-codes.md)): 429 covers rate limit and also `credit_balance_exhausted` / `*_spend_limit_exceeded`; do not retry billing codes. Honor `Retry-After`, `retry-after-ms`; `x-ratelimit-{limit,remaining,reset}-{requests,tokens}` ([limits](https://developers.openai.com/api/docs/guides/rate-limits.md), tiered per org).

**Images** ([guide](https://developers.openai.com/api/docs/guides/image-generation.md))
```
POST /v1/images/generations {"model":"gpt-image-2.6-flare","prompt","size":"1536x864","quality":"medium","output_format"}
POST /v1/images/edits        multipart: model, prompt, image[], mask?
 -> {"data":[{"b64_json"}],"usage":{...}}
```
IDs: `gpt-image-2.6-sunburst|flare`, `gpt-image-2.5-sunburst|flare`, `gpt-image-2` (gpt-image-1.x are shut down). Custom sizes: multiples of 16, edge ≤3840, ratio 1:3 to 3:1. Synchronous, base64, no URL to expire. Price per MTok: text in $5, image in $8, image out $30. Per image at the two sizes listed in the guide: `gpt-image-2.5` low $0.006, medium $0.013/$0.010, high $0.053/$0.041; `2.6` low $0.025/$0.020. `2.6` also has `complexity` low/medium/high (default high).

**Speech to text** `POST /v1/audio/transcriptions` multipart, ≤25 MB. `gpt-transcribe` $0.0045/min (recommended, no word times); `gpt-4o-transcribe-diarize` $0.006/min; word times: `model=whisper-1`, `response_format=verbose_json`, `timestamp_granularities[]=word` ($0.006/min, sunset above).

**TTS**: skip (see §0). **Video**: none.

**Video understanding**: Responses API video understanding tool, currently `gpt-6.3-astra` only, billed at model token rates ([guide](https://developers.openai.com/api/docs/guides/tools-video-understanding.md)).

## 5. Google Gemini API

- Base `https://generativelanguage.googleapis.com/v1beta`; auth `x-goog-api-key: $KEY` (avoid `?key=`, it lands in logs)
- Use the **Interactions API** (`generateContent` is legacy) ([llms.txt](https://ai.google.dev/gemini-api/docs/llms.txt))
- **Key check**: `GET /v1beta/models`; bad key 400 `{"error":{"code":400,"message","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}` *(probed)*. A free-tier key passes this but cannot run paid-only models.

```
POST /interactions {"model","input": "text" | [{"type":"text","text"},{"type":"image","data":b64,"mime_type"}],
                    "response_format":{...},"background":bool}
 -> {"id","status","steps":[{"type":"model_output","content":[{"type","data"|"uri","mime_type"}]}],"usage":{"total_output_tokens",...}}
GET /interactions/{id}      POST /interactions/{id}/cancel      DELETE /interactions/{id}
status: in_progress | completed | requires_action | incomplete | cancelled | failed
```
([reference](https://aistudio.google.com/api-reference/interactions-api.md), [background](https://aistudio.google.com/docs/background-execution.md), [webhooks](https://aistudio.google.com/docs/webhooks.md)). `background:true` needs stored interactions; it is documented for text models and agents, **unverified for media models**. SDK `output_image/audio/video` are convenience accessors: in raw REST read `steps[].content[]`.

| Capability | Model | Request | Price ([pricing](https://ai.google.dev/gemini-api/docs/pricing)) |
|---|---|---|---|
| Image gen/edit | `gemini-nano-banana-2.1` (also `gemini-nano-banana-3` up to 8K, `gemini-3-pro-image`) | `response_format:{"type":"image","aspect_ratio":"16:9","image_size":"2K"}`; edit = add image parts | $0.034 1K, $0.050 2K, $0.113 4K (banana-3: same, 8K $0.34) |
| Video T2V/I2V/V2V/extend | `gemini-omni-1.2-flash` ([omni](https://aistudio.google.com/docs/omni.md)) | `response_format:{"type":"video","aspect_ratio":"16:9"\|"9:16","resolution":"360p"\|"720p"\|"1080p","duration":"10s","delivery":"uri"}` | ~$0.023/s 360p, $0.07 720p, $0.10 1080p, $0.21 4K (upsampled) |
| TTS | `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts` | `response_format:{"type":"audio"}`, `generation_config:{"speech_config":[{"voice":"Kore"}]}` | $0.00225 / $0.0015 per 10s, 2x from 2027 |
| STT | `gemini-transcribe-1` ([docs](https://aistudio.google.com/docs/transcribe.md)) | word times via `timestamp_granularities:["word"]` inside `mode`; ≤8h (≤15 min with diarization) | ~$0.0032/min |
| Music | `lyria-4` (paid only), `lyria-3.5`, `lyria-3-clip-preview` ([docs](https://aistudio.google.com/docs/music-generation.md)) | `input` prompt; MP3/WAV; up to ~5 min | $0.10 / $0.08 per song |

- Omni: 3-15s (default 10); video extension 3-10s per turn, 30s total; up to 6 reference images.
- TTS unary returns base64 WAV 24 kHz mono 16-bit; streaming returns headerless PCM. No word timestamps documented.
- **Expiry**: Files API objects are deleted after 48h; 20 GB/project, 2 GB/file ([files](https://aistudio.google.com/docs/files.md)). With `delivery:"uri"`, poll `GET /v1beta/files/{id}` until `state=ACTIVE`, then download with the key.
- **Errors/limits**: `429 RESOURCE_EXHAUSTED`, `503 UNAVAILABLE`; back off. Limits are per project (RPM/TPM/RPD) plus a rolling 10-minute **spend** limit: Tier 1 $10, Tier 2-3 $200 ([limits](https://aistudio.google.com/docs/rate-limits.md)). A few premium videos can hit Tier 1.
- **Terms** ([terms](https://aistudio.google.com/docs/terms.md)): users 18+; apps offered in the EEA (and similar regions; read the clause) must use paid services; unpaid-tier data is used to improve Google products.

## 6. ElevenLabs

- Base `https://api.elevenlabs.io/v1`; auth `xi-api-key: $KEY`
- **Key check**: `GET /v1/user/subscription` -> `{"character_count","status","next_character_count_reset_unix",...}`. Keys can be scoped and IP-restricted ([auth](https://elevenlabs.io/docs/api-reference/authentication.md)), so this can fail for a key that works for generation: treat a permission error differently from invalid. Bad key: 401 `{"detail":{"type":"authentication_error","code":"unauthorized","status":"invalid_api_key","message","request_id"}}` *(probed on `/v1/user`)*.
- **Errors** ([errors](https://elevenlabs.io/docs/eleven-api/resources/errors.md)): `{"detail":{...}}`; 429 `rate_limit_error` (back off) or `concurrent_limit_exceeded` (wait for jobs). Concurrency by plan, e.g. Free: TTS 2, STT 8, music 0, SFX 4; Starter: 3, 12, 2, 4.
- All synchronous and return bytes or JSON: no job ID to poll or cancel, no expiring URL.

```
POST /text-to-speech/{voice_id}/with-timestamps?output_format=mp3_44100_128
  {"text","model_id":"eleven_v4_turbo","voice_settings":{"stability","similarity_boost","style","speed"}}
  -> {"audio_base64","alignment":{"characters":[],"character_start_times_seconds":[],"character_end_times_seconds":[]},"normalized_alignment":{...}}
GET  /voices
POST /music?output_format=auto
  {"prompt" | "composition_plan", "music_length_ms":3000-600000, "model_id":"music_v2_5", "force_instrumental"}  -> audio bytes
POST /sound-generation
  {"text","model_id":"eleven_text_to_sound_v3","duration_seconds":0.5-30,"loop","prompt_influence":0.3}  -> audio bytes
POST /speech-to-text   multipart: model_id=scribe_v2|scribe_v3, file | source_url, timestamps_granularity=word,
  diarize, num_speakers, keyterms, webhook
  -> {"language_code","text","words":[{"text","start","end","type","speaker_id"}]}
```
TTS timestamps are **per character**: build words by splitting on spaces. Field names per [the reference](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps.md). Whether v4 models support `with-timestamps` and `voice_settings` is **unverified**: check `GET /v1/models`. The models page calls `scribe_v2` "succeeded by `scribe_v3`".

**Price** ([API pricing](https://elevenlabs.io/pricing/api)): TTS v4/v3/multilingual v2 $0.08/1k chars; v4 turbo, v3 conversational, flash $0.04; Scribe $0.20/h; music $0.15/min; SFX $0.12/min; lip sync (`eleven_lipsync_v1`) $3.30/min.
**Music rights** ([music terms](https://elevenlabs.io/music-terms)): vary by plan; non-Enterprise excludes film, TV, radio and studio games; streaming distribution needs Creator or higher; Starter/Creator/Pro are individual-only; no resale or music libraries. Show this to users.

## 7. Replicate

- Base `https://api.replicate.com/v1`; auth `Authorization: Bearer $TOKEN` ([HTTP reference](https://replicate.com/docs/reference/http))
- **Key check**: `GET /v1/account`; bad token 401 `{"title":"Unauthenticated","detail","status":401}` *(probed)*.

```
POST /predictions {"version":"owner/name" | "owner/name:versionid","input":{},"webhook","webhook_events_filter":["start","output","logs","completed"]}
  headers: Prefer: wait[=1..60], Cancel-After: 10m
  (or POST /models/{owner}/{name}/predictions {"input":{}})
GET  /predictions/{id}
POST /predictions/{id}/cancel
 -> {"id","model","version","input","output","error","logs","status","metrics":{"predict_time"},"urls":{"get","cancel","web","stream"?},"data_removed"}
status: starting | processing | succeeded | failed | canceled
POST /files (inputs; inputs ≤256 kB may be data URLs)      GET /models/{owner}/{name}  (input schema)
```
Webhooks: headers `webhook-id`, `webhook-timestamp`, `webhook-signature` (HMAC, secret from `GET /v1/webhooks/default/secret`) ([verify](https://replicate.com/docs/topics/webhooks/verify-webhook)).
**Limits** ([limits](https://replicate.com/docs/topics/predictions/rate-limits)): 600 creates/min, 3000/min other; 429 `{"detail":"Request was throttled. Your rate limit resets in ~30s."}`; credit without a payment method: 6/min.
**Expiry**: inputs, outputs, files and logs removed after 1h.
**Price**: per model, on the model page; some bill per second of compute, so estimates are weak. No pricing API found. Commercial use of output is granted by Replicate to the extent it has rights ([terms](https://replicate.com/terms)); the model licence still applies.
**Verified examples** (`https://replicate.com/<model>/llms.txt` for schema): `black-forest-labs/flux-schnell` (~$3/1000 images; `prompt*`, `aspect_ratio`, `num_outputs`, `seed`), `black-forest-labs/flux-2-pro` (`prompt*`, `input_images` ≤8, `aspect_ratio`, `resolution`; price per input/output MP, **exact total unverified**). Use Replicate as the fallback/long-tail provider, not a default.

## 8. Stock media

| | Openverse | Pexels | Pixabay |
|---|---|---|---|
| Base | `https://api.openverse.org/v1` | `https://api.pexels.com/v1` (videos: `/videos/search` under `https://api.pexels.com`) | `https://pixabay.com/api/` (videos `/api/videos/`) |
| Auth | none; optional Bearer via `/auth_tokens/register/` + `/token/` | `Authorization: <key>` (no Bearer) | `?key=<key>` |
| Search | `GET /images/?q=`, `GET /audio/?q=` | `GET /search?query=&per_page=≤80` | `GET /api/?key=&q=` |
| Response | `{"result_count","page_count","results":[{"url","thumbnail","license","creator","attribution"}]}` | `{"photos":[{"src":{...},"photographer","url"}],"next_page"}` | `{"total","totalHits","hits":[{...,"user","pageURL"}]}` |
| Limit | anon 100/min, 1000/day, **10 searches/day** *(probed)*; check `/rate_limit/` | 200/h, 20 000/month | 100/60s, 429; cache 24h |
| Terms | CC licences per item: show attribution, filter `license_type=commercial` | Credit Pexels and photographer | No mass download; download rather than hotlink (hotlink wording **unverified**) |
| Key check | n/a | a 1-result search | a 1-result search |

Sources: [Openverse schema](https://api.openverse.org/v1/schema/), [Pexels docs](https://www.pexels.com/api/documentation/), [Pixabay docs](https://pixabay.com/api/docs/). Pexels/Pixabay response fields and video paths are **unverified** (docs read only via search summaries). Pexels quota headers are absent on 429s. No file-URL expiry documented: download what the project uses.

## 9. Orchestration LLMs

Per MTok.

| Model ID | Context / max out | Input | Cache read | Output |
|---|---|---|---|---|
| `claude-opus-5-6` | 1M / 128K | $4 | $0.20 | $20 |
| `claude-sonnet-5-6` | 1M / 128K | $2 | $0.10 | $10 |
| `claude-haiku-5-5` (≤100K prompt) | 1M / 128K | $0.10 | $0.01 | $0.50 |
| `claude-fable-5-2` | 1M / 128K | $8 | $0.20 | $40 |
| `gpt-6.3-astra` | 1.05M / 128K | $8 | $0.40 | $40 |
| `gpt-6.2-sol` | 1.05M / 128K | $2 | $0.10 | $10 |
| `gpt-6.1-terra` | 1.05M / 128K | $1 | $0.05 | $5 |
| `gpt-6-luna` | 1.05M / 128K | $0.10 | $0.01 | $0.50 |
| `gemini-4-carbon` | 1M / 64K | $4 | $0.20 | $20 |
| `gemini-4-neon` | 1M / 64K | $3 | $0.15 | $15 |
| `gemini-helium` | 1M / 64K | $1.50 | $0.075 | $7.50 |
| `gemini-4-hydrogen` | 1M / 64K | $1.50 | $0.075 | $7.50 |
| `gemini-3.8-flash` | 1M / 64K | $0.75 (then $1.50) | $0.075 (then $0.15) | $3.75 (then $7.50) |

- **Anthropic** ([pricing](https://platform.claude.com/docs/en/about-claude/pricing.md), `claude-api` skill): `x-api-key`, `anthropic-version`; key check `GET https://api.anthropic.com/v1/models`. Cache writes 1.25x input (5 min), 2x (1h). Haiku over 100K: $0.50/$0.05/$2.50. [Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs.md): `output_config.format` (`json_schema`) or tool `strict:true`. On 5.6 models forced `tool_choice` (`any`/`tool`) returns 400, thinking cannot be disabled, effort defaults to `medium`, and `stop_reason` can be `refusal` or `schema_enforcement_failed`. Append history; do not edit it.
- **OpenAI** ([pricing](https://developers.openai.com/api/docs/pricing.md), [models](https://developers.openai.com/api/docs/models.md)): Responses API; JSON Schema structured outputs, `strict`, `additionalProperties:false`. Cache writes cost 1.25x (30 min). Above 272K input the whole request costs 2x input, 1.5x output. `gpt-6.2-sol` rejects reasoning effort `none`.
- **Google** ([models](https://aistudio.google.com/docs/models.md), [structured output](https://aistudio.google.com/docs/structured-output.md)): all support structured outputs. Carbon and Neon have no free tier; implicit caching only on Gemini 4. Temperature/top_p are silently ignored on 3.5+ and 4. `gemini-4-argon` is deprecated.

## 10. Adapter contract

```ts
interface Adapter {
  validateKey(key): Promise<'ok' | 'invalid' | 'no_permission' | 'unknown'>
  estimate(req): Promise<{ usd: number } | null>          // null = can't know; say so
  submit(req): Promise<{ done: Asset[] } | { job: JobRef }>  // JobRef keeps provider URLs verbatim
  poll(job): Promise<'queued' | 'running' | { done: Asset[] } | { error: Err }>
  cancel(job): Promise<void>                              // best effort
}
// Err: { kind: 'auth'|'billing'|'rate_limit'|'invalid_input'|'moderation'|'provider', retryable, retryAfterMs?, raw }
```
- Every adapter downloads or decodes outputs into project storage before reporting `done`.
- Poll with backoff (about 1s growing to 10s); webhooks only for a hosted deployment.
- Never auto-retry a `submit` that may have been accepted: it spends the user's money twice.
- Effort, judgment: Replicate, OpenAI images, ElevenLabs low (~0.5-1 day each); fal low for the queue, medium for per-model input mapping; Gemini medium (new Interactions API, files, mixed sync/async); stock low.

## 11. Open items

- Live smoke test with real keys: Gemini media response shapes, background mode for media, ElevenLabs v4 timestamps.
- Per-model commercial licences on fal/Replicate before launch.
- Latency and quality benchmarks (none done).
- Image/video rate limits for Gemini by tier; fal default CDN retention.
