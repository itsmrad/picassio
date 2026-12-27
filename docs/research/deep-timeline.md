# Deep timeline research (web NLE)

Checked 27 Dec 2026. Source clones lived under `/home/ubuntu/.cache/picassio/research/timeline/` and were read as data (not installed or run). OpenCut rewrite ([OpenCut-app/OpenCut](https://github.com/OpenCut-app/OpenCut), MIT) has no working timeline; the editor to study is archived [opencut-classic `cf5e79e`](https://github.com/OpenCut-app/opencut-classic). Diffusion Studio Core v4 public tree [`4e784a7`](https://github.com/diffusionstudio/core) is a playground that depends on published `@diffusionstudio/core`; engine internals were not in that checkout.

Picassio is a React 19 + TypeScript web editor. Recommendations below are original; cited modules are for study or licensed reuse, not copy-paste of restricted trees.

---

## Licenses and what to adapt

| Project | License | Adapt? |
| --- | --- | --- |
| [opencut-classic](https://github.com/OpenCut-app/opencut-classic) | MIT | Yes: integer time, snap sources, playhead DOM updates, waveform summary |
| [omniclip](https://github.com/omni-media/omniclip) `cbe581a` | MIT | Ideas only: placement proposal, frame rounding. Pixi + HTMLVideo path is a fallback, not the architecture |
| [FreeCut](https://github.com/walterlow/freecut) `5ceeeb3` | MIT | Yes: snap binary search, zoom anchor, insert/overwrite, cull/hysteresis, filmstrip tiles, audio Clock |
| [OpenReel](https://github.com/Augani/openreel-video) | MIT | Yes: `zoomAtPoint`, 10 px snap, AudioContext master clock |
| [twick](https://github.com/ncounterspecialist/twick) `3044c23` | SUL 1.0 | Read only. Do not copy. Seconds `s`/`e` model is too coarse |
| [designcombo / OpenVideo](https://github.com/designcombo/react-video-editor) `9a8c529` | Custom OpenVideo | Read only. Microsecond `from`/`to` is usable as an idea |
| [dnd-kit](https://github.com/clauderic/dnd-kit) `5fb553a` | MIT | Use as a library for media-bin → timeline drops. Clip move/trim stays custom |
| [wavesurfer.js](https://github.com/katspaugh/wavesurfer.js) `9dc34e7` | BSD-3-Clause | Do not embed. Peak downsample + 8000 px canvas cap are the lessons |
| [peaks.js](https://github.com/bbc/peaks.js) `15af158` | LGPL-3.0 | Do not copy. Viewport-sized canvas redraw is the lesson |
| [Mediabunny](https://github.com/Vanilagy/mediabunny) `b984163` | MPL-2.0 | Use as a dependency for demux, decode, `CanvasSink` thumbs |
| [react-timeline-editor](https://github.com/xzdarcy/react-timeline-editor) `47d9352` | MIT | Animation editor, not an NLE. 8 px adsorption is a useful constant |
| [Diffusion Studio Core](https://github.com/diffusionstudio/core) | MPL-2.0 + watermark unless licensed | Do not take a runtime dependency for Picassio preview |

Small modules worth adapting (MIT unless noted): FreeCut `timeline-snap-utils.ts`, `zoom-anchor.ts`, `use-visible-items.ts`, `source-edit-actions.ts`, `Clock.ts`; OpenCut `timeline/snapping/*`, `playhead-controller.ts`, `rust/crates/time`; OpenReel `editing/timeline-view.ts`, `playback/master-timeline-clock.ts`; Mediabunny `CanvasSink` (MPL, depend don't vendor).

---

## 1. Time, tracks, clips

**What they do**

- OpenCut: `MediaTime` is `i64` ticks, `TICKS_PER_SECOND = 120_000` ([media_time.rs](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/rust/crates/time/src/media_time.rs)). Frame rates are rationals; NTSC 29.97 is 4004 ticks/frame. Scene is `{ overlay, main, audio }` ([types.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/types.ts)). Clip fields: `startTime`, `duration`, `trimStart`, `trimEnd`.
- FreeCut: integer **project frames**. Clip: `from`, `durationInFrames`, `trimStart`/`trimEnd`, `sourceFps` ([timeline.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/types/timeline.ts)). Docs: [freecut.net/docs/concepts](https://www.freecut.net/docs/concepts).
- OpenReel: float seconds `startTime`, `duration`, `inPoint`, `outPoint` ([timeline.ts](https://github.com/Augani/openreel-video/blob/main/packages/core/src/types/timeline.ts)). Tracks typed video/audio/image/text/graphics.
- Omniclip: `timecode` + `timebase` fps; effect `start`/`end`/`start_at_position` ([types.ts](https://github.com/omni-media/omniclip/blob/cbe581a/s/context/types.ts)).
- Twick: seconds `s`/`e` on elements ([types.ts](https://github.com/ncounterspecialist/twick/blob/3044c23/packages/timeline/src/types.ts)).
- Designcombo: microseconds `display.from`/`to` ([timeline.ts](https://github.com/designcombo/react-video-editor/blob/9a8c529/src/types/timeline.ts)).
- react-timeline-editor: float `start`/`end` seconds; `scale` + `scaleWidth` ([timeline.ts](https://github.com/xzdarcy/react-timeline-editor/blob/47d9352/packages/timeline/src/interface/timeline.ts)).
- Diffusion Studio (docs): Composition → Tracks → Clips; default 30 fps; `range` in seconds ([wiki](https://github.com/diffusionstudio/core/wiki), [README](https://github.com/diffusionstudio/core)).

**Picassio:** store integer ticks at 120_000/s (OpenCut). UI and agent commands speak frames at the project fps rational. Keep an ordered `Track[]` with `kind`, not OpenCut's single main track.

```ts
const TPS = 120_000;
type Ticks = number; // integer
type Clip = {
  id: string; trackId: string;
  start: Ticks; duration: Ticks;      // timeline window
  sourceIn: Ticks; sourceOut: Ticks;  // media window
  rate: number;                      // 1 = normal
};
// frame n at fps num/den starts at n * TPS * den / num ticks
```

Constants: `TPS=120000`; default fps `{num:30,den:1}`; reject rates whose ticks/frame are not integers.

---

## 2. Drag, trim, snap

**Candidates.** OpenCut: element start/end, playhead, bookmark, keyframe ([types.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/snapping/types.ts), [element-snap-source.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/element-snap-source.ts)). FreeCut: visible-track item edges, transition midpoints, grid, playhead, markers; exclude dragged ids ([timeline-snap-utils.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/utils/timeline-snap-utils.ts)). OpenReel: grid, same-track clip start/end, playhead ([clip-manager.ts](https://github.com/Augani/openreel-video/blob/main/packages/core/src/timeline/clip-manager.ts)). Twick: nearest target in a seconds threshold ([snap.ts](https://github.com/ncounterspecialist/twick/blob/3044c23/packages/timeline/src/utils/snap.ts)).

**Pixel threshold.** OpenCut 10 px, converted with `BASE_TIMELINE_PIXELS_PER_SECOND = 50` ([threshold.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/snapping/threshold.ts), [scale.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/scale.ts)). FreeCut 8 px at 1x, adaptive `8/sqrt(zoom)`, min 1 frame ([constants.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/constants.ts)). OpenReel 10 px. react-timeline-editor adsorption 8 px. Twick default 0.1 s (zoom-blind). dnd-kit `SnapModifier` is a pixel grid, not magnetic edges ([modifiers](https://dndkit.com/react/guides/modifiers/)).

**Hysteresis.** Timeline snap in these editors is mostly enter-threshold only. FreeCut canvas snap uses sticky exit ([canvas-snap-utils.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/preview/utils/canvas-snap-utils.ts)). FreeCut cull uses 800 px hysteresis, which is a different problem ([use-visible-items.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/hooks/use-visible-items.ts)).

**Search.** FreeCut sorts targets once per gesture and binary-searches; comments cite 30k clips ([timeline-snap-utils.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/utils/timeline-snap-utils.ts)). OpenCut linear-scans.

**Picassio:** magnetic snap on clip in/out, playhead, markers, in/out points; grid only when zoomed in. Enter 8 px, exit 12 px. Alt disables snap. Build targets at pointer-down.

```ts
const ENTER_PX = 8, EXIT_PX = 12;
function snap(t, targets, pps, sticky) {
  const px = sticky ? EXIT_PX : ENTER_PX;
  const maxDt = (px / pps) * TPS;
  const hit = nearestBinary(targets, t, maxDt); // exclude dragged ids
  return hit ?? t;
}
```

Drag start after 3 px (FreeCut `DRAG_THRESHOLD_PIXELS`). Trim: move one edge, clamp to source handles and 1-frame min duration. Custom pointer handlers, not dnd-kit, for clip move/trim.

---

## 3. Insert vs overwrite vs ripple

- FreeCut insert: split straddling clip, shift items with `from >= insertFrame` by duration, then add ([source-edit-actions.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/stores/actions/source-edit-actions.ts) `performInsertEdit`). Overwrite: split/trim/delete overlap, duration unchanged (`performOverwriteEdit`). Ripple delete shifts later clips on the same track and linked companions ([item-actions.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/stores/actions/item-actions.ts)).
- OpenCut: drop calls `insertElement`; ripple is a toggle, default off ([timeline-store.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/timeline-store.ts), [ripple/shift.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/ripple/shift.ts)).
- Omniclip: gap shrink or push-forward on overlap ([effect-placement-proposal.ts](https://github.com/omni-media/omniclip/blob/cbe581a/s/context/controllers/timeline/parts/effect-placement-proposal.ts)).
- OpenReel: `findNonOverlappingPosition` nudges; ripple delete exists in product copy.

**Picassio default:** overwrite on timeline drop and paste (duration stable). Insert is explicit (`,` / source monitor). Ripple delete is `Shift+Delete`. Drag-move does not auto-push neighbors.

```ts
function overwrite(track, start, dur, clip) {
  for (const c of overlapping(track, start, start+dur)) trimOrSplitOrDelete(c, start, start+dur);
  place(clip, start);
}
function insert(track, start, dur, clip) {
  splitAt(track, start);
  for (const c of track.clips) if (c.start >= start) c.start += dur;
  place(clip, start);
}
```

---

## 4. Multi-select

OpenCut keeps `selectedElements: ElementRef[]` and marquee hit-testing ([selection-manager.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/core/managers/selection-manager.ts)). FreeCut: marquee geometry, linked A/V groups, density marquee preview ([timeline-marquee-geometry.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/utils/timeline-marquee-geometry.ts)). Group move uses one delta; snap excludes the whole selection.

**Picassio:** `Set<clipId>`. Click replaces; Shift/Cmd toggles; marquee on empty track. Linked video+audio select together unless Alt. Group drag applies one snapped delta.

```ts
onClipPointerDown(id, e) {
  if (e.shiftKey || e.metaKey) toggle(selection, id);
  else if (!selection.has(id)) selection = new Set([id]);
}
```

---

## 5. Zoom around pointer or playhead

FreeCut: cursor or playhead anchor, then `scrollLeft = anchorTime * pps - anchorScreenX` ([zoom-anchor.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/utils/zoom-anchor.ts)). 100 px/s at 100% zoom; zoom 0.01–2. OpenReel: `zoomAtPoint` keeps time under pointer; UI zoom 10–500 px/s, default 30 ([timeline-view.ts](https://github.com/Augani/openreel-video/blob/main/packages/core/src/editing/timeline-view.ts), [timeline-store.ts](https://github.com/Augani/openreel-video/blob/main/apps/web/src/stores/timeline-store.ts)). OpenCut: wheel zoom; playhead-anchor when slider ≥ 0.15 ([zoom-controller.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/controllers/zoom-controller.ts), [interaction.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/components/interaction.ts)); max zoom 100 × 50 px/s. Designcombo: ctrl/meta wheel, zoom 0.15–3.5, no pointer anchor in the hook ([use-timeline-zoom.ts](https://github.com/designcombo/react-video-editor/blob/9a8c529/src/hooks/use-timeline-zoom.ts)). react-timeline-editor has no built-in wheel zoom ([issue 72](https://github.com/xzdarcy/react-timeline-editor/issues/72)).

**Picassio:** ctrl/meta+wheel zooms around pointer; `=`/`-` zoom around playhead if playhead is on screen, else viewport center.

```ts
function zoomAt(pps, scrollX, pointerX, factor) {
  const next = clamp(pps * factor, 8, 800); // px per second
  const t = (pointerX + scrollX) / pps;
  return { pps: next, scrollX: Math.max(0, t * next - pointerX) };
}
```

Constants: `PPS_MIN=8`, `PPS_DEFAULT=50`, `PPS_MAX=800`, wheel factor `1.12`.

---

## 6. Virtualization

FreeCut mounts clips in `[visible ± cullBuffer]`. Default cull 2000 px; dense tracks (≥80 items) use 600 px; compact if clip width &lt; 36 px; overview buckets cap 1024/track. Remount skipped unless range moves ≥ min(800, 0.4×cull) px ([timeline-dom-density.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/utils/timeline-dom-density.ts), [use-visible-items.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/hooks/use-visible-items.ts)). Range index: [timeline-item-range-index.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/utils/timeline-item-range-index.ts). Other editors mostly render all clip DOM nodes.

**Picassio:** per-track interval tree; mount visible + overscan; dense overview when width &lt; 36 px.

```ts
const CULL_PX = 1200, DENSE_CULL_PX = 400, HYST_PX = 400, DENSE_N = 80;
visible = tracks.flatMap(t => t.index.query(viewStart - cull, viewEnd + cull));
```

---

## 7. Waveform and thumbnail strip

- FreeCut filmstrip: worker extract ~1 fps, 40–72 target frames, JPEG, 500 MB memory target, idle evict 15 s ([filmstrip-cache-config.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/services/filmstrip-cache-config.ts)). Canvas tiles `TILE_WIDTH = 1000`, DPR cap 2, paint only visible tiles ([tiled-canvas.tsx](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/components/clip-filmstrip/tiled-canvas.tsx), [visible-filmstrip-canvas.tsx](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/components/clip-filmstrip/visible-filmstrip-canvas.tsx)). Waveform canvas uses the same tile width.
- OpenCut: per-clip canvas, 1 px bars + 1 px gap, summary cache ([audio-waveform.tsx](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/components/audio-waveform.tsx)).
- wavesurfer: `MAX_CANVAS_WIDTH = 8000`, `MAX_NODES = 10`, lazy canvases ([renderer-utils.ts](https://github.com/katspaugh/wavesurfer.js/blob/9dc34e7/src/renderer-utils.ts)). Long files get heavy; peaks.js redraws a viewport canvas ([waveform-view.js](https://github.com/bbc/peaks.js/blob/15af158/src/waveform-view.js)).
- Mediabunny `CanvasSink` / `samplesAtTimestamps` for thumbs ([media-sink.ts](https://github.com/Vanilagy/mediabunny/blob/b984163/src/media-sink.ts)).

**Picassio:** one canvas per visible clip, width = visible intersection (peaks lesson), not a 10-minute-wide bitmap. Peaks pyramid in a worker; filmstrip via Mediabunny `CanvasSink` at 160×90, cache by `(mediaId, t, zoomBucket)`.

```ts
function paintWave(ctx, peaks, clip, view) {
  const x0 = max(clip.x, view.x), x1 = min(clip.x+clip.w, view.x+view.w);
  canvas.width = (x1-x0) * dpr; canvas.style.left = x0;
  for (let x = 0; x < x1-x0; x++) drawMinMax(peaks, timeAt(x0+x));
}
```

Constants: thumb 160×90; filmstrip extract 1 fps overview, denser when `pps > 80`; peak hop 256 samples at overview; DPR `min(devicePixelRatio, 2)`.

---

## 8. Playhead without React re-renders

OpenCut playhead controller writes `playheadEl.style.left` on playback/scroll and comments that this avoids React re-renders ([playhead-controller.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/controllers/playhead-controller.ts)). The React playhead still receives `currentTime` for aria ([timeline-playhead.tsx](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/components/timeline-playhead.tsx)). FreeCut Clock throttles `timeupdate` to 100 ms for UI ([Clock.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/runtime/player/clock/Clock.ts)). Twick live-player stores `currentTime` in React state ([live-player-context.tsx](https://github.com/ncounterspecialist/twick/blob/3044c23/packages/live-player/src/context/live-player-context.tsx)).

**Picassio:** clock → rAF → `transform: translateX(...)` on the playhead. React state updates at 10 Hz for timecode/aria only.

```ts
function onFrame(ticks) {
  playhead.style.transform = `translateX(${ticksToPx(ticks) - scrollLeft}px)`;
  if (now - lastUi > 100) setTimecode(ticks);
}
```

---

## 9. Audio-clock playback

FreeCut Clock prefers `AudioContext.currentTime` when running, maps epochs when the source switches, falls back to `performance.now()` ([Clock.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/runtime/player/clock/Clock.ts)). OpenReel `MasterTimelineClock` is AudioContext-only while playing ([master-timeline-clock.ts](https://github.com/Augani/openreel-video/blob/main/packages/core/src/playback/master-timeline-clock.ts)). OpenCut classic advances with `performance.now()` ([playback-manager.ts](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/core/managers/playback-manager.ts)).

**Picassio:** one `AudioContext` is the master. Video follows audio. On tab hide, pause or catch up from the audio clock (FreeCut visibility handler).

```ts
t = startTimeline + (ctx.currentTime - startAudio) * rate;
frame = floor(t * fps);
```

---

## 10. HTMLVideoElement sync and gapless cuts

Omniclip keeps a Pixi texture per `HTMLVideoElement`, seeks with `currentTime`, waits for `seeked` ([compositor/controller.ts](https://github.com/omni-media/omniclip/blob/cbe581a/s/context/controllers/compositor/controller.ts), [video-manager.ts](https://github.com/omni-media/omniclip/blob/cbe581a/s/context/controllers/compositor/parts/video-manager.ts)). FreeCut preview prefers Mediabunny/WebCodecs; DOM video is fallback. Drift threshold 0.2 s (1.0 s in transitions) ([frame-source-policy.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/runtime/renderer/frame-source-policy.ts)). Decoder prewarm pool 3–6 workers, 6 bitmaps/source ([decoder-prewarm.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/preview/utils/decoder-prewarm.ts)). `requestVideoFrameCallback` waits until a frame is composited ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback)). Ping-pong two elements is the usual gapless pattern when staying on `<video>`.

**Picassio fallback path (no WebCodecs):** pool of 3 muted elements per video track (prev/current/next). Preload next when remaining &lt; 0.75 s. Swap after incoming `requestVideoFrameCallback`. Correct `currentTime` if drift &gt; 0.08 s.

```ts
if (clipEnd - t < 0.75) warm(nextEl, next.sourceIn);
if (t >= clipEnd && nextReady) { show(nextEl); play(nextEl); recycle(prevEl); }
if (abs(video.currentTime - sourceTime) > 0.08) video.currentTime = sourceTime;
```

Primary path: do not keep N live `<video>` tags; decode to canvas (section 11).

---

## 11. WebCodecs vs video elements

Support: Chrome/Edge 94+, Firefox 130+, Safari 26+ full; Safari 16.4–18.7 partial (video-only); Firefox Android unsupported ([caniuse](https://caniuse.com/webcodecs), [MDN](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API)). WebCodecs needs a demuxer (Mediabunny). Frames must be drawn; `VideoFrame.close()` is mandatory. Decode queue must stay bounded.

| | HTMLVideoElement | WebCodecs + Mediabunny |
| --- | --- | --- |
| Gapless / layered preview | Hard; element count and seek stalls | Natural: one canvas, N decoders |
| Frame accuracy | `currentTime` + rVFC | Timestamped `VideoFrame` |
| Export | Weak | Same pipeline as preview |
| Browser reach | Universal | Desktop evergreen; not Firefox Android |
| Cost | Browser manages buffering | App manages queues, memory, workers |

**Picassio:** WebCodecs compositor when `VideoDecoder` exists; HTMLVideoElement fallback otherwise. Export always WebCodecs where available. Diffusion Studio requires COOP/COEP for SharedArrayBuffer ([README](https://github.com/diffusionstudio/core)); Picassio should enable those headers if workers share frames.

---

## 12. Performance with 500+ clips

FreeCut is the only studied editor that treats 30k-clip snap and dense DOM as first-class (binary snap, cull, overview). OpenCut linear snap and full element maps will hitch earlier. Twick/react-timeline-editor assume modest action counts.

**Picassio budget:** 500 clips must drag at 60 fps. Rules: no React setState on pointermove (write a drag overlay + refs); snap O(log n); mount ≤ ~80 clip nodes; waveform/filmstrip only for mounted clips; playback updates playhead in DOM; clip layout from ticks × pps, not measured DOM.

```ts
onPointerMove(e) {
  draft = snap(pxToTicks(e.x), targets, pps, sticky);
  overlay.style.transform = `translateX(${ticksToPx(draft)}px)`;
}
onPointerUp() { commit(draft); } // one store write
```

---

## 13. Keyboard and accessibility

FreeCut: Space, arrows, Home/End, JKL shuttle, I/O, configurable hotkeys, Alt+C split ([use-playback-shortcuts.ts](https://github.com/walterlow/freecut/blob/5ceeeb3/src/features/timeline/hooks/shortcuts/use-playback-shortcuts.ts)). OpenCut playhead `role="slider"` with valuemin/max/now; ruler also a slider ([timeline-playhead.tsx](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e/apps/web/src/timeline/components/timeline-playhead.tsx)). Peaks has a keyboard handler. Most clip bodies are mouse-first.

**Picassio map:** Space play; J/K/L shuttle; Left/Right 1 frame (Shift = 1 s); I/O mark; `,` insert; `.` overwrite; S split; Delete lift; Shift+Delete ripple; Cmd+A all; Esc clear; `=`/`-` zoom; M marker. Clips are `role="button"` with name, track, in/out. Playhead is a slider. Snap hits announce via `aria-live="polite"`. Focus ring on selected clips. All edits reachable without drag.

---

## Decision summary

| Topic | Picassio choice | Constants |
| --- | --- | --- |
| Time | Integer ticks | 120_000 / s |
| Snap | Magnetic + hysteresis, binary search | 8 px enter, 12 px exit, 3 px drag |
| Drop default | Overwrite | Insert `,`, ripple Shift+Delete |
| Zoom | Pointer wheel; keys around playhead | 8–800 px/s, default 50, factor 1.12 |
| Virtualize | Interval index + overscan | cull 1200 / dense 400, hyst 400, dense ≥80 |
| Media paint | Visible-window canvas | thumbs 160×90, DPR ≤2 |
| Playhead | DOM transform | UI 10 Hz |
| Clock | AudioContext | drift correct 80 ms |
| Preview | WebCodecs first | video pool 3, preload 0.75 s |

Skipped: running any editor; Diffusion Studio engine source (not in public v4 tree); line-level OpenReel SHA (clone `.git` removed to stay under the 500 MB cache cap).
