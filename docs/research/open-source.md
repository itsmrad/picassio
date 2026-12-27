# Open-source media infrastructure for Picassio

Research date: 2026-12-27. Versions and release dates come from the npm registry and GitHub API that day. "Unverified" means not tested and not confirmed at a primary source. Nothing here is legal advice.

## 1. Verdict on the hypothesis

**It holds for a 2D, declarative editor, but "preview matches export" is true for layout, not for pixels, and only with the fixes below.**

### Measured

Setup: 16-core shared x86 box, Node 26.13, `@napi-rs/canvas` 1.2.1, `ffmpeg-static` 7.0.2, headless Chromium 160. 1080p, single JS thread.

| Test | Load ~5 | Load ~20 |
|---|---|---|
| Text (3 lines, stroke + shadow) + image, raw pixels out | 328 fps | 204 fps |
| Same plus one full-frame RGBA video frame, `canvas.data()` | 73 fps (13.8 ms) | 49 fps |
| `putImageData` of the video frame alone (includes one readback) | 9.8 ms | 13.1 ms |
| Readback alone: `getImageData` / `data()` | 3.6 / 5.9 ms | 6.4 / 7.3 ms |
| Full-frame `filter: blur(8px)` | 30 fps | 28 fps |
| End to end: FFmpeg decode → canvas → x264 veryfast | **53 fps** | **44 fps** |
| FFmpeg-only transcode, same clip | 215 fps | 134 fps |
| Headless Chromium: draw text + `getImageData` (no video frame) | n/a | 9.9 ms |
| Headless Chromium: draw + `page.screenshot` JPEG / PNG (no video frame) | n/a | 37.7 / 82.9 ms |

The end-to-end rate is about 1.5 to 1.8 times real time at 30 fps. Long exports can be split into frame ranges across processes (not tested).

### Chrome parity (400×200 test tiles, same TTF registered on both sides, software Chrome)

| Case | Result |
|---|---|
| Gradient, `filter` blur / brightness+contrast+saturate+hue-rotate / drop-shadow, `multiply` | **identical** (max diff 0) |
| Text 40 px / 14 px | visually the same, but 57% / 80% of inked pixels differ by >16 (antialiasing) |
| Text width, `textRendering` default | napi 1135.27 vs Chrome 1130.00 (40 px tile): **line wraps can differ** |
| Text width, `textRendering = 'geometricPrecision'` | **exact match** (1135.27); pixel diff drops to 34% / 68% |
| Emoji with Noto Color Emoji as fallback | same on both, including ZWJ family and flag |

### What breaks it, and the fix

1. **Safari has no canvas `filter` by default.** It fails silently ([HTML spec support table](https://html.spec.whatwg.org/multipage/canvas.html), [report](https://dev.to/sss_ec8db2b6aa43a4e969595/ctxfilter-does-nothing-in-safari-how-to-detect-it-and-a-blur-fallback-that-matches-css-blur-7p9)). Not tested on Safari. Fix: support Chromium/Firefox only, or implement effects yourself.
2. **Text is not pixel-identical.** Set `textRendering='geometricPrecision'` on both sides, and compare in CI with a tolerance, never byte equality.
3. **Fonts fail silently.** `registerFromPath` returned `false` for Inter `.woff` (`.woff2` worked), and a missing family fell back with no error. Fix: ship full font files and fail the export if any font did not register.
4. **Emoji depend on font order.** If the text font has its own 😀 glyph, you get it in monochrome. A browser without a bundled emoji font uses the OS one (Apple on Mac). Bundle Noto Color Emoji and name it in every font stack.
5. **Colour matrix.** FFmpeg's default RGB→YUV wrote a test green (32,192,64) that reads as **(19,168,59)** if a player assumes BT.709. Fix: `-vf scale=out_color_matrix=bt709:out_range=tv -colorspace bt709 -color_primaries bt709 -color_trc bt709` on encode, and honour input tags on decode. With a correct tag, Chrome and FFmpeg agreed within 5 levels.
6. **`drawFrame` cannot be both sync/pure and fetch video.** Use `drawFrame(ctx, project, time, assets)`: the host resolves video frames first. `HTMLVideoElement` seeking is not reliably frame-exact, so use [Mediabunny](https://mediabunny.dev/) (WebCodecs) for preview frames. Normalise variable-frame-rate sources on import (`-vf fps=`), so both sides pick the same source frame.
7. **Effects ceiling.** Canvas 2D has no shaders: chroma key, LUTs and GL transitions need per-pixel JS or WebGL, and Node canvas has no WebGL. If these are on the roadmap, the hypothesis breaks and you need a different renderer (below).
8. **Speed headroom.** About two thirds of the composite time is moving the video frame in. If export is too slow, let FFmpeg composite untouched video layers and draw only overlays.

**Challengers if parity must be exact:** (a) run the same `drawFrame` inside headless Chromium for export: exact parity with Chromium preview (not proven against GPU-accelerated canvas), heavier to operate, and slower if you screenshot (use `getImageData` or WebCodecs); (b) [CanvasKit](https://www.npmjs.com/package/canvaskit-wasm) (BSD-3, 0.42.0, 2026-08-18): the same Skia in browser and Node, but not the Canvas 2D API, speed unverified.

**Audio:** one gain-envelope function is sound. Preview should schedule decoded buffers in Web Audio rather than rely on `<audio>` timing. Resampler and AAC priming differences are unverified; test A/V offset on a click track.

## 2. Alternatives to the whole approach

| Option | License / commercial | Last release | Performance | Effort | Security | Verdict |
|---|---|---|---|---|---|---|
| **Own `drawFrame` + FFmpeg + Mediabunny** | MIT / MPL-2.0 parts | — | measured above | medium | no user code runs | **Pick** |
| [Remotion](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md) | **Source-available.** Free only for individuals, for-profits ≤3 employees, non-profits. Otherwise company license; automated rendering quoted at $0.01/render, $100/mo min ([pricing](https://www.remotion.dev/docs/license/pricing), figure via search, confirm) | 4.0.551, 2026-12-21 (5.0 will change terms) | headless Chrome per frame | low to medium | compositions are React code | Best product, licence cost and code-based graphics |
| [HyperFrames](https://github.com/heygen-com/hyperframes) | Apache-2.0 | 0.10.79, 2026-12-27 | headless Chrome capture | medium | HTML/JS must be sandboxed | **Runner-up** if HTML motion graphics become a requirement; pre-1.0 |
| [Motion Canvas](https://github.com/motion-canvas/motion-canvas) | MIT | 3.17.2, 2024-12 | browser | high | code scenes | Stalled, skip |
| [Revideo](https://github.com/midrender/revideo) | MIT | 0.11.0, 2026-07 | headless Chrome | medium | code scenes | Revived after a long gap; watch |
| [Mediabunny](https://github.com/Vanilagy/mediabunny) | MPL-2.0 (changes to its files stay MPL) | 1.66.8, 2026-12-15 | WebCodecs, hardware when available | low | parses untrusted media in browser | **Use** for demux/decode. [`@mediabunny/server`](https://mediabunny.dev/guide/extensions/server) uses node-av (MIT wrapper; bundled FFmpeg licence unverified) |
| [OpenCut](https://github.com/OpenCut-app/OpenCut) | MIT | 0.3.0, 2026-04 | — | fork is high | — | Mid-rewrite to Rust; read for ideas only |
| [Diffusion Studio core](https://github.com/diffusionstudio/core) | MPL-2.0 | GitHub release 1.1.1, 2024-10 | WebCodecs | medium | — | Browser only |
| [OpenVideo / react-video-editor](https://github.com/openvideodev/react-video-editor) | **Company license** (same ≤3 model as Remotion) | no GitHub release | — | — | — | Avoid |
| [Etro](https://github.com/etro-js/etro) | **GPL-3.0** | 0.14.1, 2026-08 | browser | medium | — | Avoid |
| [Editly](https://github.com/mifi/editly) | MIT | 0.15.0-rc.1, 2025-01 | FFmpeg + Node canvas | low | — | No browser preview; good reference |
| [MLT](https://github.com/mltframework/mlt) | LGPL-2.1 core (some modules GPL, unverified) | 7.42.0, 2026-10 | native | high | native parser | No browser preview |
| [GStreamer](https://github.com/GStreamer/gstreamer) | LGPL; some plugins GPL (unverified) | — | native | high | large plugin surface | Same |
| Headless Chromium capture (DIY) | BSD-style | Playwright-managed | 38 to 83 ms/frame by screenshot | medium | run unprivileged, no network | Fallback only |

## 3. Components

### Canvas rasteriser and FFmpeg

| Option | License / commercial | Last release | Performance | Effort | Security | Verdict |
|---|---|---|---|---|---|---|
| **@napi-rs/canvas** | MIT, ok | 1.2.1, 2026-11-25 | measured above | low | native code | **Pick** |
| skia-canvas | MIT, ok | 4.0.2, 2026-12-03 | unverified | low | native | Runner-up |
| **Pinned FFmpeg binary in the server image** ([BtbN builds](https://github.com/BtbN/FFmpeg-Builds) or distro) | GPL with x264; LGPL build has no x264 | rolling | x264 | low | see below | **Pick** |
| ffmpeg-static (npm) | **GPL-3.0-or-later** | 5.3.0 (FFmpeg 7.0.2), 2025-11 | fine | lowest | downloads binary at install | Dev only |

- [FFmpeg licensing](https://ffmpeg.org/legal.html): LGPL by default; `--enable-gpl` / libx264 makes the whole build GPL. Running it as a subprocess on your own servers is not distribution. Shipping the image or a desktop app to others is, and brings source obligations. For LGPL distribution use OpenH264 or VP9/AV1.
- H.264 **patents** are separate from copyright. Via LA streaming fees changed in 2026 ([Streaming Media](https://www.streamingmedia.com/Articles/News/Online-Video-News/H.264-Streaming-Fees-What-Changed-Whos-Affected-and-What-It-Means-173935.aspx)); reports differ, get advice before scale.
- Uploaded media is hostile input: run FFmpeg unprivileged in a container with no network, CPU/memory/time limits, `-protocol_whitelist file,pipe`, and keep it patched. Never build command strings for a shell.

### Editor UI

| Option | License | Last release | Perf | Effort | Security | Verdict |
|---|---|---|---|---|---|---|
| **Timeline: own DOM + pointer events** (waveforms on canvas) | yours | — | good for hundreds of clips (unverified) | medium | none | **Pick**: the timeline is the product and the chat agent must drive the same model |
| [@xzdarcy/react-timeline-editor](https://github.com/xzdarcy/react-timeline-editor) | MIT | 1.0.0, 2026-01 | unverified | low to medium | low | Runner-up |
| animation-timeline-js | MIT | 2.3.5, 2024-07 | canvas | medium | low | Keyframe lanes only |
| **Waveform: FFmpeg → peaks JSON (few lines) + [wavesurfer.js](https://github.com/katspaugh/wavesurfer.js)** | BSD-3 | 8.1.7, 2026-12-26 | precomputed | low | low | **Pick** |
| peaks.js + waveform-data | **LGPL-3.0** | 4.0.0 / 4.5.2, 2025 | good | medium | low | Runner-up |
| [bbc/audiowaveform](https://github.com/bbc/audiowaveform) | **GPL-3.0** | 1.10.3, 2025-08 | fast | low | native | Skip |
| **Icons: lucide-react** | ISC | 1.96.0, 2026-12 | — | low | — | **Pick**; runner-up Phosphor (MIT, unverified) |
| **Caption fonts: Inter + Noto Color Emoji** (full files) | OFL-1.1, ok to bundle and render | @fontsource/inter 6.0.1 | — | low | — | **Pick**; add Noto Sans families for other scripts. Twemoji art is CC-BY-4.0 (attribution) |

### Speech

| Option | License / commercial | Last release | CPU performance | Effort | Security | Verdict |
|---|---|---|---|---|---|---|
| **TTS: [Kokoro-82M](https://github.com/hexgrad/kokoro) via kokoro-js, server only** | Model and wrapper Apache-2.0, but **the `phonemizer` 1.2.1 dependency embeds eSpeak NG (GPL-3) while declaring Apache-2.0** (checked in the tarball) | kokoro-js 1.2.1, 2025-05 | about RTF 0.16 to 0.65 on others' hardware, unverified here ([benchmark](https://heyneo.com/blog/kokoro-tts-vs-supertonic-3-tts)) | low | model download; pin hashes | **Pick** for server use; do not ship it to the browser without legal review |
| [Piper](https://github.com/OHF-Voice/piper1-gpl) | **GPL-3.0**; voice licences vary | 1.9.2, 2026-12-15 | fast (unverified) | medium, separate process | same | Runner-up |
| Word timestamps for TTS | — | — | — | — | — | kokoro-js exposes none. Run STT on the generated audio and align to the known script |
| **STT: [whisper.cpp](https://github.com/ggml-org/whisper.cpp)** | MIT | 1.9.6, 2026-11-23 | not measured | low: one binary, word-level output | native audio parser | **Pick** |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | MIT | 1.2.1, 2025-10 | int8 CPU, not measured | medium (Python) | same | Runner-up; has word timestamps |
| [transformers.js](https://github.com/huggingface/transformers.js) | Apache-2.0 | 4.3.2, 2026-10 | slower than native (unverified) | lowest | same | Option for in-browser |

Whisper word timestamps are approximate; let users nudge captions.

### Analysis

| Option | License / commercial | Last release | CPU performance | Effort | Security | Verdict |
|---|---|---|---|---|---|---|
| **Scene cuts: FFmpeg `scdet`** | with FFmpeg | — | found 2/2 synthetic hard cuts (reported 0.08 s after each); 360 frames of 720p in 0.18 s | none | — | **Pick**; fades unverified |
| [PySceneDetect](https://github.com/Breakthrough/PySceneDetect) | BSD-3 | 0.7.4, 2026-12 | good | Python | low | Runner-up. TransNetV2 (MIT) unmaintained since 2023 |
| **Background removal: [BiRefNet](https://github.com/ZhengPeng7/BiRefNet)-lite ONNX via onnxruntime-node** | MIT | v1, 2024-05 (repo active) | **unverified, likely seconds per frame**; stills only until measured | medium | pin weights, prefer ONNX over pickle | **Pick** |
| [rembg](https://github.com/danielgatis/rembg) | MIT code; check each model | 2.0.98, 2026-12 | u2net/isnet lighter | Python | same | Runner-up |
| @imgly/background-removal | **AGPL** | 2024-02 (node) | — | — | — | Avoid |
| RMBG-1.4/2.0 | **non-commercial** ([card](https://huggingface.co/briaai/rmbg-2.0)) | — | — | — | — | Avoid |
| [RobustVideoMatting](https://github.com/PeterL1n/RobustVideoMatting) | **GPL-3.0** | 2021 | video-capable | — | — | Avoid |
| **OCR: [RapidOCR](https://github.com/RapidAI/RapidOCR)** (PaddleOCR models) | Apache-2.0 | 3.10.1, 2026-12 | unverified | Python or ONNX | low | **Pick** for text over video (accuracy advantage unverified) |
| tesseract.js | Apache-2.0 | 7.0.0, 2025-12 | slower, document-oriented | lowest | low | Runner-up. Also consider sending keyframes to the agent's vision model |
| **Beats/tempo: [librosa](https://github.com/librosa/librosa)** | ISC | 1.1.0, 2026-12 | light | Python | low | **Pick** if a Python worker exists |
| web-audio-beat-detector | MIT | 8.2.39, 2026-08 | light | TS, needs Web Audio | low | Runner-up (tempo). [beat_this](https://github.com/CPJKU/beat_this) (MIT) if accuracy matters |
| essentia.js / aubio | **AGPL-3.0** / **GPL-3.0** | 2021 / 2019 | — | — | — | Avoid |
| **Procedural music: own PCM synthesis in TS** | yours | — | trivial | medium | none | **Pick**: same samples in preview and export |
| Tone.js | MIT | 15.1.22, 2025-04 | fine in browser | server needs a Web Audio shim | low | Runner-up. Strudel is **AGPL**; [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5) (MIT tag) is generative, CPU speed unverified |

### Backend

| Option | License | Last release | Perf | Effort | Security | Verdict |
|---|---|---|---|---|---|---|
| **Queue: [pg-boss](https://github.com/timgit/pg-boss)** | MIT | 12.43.0, 2026-12 | ample for render jobs | low | parameterised SQL | **Pick**: retries, expiry, scheduling built in |
| [graphile-worker](https://github.com/graphile/worker) | MIT | 0.18.1, 2026-12 | low latency | low | same | Runner-up. A hand-rolled SKIP LOCKED table means rewriting retries and dead-worker recovery |
| **Upload: presigned S3 multipart** (Uppy `@uppy/aws-s3`) | MIT | 6.4.1, 2026-12 | bytes skip your server | medium | scope URLs, enforce size/type server-side, probe after upload | **Pick** with object storage |
| [tus](https://github.com/tus/tus-node-server) (`@tus/server`) | MIT | 2.4.12, 2026-12 | resumable | low | auth every PATCH | Runner-up, and the pick for local disk |
| **Agent: [Vercel AI SDK](https://github.com/vercel/ai)** (`ai`) | Apache-2.0 | 7.1.21, 2026-12-27 | — | low | validate every tool input with zod | **Pick** |
| [Mastra](https://github.com/mastra-ai/mastra/blob/main/LICENSE.md) | Apache-2.0 except **`ee/` directories** | 1.91.0, 2026-12 | — | medium | — | Runner-up. Claude Agent SDK is under Anthropic's commercial terms |
| **Sandbox: none needed** | — | — | — | — | JSON layers validated by schema; no user or model code executes | **Pick** |
| [E2B](https://github.com/e2b-dev/runtime) (Firecracker) | Apache-2.0 | 2026.30, 2026-09 | VM per task | hosted: low, self-host: high | strong isolation | If code execution arrives. Runner-up [gVisor](https://github.com/google/gvisor) (Apache-2.0); plain containers are not enough for untrusted code |

## 4. Licence landmines

- **Remotion** and **OpenVideo**: company licence above 3 employees.
- **GPL/AGPL:** ffmpeg-static and x264 builds, `phonemizer` (eSpeak NG, mislabelled Apache-2.0), Piper, Etro, essentia.js, aubio, audiowaveform, RobustVideoMatting, `@imgly/background-removal`, Strudel.
- **Non-commercial:** RMBG weights.
- **LGPL:** peaks.js, waveform-data.
- **H.264 patents:** separate from any software licence.
- Model weights carry their own terms; check each card before shipping.

## 5. Not checked

Safari and GPU-canvas parity, Mediabunny frame accuracy, `@mediabunny/server`, multi-process export, audio sync, all speech/OCR/matting speed and accuracy, and the Remotion price at its source page. Benchmarks ran on a busy shared machine with synthetic content. Scripts: `/home/ubuntu/.cache/picassio/research/oss/bench/`.
