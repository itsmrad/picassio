# Deep audio research for Picassio

Checked 27 Dec 2026. Server target: FFmpeg on CPU-only Linux. **[unverified]** means the claim was not confirmed on a primary page in this pass. Vendor pages prove what is claimed, not that it works. Nothing was generated or listened to.

Picassio takeaway: default beds should be the deterministic TypeScript generator below, plus CC0/CC-BY stock with stored attribution. ElevenLabs Music is the only paid generator with a self-serve API and commercial sync rights for user videos. Suno has no public API. Udio cannot export files.

---

## 1. Suno, Udio, ElevenLabs Music / Studio (Dec 2026)

### Suno

| Topic | Status |
|---|---|
| Structure | Custom mode: lyrics, style, title. Song Editor: crop, fade, rearrange sections. Spin (mobile, 17 Dec 2026): genre/instrument/vocal/vibe/speed sliders. |
| Extend / replace | Extend at start, middle, or end. Replace Section (Pro/Premier): historically 10–30 s windows, two takes. v6 (paid): edit a section or one lyric in plain language. |
| Stems | Pro/Premier. Auto Split ~12 stems; Split from Mix; Advanced Split ~100 instruments (Premier). Cleaner stems with v6.1 (14 Dec 2026). MIDI from stems; Studio MIDI is Premier. |
| Covers | Cover, mashup, sample, remix. Remix of another creator’s song is not commercially usable. Remixes of your own paid songs are. |
| Ownership | Pro/Premier at creation: Suno assigns Output to the user. Free/Basic: Suno owns; personal non-commercial only. Paid commercial rights survive cancel. Copyright in the Output is not guaranteed. Remixes of others: joint work, non-commercial only (ToS). |
| API | Partner REST beta at `platform.suno.com`. No public docs, no self-serve keys. MCP at `https://api.suno.com/mcp` uses the user’s Suno login and credits; it is not a product API. |

Sources: [suno.com/llms.txt](https://suno.com/llms.txt) (updated 29 May 2026; later features from release notes), [release notes](https://suno.com/release-notes), [making a song](https://suno.com/making-a-song-101), [paid rights](https://help.suno.com/en/articles/9601665), [distribution](https://help.suno.com/en/articles/2410177), [ToS](https://suno.com/terms), [remix FAQ](https://suno.com/remix-welcome), [MCP](https://suno.com/mcp), [MBW API beta](https://www.musicbusinessworldwide.com/sunos-new-mcp-tool-lets-users-make-songs-inside-chatgpt-claude-and-gemini-as-its-developer-api-gets-a-sign-in-portal-but-remains-in-beta/). Download caps and Platinum pricing: **[unverified]** here; see [competitors.md](/home/ubuntu/code/picassio/docs/research/competitors.md).

Do not build Picassio on Suno as a provider.

### Udio

Downloads of audio, video, and stems have been off since the 29 Oct 2025 UMG deal. Help article dated 17 Feb 2026 still says so; secondary checks on 20–26 Dec 2026 report the same ([help](https://help.udio.com/en/articles/12683565-changes-associated-with-the-universal-music-group-umg-partnership), [Veena 20 Dec](https://www.veena.studio/blog/udio-walled-garden) **[2nd]**).

ToS last revised 12 Nov 2025: user may not download Output; may not post it to YouTube, Instagram, TikTok, Spotify; Udio owns Output; commercial use forbidden ([terms](https://www.udio.com/terms-of-service)). In-app Extend (before/after, intro/outro, up to 10 stacks), Remix (variance slider; 32 s section option), Sessions replace/extend for paid plans ([extend](https://help.udio.com/en/articles/10732568-extend-your-song), [remix](https://help.udio.com/en/articles/10694179-remixing-your-music), [Sessions](https://help.udio.com/en/articles/11649525-sessions-udio-s-timeline-editing-view)). No public API found. Licensed successor “Starstruck” is reported, not launched **[2nd]**.

Unusable for Picassio user videos.

### ElevenLabs Music and Studio

**Music.** `POST https://api.elevenlabs.io/v1/music`. Models `music_v1`, `music_v2`, `music_v2_5`. Prompt or `composition_plan` (not both). Length 3 s–10 min. Sections 3 s–2 min. `force_instrumental` with prompt. Seed is not guaranteed reproducible. Composition plans: named chunks, positive/negative styles, lyrics. v2/v2.5 always enforce section durations ([compose](https://elevenlabs.io/docs/api-reference/music/compose), [quickstart](https://elevenlabs.io/docs/eleven-api/guides/cookbooks/music), [API page](https://elevenlabs.io/eleven-music-api)).

**Extend / replace.** UI: Music v2 inpainting (May 2026); Composer (Aug 2026) regenerates one section, adds/deletes/reorders, multiple takes ([v2](https://elevenlabs.io/blog/introducing-music-v2), [Composer](https://elevenlabs.io/blog/composer-section-by-section-song-editing-in-elevenmusic)). API inpainting: store with `store_for_inpainting`, then mix `AudioRefChunk` and `GenerationChunkInput`. Up to 30 chunks. Marketing page still says inpainting is enterprise ([API page](https://elevenlabs.io/eleven-music-api)); how-to docs describe the flow without repeating that gate ([inpainting](https://elevenlabs.io/docs/eleven-api/guides/how-to/music/inpainting)). Treat API section-replace as **enterprise until a paid key proves otherwise**.

**Stems.** UI: 2 / 4 / 6 stems. API: `POST /v1/music/stem-separation`, `two_stems_v1` or `six_stems_v1` ([stems](https://elevenlabs.io/docs/api-reference/music/separate-stems)). 192 kbps MP3 needs Creator+; PCM 44.1 kHz needs Pro+.

**Covers.** Music Terms forbid prompting with artist names, song titles, album titles, labels, publishers, or distinctive lyrics ([music terms](https://elevenlabs.io/music-terms), updated 9 Oct 2026).

**Licensing / ownership.** As between customer and ElevenLabs, customer retains rights in Input and Output (terms §2.2). Media Rights by plan (Exhibit A): Free through Business allow online and offline commercial use except film, TV, radio, and Studio Games. Enterprise Music adds those. Streaming distribution: Creator+. Free: no download, attribution required. Starter: download, no streaming. Music Library creation and Model Resale prohibited on self-serve. YouTube/TikTok sync of a generated bed is Media Rights, not a Music Library, if Picassio does not offer a catalog of ElevenLabs tracks for users to pick. Confirm with counsel.

**API.** Starter and above. Music API is paid-only ([quickstart](https://elevenlabs.io/docs/eleven-api/guides/cookbooks/music)).

**Studio.** ElevenCreative Studio 4.0 (Sep 2026): timeline for video, voice, generated music, SFX, captions, Studio Agent ([Studio 4](https://elevenlabs.io/blog/introducing-studio-4), [docs](https://elevenlabs.io/docs/eleven-creative/products/studio)). Closest product analog to Picassio. Music on the timeline is generate/trim/volume, not a full song DAW.

**ElevenMusic** (Apr 2026): discovery/remix app, separate from Studio ([blog](https://elevenlabs.io/blog/introducing-elevenmusic)).

---

## 2. Audio post for creators

### Loudness and true peak

| Destination | Integrated | True peak | Authority |
|---|---|---|---|
| YouTube (incl. Shorts) | **−14 LUFS** | **−1 dBTP** | YouTube publishes no LUFS number. Help describes Stable volume and Voice boost, not a target ([enhancements](https://support.google.com/youtube/answer/16619284)). −14 / −1 is the field convention; third parties report YouTube turns loud uploads down and does not raise quiet ones ([studio.audio](https://studio.audio/loudness-targets-streaming), [RefBooth](https://refbooth.com/youtube-lufs)). |
| Instagram / TikTok | **−14 LUFS** | **−1 dBTP** | Neither publishes a target. Meta uses xHE-AAC adaptive loudness; observed cluster ~−14 **[2nd]** ([Forasoft, rechecked 5 Nov 2026](https://www.forasoft.com/learn/audio-for-video/articles-audio/lufs-targets-per-platform-2026)). |
| Podcasts | **−16 LUFS ±1** | **≤ −1 dBTP** | Apple official: −16 dB LKFS ±1, true peak not above −1 dB FS, BS.1770-5, before encode ([Apple](https://podcasters.apple.com/support/893-audio-requirements)). Spotify publishes −14 LUFS for **music** playback, not podcast episodes ([Spotify](https://support.spotify.com/us/artists/article/loudness-normalization/)). Use −16 for spoken-word episodes. |

**Picassio export defaults:** social/YouTube video **−14 LUFS, −1.0 dBTP**; podcast **−16 LUFS, −1.0 dBTP**. Two-pass `loudnorm` ([FFmpeg loudnorm](https://ffmpeg.org/ffmpeg-filters.html#loudnorm)): measure, then `loudnorm=I=-14:TP=-1.0:LRA=11:measured_I=...:linear=true`. YouTube upload: AAC-LC or Opus, 48 kHz, stereo 384 kbps recommended ([YouTube encoding](https://support.google.com/youtube/answer/1722171)).

Voice stem before mix: aim dialogue around **−16 LUFS** short-term so the bed can sit under it. **[unverified]** as a platform rule; it matches Apple’s podcast target.

### Speech-under-music ducking

FFmpeg `sidechaincompress` ([docs](https://ffmpeg.org/ffmpeg-filters.html#sidechaincompress)): `threshold` is linear amplitude, default 0.125 ≈ −18 dBFS. `attack`/`release` in ms. **No look-ahead option.** Defaults (ratio 2, attack 20, release 250) barely duck.

Recommended starting graph (voice already near −16 LUFS):

```
[music][voice]sidechaincompress=threshold=0.05:ratio=8:attack=10:release=400:knee=2.8:detection=rms:link=average
```

| Param | Value | Why |
|---|---|---|
| Duck depth | **12–18 dB** under speech | Measured ~17 dB at threshold 0.05, ratio 8, attack 10, release 400 on a test bed **[2nd]** ([DankDev](https://dankdev.com/Blog/ffmpeg-duck-music-under-voice)). |
| Static bed (no duck) | music **18–22 dB** below voice | Creator practice; sources disagree 4–25 dB. BBC: after a finished drama mix, take music down **4 dB** ([BBC guide](https://www.bbc.com/backstage/downloads/audiomixguidelines.pdf)). That 4 dB is a broadcast trim, not a bed offset. |
| Threshold | **0.05** (~−26 dBFS), or 4–8 dB below voice mean | Threshold sets depth more than ratio ([Plomus](https://creator-blog.plomus.com/2026/12/lower-music-under-voice-ffmpeg.html) **[2nd]**). |
| Ratio | **8** | Range 1–20. |
| Attack | **10 ms** (5–20 ms) | Slow attack leaves the first syllable on full music. |
| Release | **400 ms** (250–500 ms) | 50 ms pumps between words. Some narration tests preferred 120–250 ms; 400 ms is safer for talking-head gaps. |
| Look-ahead | **15 ms** | Not in `sidechaincompress`. Delay the music 15 ms *or* precompute a gain envelope in TS with 15 ms look-ahead. **[unverified]** as a published standard; it is the usual way to fake look-ahead. |
| Knee | default 2.83 | Fine. |
| Detection | `rms` | Smoother than peak for speech. |

Also keep music **without vocals** under speech (BBC). After ducking, run the full mix through loudnorm.

### Crossfades

| Join | Length | Curve |
|---|---|---|
| Dialogue splice / filler cut | **12 ms** (8–20 ms) | equal-power (`acrossfade` `tri` or `qsin`) |
| Music clip to music clip | **400 ms** (250–500 ms) | `exp` or `qsin` |
| Energy / scene change | **1 bar** | same |
| Fade in | **300 ms** | `exp` |
| Fade out at end | **2000 ms** | `exp` |

FFmpeg: `acrossfade=d=0.4:c1=exp:c2=exp` ([acrossfade](https://ffmpeg.org/ffmpeg-filters.html#acrossfade)). Dialogue numbers from editor guides **[2nd]** ([AutoSilenceCut](https://autosilencecut.com/guides/remove-filler-words-naturally/)).

### Silence and filler removal

Keep it conservative. Natural speech needs pauses.

| Rule | Value |
|---|---|
| Cut a gap only if longer than | **500 ms** |
| Keep padding each side of remaining speech | **180 ms** (150–200) |
| Silence threshold | **−40 dBFS RMS**, or 12 dB above measured noise floor |
| Filler tokens | `um`, `uh`, `er`, `ah`; cut only if duration **≥ 280 ms** |
| Do not auto-cut | `like`, `you know`, `so`, `well` (often syntactic) |
| After a filler cut, leave | **120–200 ms** gap |
| Splice crossfade | **12 ms** |

FFmpeg `silenceremove` can trim ends; mid-file cuts are clumsier (`stop_periods=-1`) ([silenceremove](https://ffmpeg.org/ffmpeg-filters.html#silenceremove)). Prefer transcript timestamps plus a 12 ms crossfade. Example end-trim that keeps 0.25 s: `silenceremove=stop_periods=-1:stop_duration=0.5:stop_threshold=-40dB:stop_silence=0.25`.

### Noise reduction in FFmpeg

| Filter | Model file | License | Use |
|---|---|---|---|
| `afftdn` | none | FFmpeg LGPL-2.1+ | Default. `afftdn=nr=12:nf=-50` defaults. Speech: `nr=12:nf=-40`. Learn noise: `asendcmd` `sn start`/`sn stop` ([afftdn](https://ffmpeg.org/ffmpeg-filters.html#afftdn)). |
| `anlmdn` | none | FFmpeg LGPL-2.1+ | Steady hiss. Defaults are weak (`s=0.00001`). Try `anlmdn=s=0.001` **[2nd]**. |
| `arnndn` | **required** `.rnnn` | Filter code BSD-style in FFmpeg; RNNoise **BSD-3-Clause** ([rnnoise](https://github.com/xiph/rnnoise), [COPYING](https://github.com/xiph/rnnoise/blob/main/COPYING)) | Best built-in speech NR. `arnndn=m=std.rnnn:mix=0.8`. Input typically 48 kHz **[2nd]**. Models: [richardpl/arnndn-models](https://github.com/richardpl/arnndn-models). `std.rnnn` is the original RNNoise weights. Other files by Gregor Richards; per-file license text was not fully read **[unverified]**. Ship `std.rnnn` and keep the BSD notice. `mix=0.7–0.85` to avoid watery voice. |

`arnndn` is not in every FFmpeg package with a model; vendor the file.

### Speech enhancement, open source, CPU

| Tool | License | CPU | Notes |
|---|---|---|---|
| **RNNoise** | BSD-3-Clause | yes, real-time | Same family as `arnndn`. |
| **DeepFilterNet** (`deep-filter`) | MIT or Apache-2.0, including weights ([repo](https://github.com/Rikorose/DeepFilterNet)) | yes | 48 kHz WAV. Paper RTF 0.19 (DF1) / 0.04 (DF2) on a notebook i5, single thread ([DF1](https://ar5iv.labs.arxiv.org/html/2305.08227v1), [DF2](https://arxiv.org/abs/2205.05474)). Best quality of the three for Picassio CPU. |
| `afftdn` | FFmpeg | yes | No extra binary. |

Pipeline: DeepFilterNet or `arnndn` → high-pass 80 Hz → compress speech → duck music → loudnorm.

---

## 3. Keyless / free music and SFX (commercial use + programmatic access)

“Keyless” here means no paid contract. Several APIs still need a free key or OAuth app. Always store `source`, `license`, `license_url`, `creator`, `foreign_landing_url`, and the attribution string on the asset.

### Openverse audio — yes, with registration

- Search: `GET https://api.openverse.org/v1/audio/?q=...&license_type=commercial` (also `license=cc0,pdm,by,by-sa`).
- Every hit has `license`, `license_url`, `attribution`, `url`, `foreign_landing_url`. Openverse does **not** verify licenses ([API ToS §3](https://wordpress.github.io/openverse-api/terms_of_service.html)). Re-check the host page.
- Commercial CC licenses: CC0, PDM, CC BY, CC BY-SA. **Exclude** `*-nc*` and `*-nd*` if you will edit the audio.
- CC BY 4.0: commercial OK; credit creator, link license, note changes ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). CC0: commercial OK, no credit required ([CC0](https://creativecommons.org/publicdomain/zero/1.0/)). CC BY-SA: ShareAlike on adaptations ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)); a user video that remixes SA audio may itself need SA. Prefer CC0 and CC BY for Picassio exports.
- API ToS: obey rate limits, no scraping, attribute, mark the app “made with Openverse” and not endorsed. Openverse **reserves the right to charge for commercial API use** (ToS §5).
- **Anonymous search is 10/day/IP** since 17 Dec 2026 ([PR 5947](https://github.com/WordPress/openverse/pull/5947)). Live headers on 27 Dec 2026: `anon_search: 10/day`, `anon_burst: 100/min`, `anon_sustained: 1000/day`. Apps must register. Authenticated standard tier historically 100/min and 10,000/day ([issue 5315](https://github.com/WordPress/openverse/issues/5315)); confirm after register. Registration is free, not keyless.

Openverse indexes Freesound, Jamendo, Wikimedia, and others. Freesound files reached *through Openverse* still carry the Freesound CC license; the Freesound *API* commercial ban is a separate contract.

### Freesound — sounds yes, free API no

- Sound licenses: CC0, CC BY, CC BY-NC ([FAQ](https://freesound.org/help/faq/)). CC0 and CC BY allow commercial use in a user video; CC BY needs credit. CC BY-NC does not.
- API: “free only for non-commercial purposes.” Commercial API use requires contacting Freesound ([API ToS](https://freesound.org/docs/api/terms_of_use.html)). A free API key is not enough for Picassio.
- Path: Openverse (Freesound as a source) or a commercial Freesound API license. Do not scrape.

### ccMixter — yes, keyless Query API

- `GET https://ccmixter.org/api/query?f=json&lic=open&tags=...` ([Query API](https://ccmixter.org/query-api)). FAQ: API is public for third-party apps ([FAQ](https://ccmixter.org/faq)).
- `lic=open` = licenses that allow commercial use, including ShareAlike and Sampling. Prefer `lic=by` or CC0 if exposed. Sampling / Sampling+ : do not use the track to advertise anything other than the work **[FAQ]**.
- Site terms: follow each track’s CC license; attribute; do not use a track to advertise anything other than the work you create or yourself ([terms](http://ccmixter.org/terms)). A brand promo video is advertising: skip Sampling licenses; for CC BY, credit in the description.
- No API key in the Query API docs.

### Pixabay music — license yes, official API no

- Content License: free, commercial OK, no attribution required, modify OK. No standalone redistribution. Watch trademarks and identifiable people ([license summary](https://pixabay.com/service/license-summary/)).
- Official API is **images and videos only** ([API docs](https://pixabay.com/api/docs/)). No music endpoint. Scraping is not a supported integration. Users may upload a Pixabay file they downloaded themselves; Picassio should not fetch Pixabay music programmatically.

### Also usable

- **Wikimedia Commons** audio via Openverse or Commons API: per-file license, often CC BY-SA. Same SA caution.
- **Internet Archive**: mixed rights; not safe without per-item review. Skip as a default source.

**Picassio default sources:** generated beds (section 4); Openverse with OAuth, `license=cc0,by` only; ccMixter `lic=by`. Freesound API and Pixabay music API: off.

---

## 4. Deterministic music-bed generator (plain TypeScript, no model)

Goal: a decent instrumental bed locked to scene cuts, same seed → same PCM. 48 kHz stereo float. No samples, no network.

### Inputs

```ts
type Mood = "calm" | "upbeat" | "tense" | "corporate" | "playful" | "cinematic";
type Scene = { startSec: number; endSec: number; energy: number }; // energy 0..1
type BedRequest = {
  durationSec: number;
  mood: Mood;
  seed: number;          // uint32
  scenes: Scene[];       // from the timeline; energy from agent or heuristics
  key?: string;          // default per mood
};
```

Scene energy heuristic if the agent does not set it: talking-head 0.28, title 0.40, b-roll 0.55, action/montage 0.85, end card 0.35.

### Timing

- `bpm` from mood table. `beat = 60 / bpm`. `bar = 4 * beat`.
- Quantize scene boundaries to the nearest beat, prefer bar lines if the snap is < 0.25 beat.
- Chord changes on bar lines. One chord per bar, except calm/cinematic: one chord per 2 bars.
- Last 2 bars: fade energy to 0 and low-pass the mix.

### Harmony (MIDI, C4 = 60)

Use these loops. Scale degrees in the mood’s key. Repeat until duration.

| Mood | BPM | Key | Progression (one slot = 1 bar unless noted) | Scale |
|---|---|---|---|---|
| calm | 76 | C | `I – vi – IV – V` (2 bars each) | major |
| upbeat | 118 | G | `I – V – vi – IV` | major |
| tense | 96 | A minor | `i – VI – III – VII` | natural minor |
| corporate | 108 | C | `I – IV – V – I` | major |
| playful | 126 | D | `I – IV – vi – V` | major |
| cinematic | 72 | D minor | `i – VI – iv – V` (2 bars each) | harmonic minor on V (raise 7th) |

Voicing: root in octave 2 for bass; chord tones in octave 3–4, drop the 5th if the pad is muddy. Add 9th on calm/cinematic (`Iadd9`, `vi7`). Seed picks inversion 0–2 and whether the 9th is present.

Frequency: `440 * 2 ** ((midi - 69) / 12)`.

### Instruments and synthesis

All envelopes in seconds. Mix in linear gain, then a gentle bus compressor.

**Pad (always).** Three saws, detune −7 / 0 / +7 cents. One-pole low-pass, cutoff `800 + 2200 * energy` Hz. ADSR 0.45 / 0.35 / 0.72 / 0.90. Gain **−16 dB**. Stereo: left −7 cents, right +7 cents.

**Bass.** Sine + 0.25 × 2nd harmonic. Low-pass 380 Hz. Pattern by mood:
- calm/cinematic: whole notes
- corporate: quarters on 1 and 3
- upbeat/playful: eighths, root / fifth / root / octave
- tense: eighth-note pulse on the root

ADSR 0.01 / 0.08 / 0.7 / 0.08. Gain **−10 dB**.

**Kick.** Sine, pitch `150 → 48` Hz exponential over 70 ms, amp decay 180 ms. Gain **−6 dB**. Mute if energy < 0.22.

**Snare / clap.** 180 Hz sine body 40 ms + band-passed noise (center 1.8 kHz, Q 0.7) decay 120 ms. Gain **−12 dB**. On beats 2 and 4 when energy ≥ 0.45.

**Hat.** High-passed noise (~7 kHz), closed decay 35 ms, open 160 ms. 8ths; open hat on the “and” of 4 when energy ≥ 0.7. Gain **−18 dB**. Mute if energy < 0.32.

**Pluck (Karplus-Strong).** Buffer length `round(sampleRate / freq)`. Fill with seeded noise, feedback 0.986, one-pole damp 0.4. Use for playful/upbeat ostinato: chord tones, 8th notes, octave 4. Gain **−14 dB**. Off when energy < 0.4.

**Keys (simple FM).** Carrier sine, modulator ratio 1.0, index `2.8 * exp(-t / 0.25)`, amp decay 0.6 s. Corporate and calm. Chord stabs on beat 1. Gain **−15 dB**.

**Lead (optional).** Pulse 25% duty, low-pass 2.4 kHz, slow vibrato 5 Hz ±8 cents. Only cinematic/upbeat when energy ≥ 0.72. Sparse: one note per bar, chord tone. Gain **−18 dB**. Never compete with speech; ducking happens later.

**Noise riser.** 1 bar before a scene whose energy jumps ≥ 0.25: high-passed noise, gain ramp −30 → −16 dB. Skip if the next scene is talking-head.

Seeded RNG: mulberry32. Use it for inversion, hat velocity ±1.5 dB, and KS noise. Do not use `Math.random()`.

### Energy curve

1. Build a per-beat energy array from scenes (step).
2. Smooth with a 1-bar moving average so cuts do not click.
3. Map energy to arrangement:
   - `< 0.32`: pad + bass
   - `0.32–0.45`: + kick + closed hat
   - `0.45–0.70`: + snare + pluck or keys
   - `> 0.70`: + open hat + lead, pad brighter
4. Talking-head scenes: force energy ≤ 0.40 and drop snare/lead so ducking has less to fight. BBC: avoid percussion spikes under speech.

### Mix and export

- Sum to stereo. Soft clip `tanh(1.2 * x) / tanh(1.2)`.
- Peak-normalize to **−3 dBFS**, then Picassio’s loudnorm on the full program (not on the bed alone).
- Bed under voice before duck: about **−22 LUFS** integrated so unducked gaps still feel present. **[unverified]** starting point; measure.
- Write WAV 48 kHz 16- or 24-bit. Optional FFmpeg: `highpass=f=40,lowpass=f=16000`.

### Implementation sketch

```ts
// 48_000 Hz, stereo Float32. Deterministic.
export function renderBed(req: BedRequest): { left: Float32Array; right: Float32Array } {
  const sr = 48000;
  const n = Math.ceil(req.durationSec * sr);
  const L = new Float32Array(n), R = new Float32Array(n);
  const rng = mulberry32(req.seed >>> 0);
  const spec = moodSpec(req.mood);
  const beats = buildBeatGrid(req.durationSec, spec.bpm);
  const energy = smoothEnergy(req.scenes, beats, spec.bpm);
  // for each bar: chord = progression[bar % len]
  // schedule pad/bass/drums/pluck into L/R with per-voice gain * arrangement(energy)
  // fade last 2 bars
  peakNormalize(L, R, dbToGain(-3));
  return { left: L, right: R };
}
```

One-pole low-pass: `y += a * (x - y)` with `a = 1 - exp(-2π fc / sr)`. Saw: `2 * (phase - floor(phase + 0.5))`. Keep a 5 ms fade on every note start/stop.

### What “decent” means here

This will sound like a clean stock bed, not a produced song. That is the point: predictable, license-free, CPU-cheap, cut-aware. If the user wants a sung track, call ElevenLabs Music with `force_instrumental` false and a composition plan whose section durations match scene lengths.

---

## Recommended numbers (Picassio defaults)

- Social / YouTube mix: **−14 LUFS**, **−1.0 dBTP**
- Podcast mix: **−16 LUFS**, **−1.0 dBTP**
- Duck: depth **15 dB** (range 12–18), `threshold=0.05`, `ratio=8`, `attack=10 ms`, `release=400 ms`, look-ahead **15 ms**
- Static bed under voice: **−20 dB** vs voice
- Dialogue splice: **12 ms**; music join: **400 ms**; end fade: **2.0 s**
- Silence cut: gaps **> 500 ms**, keep **180 ms**, threshold **−40 dBFS**
- Fillers: cut `um`/`uh` **≥ 280 ms**, leave **150 ms**, **12 ms** crossfade
- Denoise: DeepFilterNet on CPU, or `arnndn=m=std.rnnn:mix=0.8`, else `afftdn=nr=12:nf=-40`
- Generator: 48 kHz; tempos 72–126 BPM as in the mood table

## Not checked

Hands-on listening, Suno/Udio/ElevenLabs generation, Freesound commercial API pricing, per-file licenses inside `arnndn-models` other than `std.rnnn`, Openverse authenticated quotas after register, Pixabay full Content License PDF, ElevenLabs inpainting on a non-enterprise key.
