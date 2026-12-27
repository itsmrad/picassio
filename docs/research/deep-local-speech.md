# Local keyless TTS and STT on CPU (hands-on, 2026-12-27)

## Picks

| Job | Pick | Why |
|---|---|---|
| TTS | **Kokoro-82M, fp32**, via `kokoro-js` 1.2.1 | Apache-2.0 weights, RTF 0.26, also gives per-phoneme durations. **Check the eSpeak NG (GPL) point below before shipping the worker to anyone.** |
| STT | **Whisper `base.en`** via `@huggingface/transformers` 4.3.2 | Pure Node, best word start times measured, 1 wrong word in 90. |
| Captions for our voiceovers | **Script alignment** (`alignScript` in `stt.ts`) | Output is the script's exact words (90/90), start error median 56 ms. |

Fallback if STT speed or memory matters more than staying pure Node: faster-whisper `base.en` (2.4x faster, about 1/3 the memory, needs Python).

## Test conditions

- 16 shared vCPU, x86 Linux, no GPU, load average 2–16 during the run. Each engine capped at 4 threads; the three STT engines ran at the same time.
- One 90-word English paragraph, about 33 s, voice `af_heart`.
- Word-time "truth" is Kokoro's own predicted durations, not hand labels.
- **One clean synthetic voice and 90 words: WER on real recordings will be worse, and one word is 1.1%.** Treat small differences as noise.
- RTF = processing time / audio length (lower is faster).

## Text-to-speech

| | Kokoro fp32 | Kokoro q8 | Supertonic 3, 8 steps | Supertonic 3, 5 steps |
|---|---|---|---|---|
| Model size | 326 MB | 92 MB | 398 MB (383 MiB) | same |
| Load, cached | 1.1 s | 0.9 s | 0.7 s | 0.7 s |
| RTF | 0.26 | 0.79 | 0.19 | 0.12 |
| Peak RSS | 928 MB | 550 MB | 710 MB | 781 MB |
| Native sample rate | 24 kHz | 24 kHz | 44.1 kHz | 44.1 kHz |
| Loudness / true peak | -22.3 LUFS / -3.7 dB | -22.6 / -3.8 | -25.0 / -7.6 | -24.3 / -3.9 |
| Round-trip WER (base.en) | 1.1% | not tested | 1.1% | not tested |

- **q8 is smaller but 3x slower than fp32** here. Use fp32.
- First run: Kokoro fp32 took 150 s to load including the download; q8 45 s. Supertonic's 383 MiB downloaded with `curl` in 9 s. Pre-fetch models when building the image.
- Voice quality: nobody has listened to these. The only evidence is round-trip WER and no clipping, which says intelligible, not pleasant. Listen to `sample.wav` before choosing.
- Voices: `kokoro-js` accepts 28 English voices (US and UK, female and male). The package ships 54 voice files, but its phonemizer path is English only.
- Speed works: the paragraph was 41.8 s at 0.8 and 28.5 s at 1.25.
- Supertonic 3: 10 voices (F1–F5, M1–M5), 31 languages in its helper code (only English tested).

### Why not Supertonic 3

It is faster and needs no eSpeak, but:

- [Its GitHub repo](https://github.com/supertone-inc/supertonic) is **archived** (checked through the GitHub API).
- Model licence is OpenRAIL-M, not a permissive licence: use restrictions (Attachment A) that we must pass on to our users. Sample code is MIT.
- No npm package; the Node code is an example to copy.

It is still the best option tested if we need non-English voices or cannot accept GPL code.

Not tested: Piper, Kyutai Pocket TTS (CC-BY-4.0 weights, gated on Hugging Face), KittenTTS.

## Speech-to-text

Times are absolute error in ms, median / p90.

| Engine and model | WER | Word start | Word end | RTF | Peak RSS | Load, cached |
|---|---|---|---|---|---|---|
| **transformers.js base.en** | 1.1% | **57 / 157** | 97 / 231 | 0.12 | 1.19 GB | 1.9 s |
| transformers.js small.en | 1.1% | 137 / 279 | 205 / 370 | 0.29 | 2.26 GB | 3.1 s |
| faster-whisper base.en int8 | 0% | 173 / 349 | 160 / 491 | 0.05 | 390 MB | 0.4 s |
| faster-whisper small.en int8 | 1.1% | 105 / 235 | 93 / 374 | 0.15 | 634 MB | 0.9 s |
| whisper.cpp base.en | 0% | 200 / 552 | 160 / 494 | 0.09* | 396 MB | * |
| whisper.cpp base.en + DTW | 0% | 138 / 260 | 114 / 312 | 0.09* | 396 MB | * |
| whisper.cpp small.en + DTW | 1.1% | 121 / 378 | 71 / 232 | 0.27* | 939 MB | * |
| whisper.cpp large-v3-turbo q5 + DTW | 1.1% | 122 / 329 | 75 / 177 | 1.30* | 1.02 GB | * |

\* whisper.cpp numbers are whole CLI runs including model load. "DTW" means `--dtw` token times used as word ends (needs `-nfa`).

- The only errors were the name "Picassio" (heard as Picasso, Picacio and similar). Script alignment fixes that in captions.
- large-v3-turbo is slower than real time on 4 threads and no more accurate here. Not tried in transformers.js or faster-whisper.
- transformers.js `base.en` files are 209 MB (fp32 encoder, q4 decoder). whisper.cpp files: base 148 MB, small 488 MB, turbo q5 574 MB.

## Captions for our own voiceovers

1. **Tested, in `stt.ts`:** run STT, then `alignScript(words, script)`. It aligns character by character, so split or merged words ("voice over") still line up, and words STT never heard get an interpolated slot.
   - On the paragraph: exact script text, start 56 / 157 ms, end 96 / 231 ms.
   - On a hard line (`2026`, `1,250`, `48 kHz`, `$3.5M`, a surname): every script word got a time. Timing accuracy for that line was not scored.
   - Memory grows with length squared: align one scene or clip at a time (fine up to about 5 minutes).
2. **Better, not built into the reference:** Kokoro's "timestamped" export returns the durations it used to make the audio, so no STT is needed. The prototype in `bench/tts-bench.ts` mapped them to words for 6 of 6 sentences. It fails when eSpeak merges words ("with the" becomes one), which happened in an earlier wording of the paragraph, so it needs STT alignment as a fallback. `load()` in `tts.ts` already exposes `state.durations`.

## Reference code

Everything is under `/home/ubuntu/.cache/picassio/speech/` (1.6 GB).

- [tts.ts](/home/ubuntu/.cache/picassio/speech/ref/tts.ts): `tts(text, outPath, voice, speed)` writes 48 kHz mono 16-bit WAV.
- [stt.ts](/home/ubuntu/.cache/picassio/speech/ref/stt.ts): `stt(path, 'base'|'small')` returns `[{text,startMs,endMs}]`; `alignScript()`.
- [package.json](/home/ubuntu/.cache/picassio/speech/ref/package.json) and `package-lock.json`.
- [sample.wav](/home/ubuntu/.cache/picassio/speech/ref/sample.wav): 20.5 s.

```sh
ONNXRUNTIME_NODE_INSTALL=skip npm ci          # Node >= 24.2 runs the .ts files directly
node tts.ts "Hello there." out.wav af_heart 1.0
node stt.ts out.wav [script.txt]
node tts.ts --selftest && node stt.ts --selftest
```

Environment: `MODEL_CACHE` (default `../models`), `FFMPEG` (default the Picassio binary), `SPEECH_THREADS` (default 4).

Pinned revisions:

- `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped` @ `dd4401a9add81ac692d20e240d22ec9dda82cc29`
- `onnx-community/whisper-base.en_timestamped` @ `fa239a41836c3305f6beec180e5940f3823ff5b8`
- `onnx-community/whisper-small.en_timestamped` @ `8085393831131554ad978a4e438295a734d3d2c0`
- Bench only: whisper.cpp v1.9.6 with `ggerganov/whisper.cpp` @ `5359861c739e955e79d9a303bcbc70fb988958b1`; faster-whisper 1.2.1, CTranslate2 4.9.5; `Supertone/supertonic-3` @ `3cadd1ee6394adea1bd021217a0e650ede09a323`.

**Caching:** run one synthesis and one transcription with `MODEL_CACHE` set to a persistent directory (or baked into the image). About 530 MB for Kokoro fp32 plus `base.en`. After a complete load the code reads from that directory only; a synth-then-transcribe run passed with `fetch` blocked.

## Licences

| Part | Licence |
|---|---|
| Kokoro-82M weights, `kokoro-js`, transformers.js | Apache-2.0 |
| `phonemizer` npm 1.2.1 (used by `kokoro-js`) | Says Apache-2.0, **but embeds eSpeak NG compiled to WASM, which is GPL-3.0-or-later** |
| ONNX Runtime | MIT |
| Whisper weights | MIT per OpenAI's repo; the Hugging Face card says Apache-2.0 |
| whisper.cpp, faster-whisper models | MIT |
| Supertonic 3 | Model OpenRAIL-M, code MIT |
| The local FFmpeg binary | A GPLv3 build (`--enable-gpl --enable-version3`); we call it as a separate program |

**What the eSpeak NG point means** (engineering reading, not legal advice): GPL duties are triggered by distributing the software. Running it on our own servers and delivering only audio is generally fine, since this is GPL and not AGPL. Shipping the worker to someone else (self-hosted image, desktop app, on-prem) would distribute GPL code loaded into our process, so we would likely have to release the combined work under GPL terms, or replace the phonemizer. Running TTS as a separate GPL-compliant program narrows that. Get a legal answer before distributing.

## Gotchas

1. `onnxruntime-node` downloads about 270 MB of CUDA libraries on Linux x64 even without a GPU. `ONNXRUNTIME_NODE_INSTALL=skip` turns that off (read from its install script; I deleted the files here and did not re-run the install with the flag).
2. Kokoro **silently truncates** long input. `tts.ts` caps chunks at 200 characters; very number-heavy text could still overflow.
3. `Intl.Segmenter` splits after "Dr.", which caused an audible pause until sentences were packed together. A chunk boundary can still land there in long text.
4. transformers.js 4.3.2 fetches `tokenizer_config.json` from `main` on every load, ignoring the pinned revision, and fails offline. The `pinned()` helper works around it.
5. `kokoro-js` asks for transformers `^3.5.1` and was last published in May 2025. We override it to 4.3.2; it worked in these tests.
6. Set ONNX threads explicitly (`intraOpNumThreads`), or each process sizes itself to the whole machine.
7. faster-whisper 1.2.1 failed to decode files with the newest PyAV (`metadata_errors`); I passed it a NumPy array instead.

## Sources

Model, licence and size facts come from the downloaded packages and the Hugging Face and GitHub APIs on 2026-12-27: [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), [Supertonic 3](https://huggingface.co/Supertone/supertonic-3), [Pocket TTS](https://huggingface.co/kyutai/pocket-tts), [whisper.cpp](https://github.com/ggml-org/whisper.cpp). Performance numbers are measurements from this machine; raw outputs are in `speech/out/`, scripts in `speech/bench/` (the evaluation models and Python environment were deleted to stay under the disk cap).
