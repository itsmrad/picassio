# Deep style analysis for Picassio Style Profiles

Checked 27 Dec 2026. Research only; nothing was run against real creator videos. Confidence numbers below are design estimates unless a paper reports a benchmark. Unverified claims are marked **[unverified]**. This is not legal advice.

A Style Profile is a set of measured fields plus user overrides. Later edits read those fields as timeline, caption, color, transition, music, and voice parameters. Measurements run on files the creator uploaded or exported themselves.

---

## 1. Pipeline

1. Ingest a local file (upload, Google Takeout zip, Instagram “Export your information” zip, or Instagram Graph `media_url` when that field is present).
2. Probe with `ffprobe`. Extract audio to 16 kHz mono WAV.
3. Shot list: FFmpeg `scdet` first. Optional CPU shot model (TransNetV2 ONNX) when gradual transitions matter.
4. Per-shot and global stats: color, motion, aspect, loudness, silence, tempo.
5. Local ASR (faster-whisper) for pace, pauses, hook words, story beats.
6. OCR on sampled frames for captions, typography, branding text.
7. Vision/language model only for labels that pixels cannot name (font family, hook type, tone, composition class).
8. Merge across example videos. Apply user corrections. Score a new edit against the profile.

CPU-only in this note means FFmpeg, ffprobe, classical DSP, OCR, and small ONNX/CPU models. A hosted vision or language model is “AI” in the tables.

---

## 2. Shared measurement commands

Probe:

```bash
ffprobe -v error -select_streams v:0 \
  -show_entries stream=width,height,sample_aspect_ratio,display_aspect_ratio,r_frame_rate,avg_frame_rate,duration \
  -show_entries format=duration -of json input.mp4
```

Scene scores (hard cuts). `scdet` default threshold is 10; docs say good values are 8–14 ([FFmpeg scdet](https://ffmpeg.org/ffmpeg-filters.html#scdet)):

```bash
ffmpeg -i input.mp4 -vf "scdet=threshold=10,metadata=print:file=scdet.txt" -an -f null -
```

Color stats:

```bash
ffmpeg -i input.mp4 -vf "fps=2,signalstats,metadata=print:file=signalstats.txt" -an -f null -
```

Palette (5 colors):

```bash
ffmpeg -i input.mp4 -vf "fps=1,scale=320:-1,palettegen=max_colors=5:stats_mode=full" palette.png
```

Letterbox / crop:

```bash
ffmpeg -i input.mp4 -vf "cropdetect=limit=24:round=2:reset=0" -an -f null -
```

`cropdetect` is a GPL FFmpeg filter ([FFmpeg LICENSE](https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md)). Use it only in a GPL FFmpeg build, or replace it with a black-border scan in OpenCV.

Motion / complexity:

```bash
ffmpeg -i input.mp4 -vf "siti=print_summary=1" -an -f null -
```

Loudness ([FFmpeg ebur128](https://ffmpeg.org/ffmpeg-filters.html#ebur128), [EBU R 128](https://tech.ebu.ch/publications/r128/)):

```bash
ffmpeg -nostats -i input.mp4 -filter_complex ebur128=peak=true -f null -
```

Silence / pauses:

```bash
ffmpeg -i input.mp4 -af "silencedetect=noise=-35dB:d=0.25" -f null -
```

Extract audio:

```bash
ffmpeg -i input.mp4 -ac 1 -ar 16000 -vn audio.wav
```

Keyframes for models: one JPEG at the midpoint of each shot, plus frames at 0.0, 1.0, 2.0, and 3.0 s for the hook. Cap at 24 frames per video unless the shot count is higher; then keep the first 3 s plus every shot midpoint, max 40.

---

## 3. Characteristics

Each row: CPU method, model question, confidence, profile field, edit/generation parameter.

### 3.1 Editing rhythm

- **CPU:** From `scdet` cut times `t_i`, shot lengths `d_i = t_{i+1}-t_i`. Rhythm = cuts per minute `60 * n_cuts / duration`. Also store the coefficient of variation `std(d)/mean(d)`.
- **Model:** none required. Optional VLM on 8 shot midpoints: “Is this cut motivated by speech, action, or a graphic?”
- **Confidence:** high for hard-cut talking-head; medium for whip-pans and flash frames (false cuts).
- **Field:** `edit.cuts_per_min` float, cuts/min; `edit.shot_len_cv` float, unitless.
- **Controls:** target cut density when the editor splits clips; `max_shot_s` derived from the 75th percentile of `d_i`.

### 3.2 Average shot length and distribution over time

- **CPU:** `asl_s = mean(d_i)`. Histogram of `d_i` in bins `[0.25, 0.5, 1, 2, 4, 8, 16+]`. Time curve: mean ASL in windows `[0–3s]`, `[3–15s]`, then each remaining 15 s. Store 5-number summary (min, p25, median, p75, max).
- **Model:** none.
- **Confidence:** high if `scdet` F1 is high on that genre; **[unverified]** on short-form Reels until measured. PySceneDetect reports weaker gradual-transition recall than TransNetV2 on a small public harness ([shot-boundary-harness](https://github.com/ravi-movva/shot-boundary-harness)); that harness is one trailer, not a product benchmark.
- **Field:** `edit.asl_s` float, seconds; `edit.asl_hist` float[7], fraction; `edit.asl_over_time` array of `{t0, t1, asl_s}`.
- **Controls:** default clip duration; hook window uses `asl_over_time[0]`; body uses later windows.

### 3.3 Transition types

- **CPU:** Hard cut if `lavfi.scd.score` spikes and `YDIF` from `signalstats` jumps in one frame. Fade: `YAVG` falls toward 0 (or rises) over ≥4 frames with no cut spike. Dissolve: `YDIF` stays elevated for 6–20 frames and both neighboring shots remain visible in a blend check (mean abs diff to each neighbor). Wipe: horizontal or vertical `YDIF` gradient across the frame. Else `unknown`.
- **Model:** TransNetV2 (MIT, [GitHub](https://github.com/soCzech/TransNetV2), paper [arXiv:2008.04838](https://arxiv.org/abs/2008.04838)) or AutoShot (MIT, [GitHub](https://github.com/wentaozhu/AutoShot), [CVPRW 2023](https://openaccess.thecvf.com/content/CVPR2023W/NAS/html/Zhu_AutoShot_A_Short_Video_Dataset_and_State-of-the-Art_Shot_Boundary_Detection_CVPRW_2023_paper.html)) for gradual boundaries. Then VLM on the 3 frames around each non-cut boundary (before, mid, after): “Name the transition: cut, dissolve, fade, wipe, zoom, whip, or other.”
- **Confidence:** high for hard cuts with `scdet`; medium for fades; low for branded transition packs without a model.
- **Field:** `edit.transition_hist` map of enum → fraction; `edit.transition_dur_s` float, seconds.
- **Controls:** default `xfade` type and duration ([FFmpeg xfade](https://ffmpeg.org/ffmpeg-filters.html#xfade)); generation prompt suffix for transition style.

### 3.4 Color palette and grade

- **CPU:** From `signalstats`: median `YAVG`, `SATAVG`, `HUEAVG`, `UAVG`, `VAVG`, and contrast `YHIGH-YLOW`. From `palette.png`, read 5 RGB swatches, convert to CIELAB, store as the palette. Grade label heuristic: low sat + lifted blacks → `muted`; high sat → `vivid`; warm `HUEAVG` → `warm`; cool → `cool`. Distance later uses CIEDE2000 ([CIE 142-2001](https://doi.org/10.25039/tr.142.2001), [Luo et al. 2001](https://doi.org/10.1002/col.1049)).
- **Model:** VLM on 6 midpoints: “Describe the grade in one of: natural, warm film, cool teal-orange, high-contrast, pastel, black-and-white, other. Name the dominant colors.”
- **Confidence:** high for numeric palette and luma/sat; medium for named grade.
- **Field:** `color.palette_lab` float[5][3], CIELAB; `color.yavg` 0–255; `color.satavg` 0–181; `color.contrast` 0–255; `color.grade` enum.
- **Controls:** `eq` contrast/saturation, `colorbalance` / `colortemperature`, optional `lut3d`; generation prompt color words.

### 3.5 Typography

- **CPU:** OCR (PaddleOCR Apache-2.0, [GitHub](https://github.com/PaddlePaddle/PaddleOCR); Tesseract Apache-2.0 as fallback, [GitHub](https://github.com/tesseract-ocr/tesseract); EasyOCR Apache-2.0, [GitHub](https://github.com/JaidedAI/EasyOCR)) on 12 frames. For each text box: height / frame height, fill color (median of box pixels), stroke if a darker ring exists, case (upper/title/sentence). Font family is not reliably OCR-able.
- **Model:** VLM on 6 caption crops: “Is the type sans, serif, handwritten, or display? Weight: regular, bold, black? Any outline or shadow?”
- **Confidence:** medium for size/color/case; low for exact font without a VLM or a font classifier.
- **Field:** `type.family` enum; `type.weight` enum; `type.size_frac` float, fraction of frame height; `type.fill_hex` string; `type.stroke` bool; `type.case` enum.
- **Controls:** caption/text clip style; `drawtext`/`ass` font, size, color, outline ([FFmpeg drawtext](https://ffmpeg.org/ffmpeg-filters.html#drawtext)).

### 3.6 Caption placement and animation

- **CPU:** OCR boxes over time. Placement = median box center `(x/W, y/H)` and a 3×3 grid label. Animation: if the same string’s box `y` or opacity proxy (mean luma in box) changes across consecutive sampled frames, mark `fade`/`slide`/`pop`; if words appear one at a time vs a full line, mark `karaoke` vs `line`. Word timings from ASR align captions to speech.
- **Model:** VLM on 8 frames that contain text: “Where are the captions, and how do they enter: none, fade, pop, slide, word-by-word?”
- **Confidence:** medium for placement; low–medium for animation at 2 fps sampling. Raise sampling to 8 fps around caption onsets if animation matters.
- **Field:** `caption.anchor` enum `{tl,tc,tr,ml,mc,mr,bl,bc,br}`; `caption.y_frac` float; `caption.anim` enum; `caption.mode` enum `{none,line,karaoke}`.
- **Controls:** caption track position, ASS alignment, karaoke vs static; generation of burned-in text only if the profile says burned-in.

### 3.7 Composition / framing

- **CPU:** Face/person box with OpenCV (Apache-2.0, [license](https://opencv.org/license/)) Haar/DNN or a small CPU detector. Store median subject center and subject height / frame height (shot size proxy: >0.6 close, 0.3–0.6 medium, <0.3 wide). Headroom = top of subject box / H. Rule-of-thirds: distance of subject center to nearest third-line.
- **Model:** VLM on 8 midpoints: “Shot size: extreme close, close, medium, wide, or insert? Subject centered or off-center?”
- **Confidence:** medium with a face box; low for B-roll without a person.
- **Field:** `frame.shot_size` enum; `frame.subject_xy` float[2], 0–1; `frame.subject_h_frac` float; `frame.headroom` float.
- **Controls:** crop/reframe keyframes; generation camera framing words.

### 3.8 Camera movement

- **CPU:** Per shot, Farneback optical flow on 160-px-wide frames (OpenCV). Global translation `(dx, dy)`, scale change, and residual. Classify: static if median flow < 0.4 px/frame at that scale; pan/tilt if translation dominates; zoom if scale changes; handheld if residual is high. `siti` TI is a cheap motion energy backup. `vidstabdetect` writes per-frame transforms if FFmpeg was built with libvidstab ([FFmpeg vidstabdetect](https://ffmpeg.org/ffmpeg-filters.html#vidstabdetect)). libvidstab current master is LGPL-2.1-or-later; FFmpeg still gates it behind `--enable-gpl` ([vid.stab](https://github.com/georgmartius/vid.stab)).
- **Model:** VLM on 4 frames from the 4 highest-TI shots: “Camera move: static, pan, tilt, zoom, dolly, handheld, or gimbal?”
- **Confidence:** medium for static vs moving; low for dolly vs zoom.
- **Field:** `camera.move_hist` map enum → fraction; `camera.motion_energy` float, TI units.
- **Controls:** Ken Burns amount on stills; generation `camera_motion` parameter; whether to stabilize.

### 3.9 Animation patterns

- **CPU:** After OCR, track text-box count and area over time. Motion-graphics proxy: shots where `SATAVG` is high, SI is high, and no face is found. Zoom-punch: scale spike within 8 frames after a cut.
- **Model:** VLM on 8 frames: “Any motion graphics, kinetic type, stickers, or zoom punches? List them.”
- **Confidence:** low–medium. Treat as hints.
- **Field:** `anim.patterns` string[]; `anim.zoom_punch_rate` float, events/min; `anim.kinetic_type` bool.
- **Controls:** enable zoom-punch on cuts; kinetic caption preset; overlay template.

### 3.10 Hook structure in the first 3 seconds

- **CPU:** In `[0, 3]`: cut count, first speech onset (ASR), first caption onset (OCR), face present in frame 0, loudness jump vs the next 3 s (`ebur128` short-term). Pattern flags: `cold_open_speech`, `text_hook`, `visual_cut_burst` (≥2 cuts), `silent_visual`.
- **Model:** VLM+transcript on frames at 0, 1, 2, 3 s plus the first 3 s of transcript: “What is the hook: question, bold claim, visual shock, pattern interrupt, story tease, or other? Quote the on-screen text.”
- **Confidence:** high for the measurable flags; medium for the named hook type.
- **Field:** `hook.type` enum; `hook.cuts_in_3s` int; `hook.speech_onset_s` float, seconds; `hook.text` string; `hook.flags` string[].
- **Controls:** first-3s edit recipe: force a cut or caption by `speech_onset_s`; generation prompt for the opening shot.

### 3.11 Story structure

- **CPU:** Transcript only. Split on pauses >0.6 s and on shot clusters. Beat times as fractions of duration. CTA heuristic: last 15% contains “subscribe”, “follow”, “link”, “comment”, or a URL (regex).
- **Model:** LLM on the full transcript plus 8 shot descriptions: “Label beats with start/end seconds: hook, setup, conflict or steps, payoff, CTA. One sentence each.”
- **Confidence:** medium with a clean transcript; low for music-only videos.
- **Field:** `story.beats` array of `{label, t0, t1}`; `story.has_cta` bool; `story.cta_t` float, seconds.
- **Controls:** chapter markers; keep CTA in the last 15%; generation outline.

### 3.12 Tone

- **CPU:** Weak proxies only: speaking rate, pitch variance, music energy, caption punctuation (`!` rate), ASL. Do not ship a tone label from proxies alone.
- **Model:** LLM on transcript + 6 frame captions: “Tone: educational, hype, calm, comedic, cinematic, sales, or other. Formality 1–5. Energy 1–5.”
- **Confidence:** medium.
- **Field:** `tone.label` enum; `tone.formality` int 1–5; `tone.energy` int 1–5.
- **Controls:** rewrite prompt; music energy target; caption punctuation style.

### 3.13 Voice pitch / energy

- **CPU:** On voiced frames, F0 with Praat via Parselmouth (GPL-3.0, [Praat license](https://praat.org/manual/License.html), [Parselmouth](https://pypi.org/project/praat-parselmouth/)). Store median F0 (Hz), F0 IQR, and voiced RMS. Energy also from `ebur128` short-term loudness on speech-only regions (needs a vocal stem or VAD). GPL copyleft applies if Picassio distributes Parselmouth; server-only use is a separate legal question **[unverified as legal advice]**. Prefer a permissively licensed F0 tracker if distribution matters; none was license-checked here besides Parselmouth.
- **Model:** optional audio LLM: “Pitch: low/mid/high. Energy: calm/medium/high.” Use only to label, not to replace F0.
- **Confidence:** high for F0 median on clean speech; medium with music under the voice.
- **Field:** `voice.f0_hz` float, Hz; `voice.f0_iqr_hz` float, Hz; `voice.energy_lufs` float, LUFS.
- **Controls:** TTS voice pick and style; pitch/energy sliders; do not clone a voice unless the user asked.

### 3.14 Speaking pace

- **CPU:** From ASR word timestamps: words per minute = `n_words / speech_duration_min`, excluding silences >0.4 s. Also syllables/sec if a syllabifier is added; WPM is enough for v1.
- **Model:** none, given a transcript. ASR itself is a CPU model (faster-whisper, MIT, [GitHub](https://github.com/SYSTRAN/faster-whisper); Whisper weights MIT, [GitHub](https://github.com/openai/whisper); CTranslate2 MIT, [GitHub](https://github.com/OpenNMT/CTranslate2)).
- **Confidence:** high on clear speech; medium with heavy music or crosstalk.
- **Field:** `voice.wpm` float, words/min.
- **Controls:** TTS speed; silence-trim aggressiveness; caption line length.

### 3.15 Pauses

- **CPU:** `silencedetect=noise=-35dB:d=0.25` plus ASR gaps between words. Store median pause, p90 pause, and pause rate per minute. Drop leading/trailing silence from the stats.
- **Model:** none.
- **Confidence:** high on dry voice; medium when music fills the gaps (use ASR gaps, not energy silence).
- **Field:** `voice.pause_median_s` float, seconds; `voice.pause_p90_s` float, seconds; `voice.pauses_per_min` float.
- **Controls:** jump-cut threshold; TTS pause tags; keep or remove breaths.

### 3.16 Music tempo / energy

- **CPU:** librosa `beat_track` (ISC, [docs](https://librosa.org/doc/latest/api/generated/librosa.beat.beat_track.html), Ellis 2007). Tempo BPM, beat times, onset strength mean as energy. If speech is loud, run beat tracking on a high-passed residual or on non-speech regions. Demucs code is MIT, but official pretrained weights are **not** MIT and are research-only per the maintainer ([issue 327](https://github.com/facebookresearch/demucs/issues/327)); do not ship those weights in a commercial product without a cleared model.
- **Model:** optional: “Genre and energy of the bed music.” Do not identify copyrighted tracks for reuse.
- **Confidence:** medium on music-forward audio; low under dense speech without separation.
- **Field:** `music.bpm` float, BPM; `music.energy` float, onset units; `music.present` bool.
- **Controls:** music generation BPM and energy; cut-on-beat snap; ducking.

### 3.17 Music-to-voice level

- **CPU:** Integrated loudness of the mix (`ebur128`). Without stems: in speech regions vs non-speech regions, compare short-term LUFS; `delta_lu = L_speech - L_nonspeech` is a coarse voice-over-bed measure. With a legal vocal/accompaniment split, measure each stem’s integrated LUFS and store `voice_minus_music_lu`.
- **Model:** none required.
- **Confidence:** medium without stems; high with stems.
- **Field:** `mix.voice_minus_music_lu` float, LU; `mix.integrated_lufs` float, LUFS; `mix.lra` float, LU.
- **Controls:** music gain; sidechain duck amount ([FFmpeg sidechaincompress](https://ffmpeg.org/ffmpeg-filters.html#sidechaincompress)); export loudness target. Online video often sits nearer −14 to −16 LUFS than EBU’s −23; the FFmpeg ebur128 docs mention −16 LUFS for podcasts/platforms. Match the creator’s measured integrated loudness, not a broadcast default.

### 3.18 Sound design

- **CPU:** Count non-speech, non-silence transients: onset peaks outside ASR word windows and outside beat grid. Whoosh proxy: broadband noise burst 150–400 ms at cuts. Store SFX rate per minute and fraction of cuts that have a coincident onset within 80 ms.
- **Model:** audio event model or LLM on a caption of the audio: “List sound effects: whoosh, hit, riser, click, ambience, none.”
- **Confidence:** low–medium without a dedicated SFX detector.
- **Field:** `sfx.rate_per_min` float; `sfx.cut_sync_frac` float 0–1; `sfx.types` string[].
- **Controls:** whether to add whooshes on cuts; SFX generation prompts.

### 3.19 Branding

- **CPU:** OCR strings that repeat across ≥50% of sampled frames or sit in a corner for >30% of duration. Logo proxy: a small high-contrast corner region whose pixels stay similar across shots (normalized cross-correlation). Store corner and persistence.
- **Model:** VLM on 6 frames: “Any logo, watermark, handle, or end card? Where?”
- **Confidence:** medium for persistent corner marks; low for subtle logos.
- **Field:** `brand.marks` array of `{text_or_logo, corner, persist_frac}`; `brand.end_card` bool.
- **Controls:** overlay the user’s own logo asset at the measured corner; never copy a third-party mark.

### 3.20 Aspect ratio

- **CPU:** `ffprobe` `display_aspect_ratio` and `width/height`. Also `cropdetect` active picture. Snap to `{9:16, 1:1, 4:5, 16:9, other}`.
- **Model:** none.
- **Confidence:** high.
- **Field:** `format.aspect` string; `format.width` int px; `format.height` int px; `format.letterbox` bool.
- **Controls:** project canvas; export size; generation aspect.

### 3.21 Recurring elements

- **CPU:** Cluster OCR strings and corner logos across videos. Recurring B-roll proxy: shot midpoints whose 64-d color histogram cosine similarity >0.9 across videos. Intro/outro: first and last 2 s palette + OCR match across examples.
- **Model:** VLM on intro and outro frames from each example: “Same intro card, same outro, same lower-third, same location?”
- **Confidence:** medium for text/logo repeats; low for location repeats.
- **Field:** `recur.elements` array of `{kind, key, support_frac}`; `recur.intro` bool; `recur.outro` bool.
- **Controls:** auto-insert intro/outro templates the user owns; lower-third preset.

---

## 4. Merge several example videos

Analyze each video independently. Merge with robust statistics so one outlier vlog does not set the profile.

- **Numeric fields** (`asl_s`, `wpm`, `f0_hz`, `bpm`, `yavg`, …): median across videos. Also store MAD. Drop a video for that field if `|x - median| > 3 * 1.4826 * MAD` and at least 3 videos remain.
- **Histograms and maps** (`asl_hist`, `transition_hist`, `move_hist`): average the per-video distributions, weighted by video duration.
- **Palettes:** pool all swatches, k-means or median-cut to 5, then order by population.
- **Enums** (`tone.label`, `hook.type`, `caption.anchor`): majority vote; ties go to the most recent video; store `support_frac`.
- **Time curves** (`asl_over_time`): resample each video to 10 bins of normalized time, then median per bin.
- **Booleans:** true if support ≥ 0.5.
- **Minimum examples:** 1 video can seed a profile; mark `confidence` low until 3 videos agree (MAD small, vote ≥ 2/3).

Per-field merge confidence: `high` if ≥3 videos and relative MAD < 0.15 (or vote ≥ 2/3); else `medium` or `low`.

---

## 5. User corrections override measurements

Store three layers per field: `measured`, `user`, `effective`.

```
effective = user if user is set else measured
```

- A correction writes `user` and `locked=true`. Later re-analysis updates `measured` only.
- “Reset to measured” clears `user`.
- Range fields the user edits as a target (for example ASL 1.2 s) replace the median; keep the measured histogram for the UI.
- If the user locks `format.aspect`, generation and export use that canvas even when examples differ.
- Log who changed the field and when. Do not silently blend user and measured values.

---

## 6. Match score for a new edit

Re-run the same measurements on the new edit. Per field, a distance in `[0, 1]` (0 = match):

| Field type | Distance |
|---|---|
| Numeric | `min(1, abs(x - p) / s)` with `s` = max(profile MAD, field floor). Floors: ASL 0.4 s, WPM 20, F0 15 Hz, BPM 8, LU 2, YAVG 12. |
| Histogram / map | `0.5 * L1(h, p)` (total variation). |
| Palette | mean CIEDE2000 of each profile swatch to the nearest edit swatch, divided by 20, clipped to 1. |
| Enum | 0 if equal, else 1. |
| Boolean | 0 if equal, else 1. |
| Time curve | mean of per-bin numeric distances. |

Overall score:

```
match = 1 - sum(w_f * d_f) / sum(w_f)
```

Default weights: pacing and ASL 1.5; captions and aspect 1.3; color, transitions, mix 1.0; tone, story, hook 0.8; branding 0.6. Locked user fields keep weight; unlocked low-confidence fields get half weight.

Report `match` and the five worst fields. A field with `d_f > 0.35` is a suggested fix (“ASL 2.8 s vs profile 1.4 s”).

---

## 7. Importing a creator’s own videos

### 7.1 YouTube

**Allowed for the creator (human, official product features):**

- YouTube Studio: download MP4 of videos **you uploaded**, 720p or 360p depending on size. Blocked if removed, struck, using a preapproved audio track, or already downloaded 5 times in 24 h. You cannot download other users’ videos. [Download videos you've uploaded](https://support.google.com/youtube/answer/56100).
- Google Takeout includes YouTube videos for transfer or records. Brand Accounts may require switching accounts. [Download your Google data](https://support.google.com/accounts/answer/3024190).
- YouTube Data API: metadata (`videos.list`), and `captions.download` for tracks you can edit (OAuth `youtube.force-ssl` or `youtubepartner`). Captions are text, not the audiovisual file. [captions.download](https://developers.google.com/youtube/data/reference/rest/v3/captions/download).

**Prohibited for Picassio as an API client:**

- YouTube API Services Developer Policies III.E.1: clients must not “download, import, backup, cache, or store copies of YouTube audiovisual content without YouTube's prior written approval.” [Developer Policies](https://developers.google.com/youtube/terms/developer-policies) (updated 6 Nov 2026).
- Scraping YouTube is prohibited (same Policies, scraping section).
- Using any technology other than YouTube API Services to access YouTube audiovisual content is prohibited (Policies III.I).
- YouTube Terms: no download except as the Service permits or with prior written permission. [YouTube Terms](https://www.youtube.com/t/terms).
- `videos.list` returns no media file URL. There is no official API download of the video bytes.

**Product rule:** do not pull YouTube video files through the API, yt-dlp, or scraping, even for the owner’s own channel. Ask the user to upload the file, a Studio download, or a Takeout archive. Listing titles via OAuth is a separate metadata use and still needs API compliance.

A Nov 2026 YouTube API issue reply restated the download/import ban and refused a public exception ([Issue Tracker 585232404](https://issuetracker.google.com/issues/585232404)). That ticket is not the policy text; the Policies page is.

### 7.2 Instagram

**Allowed:**

- User export: Accounts Center → Your information and permissions → Export your information. Official help: [Review and export a copy of your Instagram information](https://help.instagram.com/181231772500920). Export can take up to 30 days; download window 4 days.
- Transfer posts/stories to another service, with limits (not videos you did not upload). [Transfer your information](https://help.instagram.com/718037346760762).
- Instagram Graph / Instagram API, professional accounts only: `GET /<IG_MEDIA_ID>?fields=media_url,...` or `GET /<IG_USER_ID>/media`. `media_url` is “The URL for the media.” [IG Media](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media). Permissions: `instagram_basic` or `instagram_business_basic` depending on login type. App Review for public users.

**Limits on `media_url` (changelog 30 Jul 2026, applies to all versions):** the field is omitted if the video has copyrighted or licensed audio, including Instagram library audio, even when the app user owns the media. Reel download-off settings affect reads of *other* users’ media, not `GET /<IG_USER_ID>/media` or `GET /<IG_MEDIA_ID>` of your own media. Treat `media_url` as optional; fall back to user upload. [Changelog](https://developers.facebook.com/documentation/instagram-platform/changelog). `/media` returns at most 10K recent items. [IG User Media](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media).

**Prohibited:**

- Instagram Terms: no accessing or collecting information in an automated way without express permission, logged-in or not. [Instagram Terms of Use](https://help.instagram.com/581066165581870/).
- Meta: Platform APIs are the only allowable programmatic access without prior written permission. Scraping instagram.com is disallowed. [Automated Data Collection](https://developers.facebook.com/documentation/development/terms-and-policies/automated-data-collection).
- Personal (non-professional) accounts are not readable via this API.
- Meta Platform Terms: process Platform Data only for permitted purposes; delete when no longer needed or when the user asks. [Platform Terms](https://developers.facebook.com/terms/dfc_platform_terms/) (updated 3 Feb 2026).
- Licensed Instagram music is for personal, non-commercial use; commercial use needs appropriate licenses. [Music Guidelines](https://www.facebook.com/legal/music_guidelines), [licensed library help](https://help.instagram.com/402084904469945/). Importing a Reel to *study style* is not a license to reuse that music in a new Picassio export.

**`media_url` expiry:** official docs do not publish a lifetime. Third-party reports say the CDN URL is signed and the `oe` query param is a hex expiry **[unverified against Meta docs]**. Fetch the bytes immediately; do not store the URL as a long-lived asset pointer.

**Product rule:** OAuth + `media_url` when present, else user upload or Instagram export. No scraping. No personal-account Graph reads. Persist the file under Picassio’s own storage with user consent, then delete on request.

---

## 8. Tools and papers

| Tool / paper | Role | License |
|---|---|---|
| [FFmpeg](https://ffmpeg.org/legal.html) | Decode, scdet, signalstats, ebur128, silencedetect, palettegen, siti | LGPL-2.1+ default; GPL if `--enable-gpl` or GPL filters (`cropdetect`, `eq`, …) |
| [ffprobe](https://ffmpeg.org/ffprobe.html) | Aspect, duration, fps | same as FFmpeg |
| [PySceneDetect](https://github.com/Breakthrough/PySceneDetect) | CPU cut detection | BSD-3-Clause |
| [TransNetV2](https://github.com/soCzech/TransNetV2) | Shot boundaries, gradual | MIT; paper [arXiv:2008.04838](https://arxiv.org/abs/2008.04838) |
| [AutoShot](https://github.com/wentaozhu/AutoShot) | Short-video SBD | MIT; [CVPRW 2023](https://openaccess.thecvf.com/content/CVPR2023W/NAS/html/Zhu_AutoShot_A_Short_Video_Dataset_and_State-of-the-Art_Shot_Boundary_Detection_CVPRW_2023_paper.html) |
| [OpenCV](https://opencv.org/license/) | Flow, histograms, boxes | Apache-2.0 (≥4.5) |
| [librosa](https://github.com/librosa/librosa) | Tempo, onsets | ISC |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | CPU ASR | MIT |
| [openai/whisper](https://github.com/openai/whisper) | ASR weights | MIT |
| [CTranslate2](https://github.com/OpenNMT/CTranslate2) | Whisper runtime | MIT |
| [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | Captions / branding OCR | Apache-2.0 |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | OCR fallback | Apache-2.0 |
| [EasyOCR](https://github.com/JaidedAI/EasyOCR) | OCR alternative | Apache-2.0 |
| [Praat](https://praat.org/manual/License.html) / [Parselmouth](https://github.com/YannickJadoul/Parselmouth) | F0 | GPL-3.0-or-later |
| [NumPy](https://github.com/numpy/numpy) | Stats | BSD-3-Clause |
| [scikit-learn](https://github.com/scikit-learn/scikit-learn) | k-means palette, clustering | BSD-3-Clause |
| [vid.stab](https://github.com/georgmartius/vid.stab) | Camera transforms | LGPL-2.1+ on current master; ≤1.1.2 GPL |
| [Demucs](https://github.com/facebookresearch/demucs) | Stem split | Code MIT; **weights not MIT / research-only** |
| [EBU R 128](https://tech.ebu.ch/publications/r128/) | Loudness | Recommendation, not software |
| [ITU-T P.910](https://www.itu.int/rec/T-REC-P.910) | SI/TI | Recommendation |
| CIEDE2000 | Palette distance | CIE 142-2001 |

Avoid aubio (GPL-3.0, [GitHub](https://github.com/aubio/aubio)) and Essentia (AGPL-3.0) unless Picassio accepts copyleft.

---

## 9. What drives edits without a model

Hard measurements that can set timeline parameters with no vision/language model: aspect ratio, duration, fps, cut list, ASL and ASL-over-time, cuts/min, fade/dissolve heuristics, luma/sat/hue/contrast, 5-color palette, letterbox, SI/TI, optical-flow move class, integrated loudness and LRA, silence pauses, WPM and pause stats from ASR timestamps, F0 from Praat, BPM from librosa, coarse music-to-voice LUFS delta, OCR caption boxes and placement, recurring OCR strings.

Needs a vision or language model: named transition packs, font family, caption animation class, shot-size labels on B-roll, named camera moves, hook type, story beats, tone, SFX type names, logo identity, recurring locations.

Needs a CPU neural model but not a hosted LLM: shot boundaries (TransNetV2), ASR (faster-whisper), OCR (PaddleOCR).

---

## 10. Open checks

- Measure `scdet` vs TransNetV2 on 20 real creator Shorts/Reels before trusting ASL.
- Confirm Takeout video resolution and whether Shorts are included; YouTube Help states 720p or 360p for Studio downloads. Takeout file quality was not re-read on the Takeout UI **[unverified]**.
- Confirm whether a Picassio server may store Instagram `media_url` bytes after download under Platform Terms retention rules; the Terms require deletion when no longer needed, not a ban on temporary processing for the user-facing feature **[interpretation, unverified by counsel]**.
- Pick a non-GPL F0 method if Picassio will distribute the analyzer.
- Do not adopt Demucs official weights for production.
