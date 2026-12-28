import { type AssetRef, type Clip, isSourced, type Track } from "@picassio/core";
import type { readGraphic } from "@picassio/graphics";
import { VolumeX } from "lucide-react";
import { lazy, memo, Suspense, useEffect, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { cx } from "../ui/cx.ts";
import { Filmstrip, type Span, Still, Waveform } from "./clip-picture.tsx";
import { gainToY } from "./drag.ts";
import { headerPx, SOUND_PX, spoken, useView } from "./view.ts";

// Without its picture a graphic still has its name, so a failed load must not take the timeline away.
const ClipGraphic = lazy(() => import("./clip-graphic.tsx").catch(() => ({ default: () => null })));

const LABEL_PX = 16;
const COLORLESS_PX = 24;
/** Below this there would be nothing left between the handles to move a clip by. */
const HANDLES_MIN_PX = 16;
/** Three fingertips: one for each end, and one between them to move it. */
const FINGERS_PX = 132;

const clipKind = (clip: Clip, track: Track) =>
  clip.type === "video" || clip.type === "image"
    ? clip.type
    : clip.type === "audio"
      ? track.role === "music" || track.role === "sfx"
        ? track.role
        : "voice"
      : "text";

const KIND_NAMES = {
  video: "Video",
  image: "Picture",
  text: "Text",
  voice: "Voice",
  music: "Music",
  sfx: "Effect",
};

export function clipName(clip: Clip, assets: Record<string, AssetRef>): string {
  if (clip.type === "caption") return clip.words.map((w) => w.text).join(" ");
  if (clip.name) return clip.name;
  if (clip.type === "text") return clip.text.replace(/\s+/g, " ");
  if (clip.type === "graphic") return "Graphic";
  return assets[clip.assetId]?.name ?? "File missing";
}

/** Whether a graphic stays empty. What reads graphics is large, so it loads after the timeline. */
function useIsLost(clip: Clip): boolean {
  const [read, setRead] = useState<typeof readGraphic>();
  const isGraphic = clip.type === "graphic";
  useEffect(() => {
    if (!isGraphic) return;
    import("../dock/lost-graphics.tsx").then(
      (loaded) => setRead(() => loaded.readGraphic),
      () => {},
    );
  }, [isGraphic]);
  return isGraphic && !!read && !read(clip.graphic);
}

export interface ClipViewProps {
  clip: Clip;
  track: Track;
  asset: AssetRef | undefined;
  name: string;
  fps: number;
  pxPerMs: number;
  height: number;
  selected: boolean;
  /** Part of the timeline near the screen, in pixels. */
  from: number;
  to: number;
}

export const ClipView = memo(function ClipView(props: ClipViewProps) {
  const { clip, track, asset, name, fps, pxPerMs, selected, from, to } = props;
  const lifted = useView((s) => (s.lifted?.id === clip.id ? s.lifted.startMs : null));
  // Leaving the handles out makes a zoom much smoother. A press ends the zoom, so it finds them.
  const still = useView((s) => !s.zooming);
  const phone = useView((s) => s.phone);
  const headerWidth = useView(headerPx);
  const left = (lifted ?? clip.startMs) * pxPerMs;
  const width = Math.max(2, clip.durationMs * pxPerMs - 1);
  const kind = clipKind(clip, track);
  const inner = props.height - 2;
  const span: Span = { left: Math.max(1, from - left), width: 0 };
  span.width = Math.min(width - 1, to - left) - span.left;
  const roomy = width >= COLORLESS_PX;
  const pictured = clip.type === "video" || clip.type === "image";
  const lost = useIsLost(clip) ? "Can't be shown" : "";
  const missing = lost || ("assetId" in clip && !asset);
  const sounds = isSourced(clip) && (clip.type === "audio" || !!asset?.hasAudio);
  const off = track.hidden || (sounds && (track.muted || clip.muted) && clip.type === "audio");
  const isViewer = useEditor((s) => s.role === "viewer");
  const grabbable = still && !isViewer && !track.locked && width >= HANDLES_MIN_PX;
  const wide = phone && width >= FINGERS_PX && "clip-handle-finger";
  // Speech is cut by its sound, so the main track shows it below the pictures.
  const soundHeight = track.role === "main" && sounds && !clip.muted ? SOUND_PX : 0;
  const speed = isSourced(clip) && clip.speed !== 1 ? `${clip.speed}x` : "";
  const silent = sounds && clip.muted ? "Muted" : "";
  const title = [name, speed, silent, lost].filter(Boolean).join(" ");

  return (
    // biome-ignore lint/a11y/useSemanticElements: a grid cell that is positioned by time
    <div
      role="gridcell"
      tabIndex={-1}
      data-clip={clip.id}
      aria-selected={selected}
      aria-label={`${title}. ${KIND_NAMES[kind]}, ${track.name}. Starts at ${spoken(clip.startMs, fps)}, ${spoken(clip.durationMs, fps)} long.`}
      title={roomy ? undefined : title}
      data-lifted={lifted !== null || undefined}
      className="clip group/clip absolute top-px bottom-px select-none overflow-clip rounded-clip text-xs text-on-clip focus-visible:z-10"
      style={
        {
          left,
          width,
          background: `var(--clip-${kind})`,
          "--edge": missing ? "var(--danger)" : `var(--clip-${kind}-edge)`,
          opacity: off ? 0.45 : undefined,
        } as React.CSSProperties
      }
    >
      {roomy && span.width > 0 && (
        <>
          {clip.type === "video" && asset && (
            <Filmstrip
              clip={clip}
              sourceMs={asset.durationMs ?? clip.durationMs}
              ratio={(asset.width || 16) / (asset.height || 9)}
              span={span}
              height={inner - LABEL_PX - soundHeight - 1}
              bottom={soundHeight + 1}
              pxPerMs={pxPerMs}
            />
          )}
          {clip.type === "video" && asset && soundHeight > 0 && (
            <Waveform
              clip={clip}
              sourceMs={asset.durationMs ?? clip.durationMs}
              span={span}
              height={soundHeight - 1}
              pxPerMs={pxPerMs}
              color="--clip-video-edge"
            />
          )}
          {clip.type === "image" && asset && (
            <Still
              assetId={clip.assetId}
              span={span}
              height={inner - LABEL_PX - 1}
              pxPerMs={pxPerMs}
            />
          )}
          {clip.type === "audio" && asset && (
            <Waveform
              clip={clip}
              sourceMs={asset.durationMs ?? clip.durationMs}
              span={span}
              height={inner - 4}
              pxPerMs={pxPerMs}
              color={`--clip-${kind}-edge`}
            />
          )}
          {"transitionIn" in clip && clip.transitionIn && (
            <i
              className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-bg-1/90 to-transparent"
              style={{ width: clip.transitionIn.durationMs * pxPerMs }}
            />
          )}
          {isSourced(clip) && sounds && <Fades clip={clip} width={width} pxPerMs={pxPerMs} />}
          <div
            className={`pointer-events-none sticky flex max-w-full items-center gap-1.5 px-1.5 font-medium ${pictured || clip.type === "audio" ? "h-4" : "h-full"} ${selected ? "pl-3 max-sm:pl-6" : ""}`}
            style={{ left: headerWidth, width: "fit-content" }}
          >
            {clip.type === "graphic" && (
              <Suspense>
                <ClipGraphic clip={clip} height={inner - 6} />
              </Suspense>
            )}
            <span
              className={`truncate ${isSourced(clip) ? "rounded-br-clip px-1" : ""}`}
              style={isSourced(clip) ? { background: `var(--clip-${kind})` } : undefined}
            >
              {name}
            </span>
            {speed && <span className="opacity-80"> {speed}</span>}
            {lost && <span className="truncate opacity-80">{lost}</span>}
            {silent && <VolumeX className="size-3 shrink-0" aria-label={silent} />}
          </div>
        </>
      )}
      <i className="clip-edge pointer-events-none absolute inset-0 rounded-clip" />
      {grabbable && (
        <>
          <i data-part="trim-start" className={cx("clip-handle left-0", wide)} />
          <i data-part="trim-end" className={cx("clip-handle right-0", wide)} />
        </>
      )}
      {/* Too small for a finger, and in the way of one. The clip's settings have the same. */}
      {sounds && isSourced(clip) && grabbable && width > 48 && !phone && (
        <SoundHandles clip={clip} width={width} pxPerMs={pxPerMs} />
      )}
    </div>
  );
});

function Fades(props: {
  clip: Extract<Clip, { type: "audio" | "video" }>;
  width: number;
  pxPerMs: number;
}) {
  const { clip, width, pxPerMs } = props;
  if (!clip.fadeInMs && !clip.fadeOutMs) return null;
  const up = clip.fadeInMs * pxPerMs;
  const down = width - clip.fadeOutMs * pxPerMs;
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox={`0 0 ${width} 100`}
      preserveAspectRatio="none"
    >
      {/* In the colour of the track, so the clip itself seems to thin out in either theme. */}
      <path className="fill-bg-1/80" d={`M0 0H${up}L0 100ZM${width} 0H${down}L${width} 100Z`} />
      <path
        className="fill-none stroke-on-clip/70"
        vectorEffect="non-scaling-stroke"
        d={`M0 100L${up} 0M${width} 100L${down} 0`}
      />
    </svg>
  );
}

function SoundHandles(props: {
  clip: Extract<Clip, { type: "audio" | "video" }>;
  width: number;
  pxPerMs: number;
}) {
  const { clip, width, pxPerMs } = props;
  const inset = (ms: number) => Math.min(width / 2 - 12, Math.max(12, ms * pxPerMs));
  return (
    <div className="opacity-0 group-hover/clip:opacity-100 group-aria-selected/clip:opacity-100">
      <i
        data-part="gain"
        className="absolute inset-x-2 h-[7px] -translate-y-1/2 cursor-ns-resize before:absolute before:inset-x-0 before:top-[3px] before:h-px before:bg-on-clip/80"
        style={{ top: `${gainToY(clip.gainDb) * 100}%` }}
      />
      <i data-part="fade-in" className="fade-handle" style={{ left: inset(clip.fadeInMs) - 5 }} />
      <i
        data-part="fade-out"
        className="fade-handle"
        style={{ right: inset(clip.fadeOutMs) - 5 }}
      />
    </div>
  );
}
