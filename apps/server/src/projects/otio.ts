import { type Clip, isSourced, type ProjectDoc, type Track } from "@picassio/core";
import {
  fileFrames,
  gainOf,
  isAudible,
  type MediaFiles,
  type Piece,
  picturesOf,
  pieces,
  soundsOf,
  startFrame,
  toFrames,
} from "./timeline.ts";

/** The project as an OpenTimelineIO file. `leftOut` says what it cannot hold. */
export function otioFile(name: string, doc: ProjectDoc, media: MediaFiles): string {
  const { fps } = doc.canvas;
  const time = (value: number) => ({ OTIO_SCHEMA: "RationalTime.1", rate: fps, value });
  const range = (start: number, frames: number) => ({
    OTIO_SCHEMA: "TimeRange.1",
    start_time: time(start),
    duration: time(frames),
  });
  const item = (schema: string, name: string, enabled = true) => ({
    ...{ OTIO_SCHEMA: schema, name, enabled },
    ...{ metadata: {}, effects: [] as object[], markers: [] as object[] },
  });

  const reference = (clip: Clip) => {
    const base = { metadata: {}, name: clip.name, available_range: null };
    if (clip.type === "text") {
      const parameters = { text: clip.text };
      return { ...base, OTIO_SCHEMA: "GeneratorReference.1", generator_kind: "Text", parameters };
    }
    const asset = "assetId" in clip ? doc.assets[clip.assetId] : undefined;
    const file = asset && media.get(asset.id);
    if (!file) return { ...base, OTIO_SCHEMA: "MissingReference.1" };
    return {
      ...{ ...base, OTIO_SCHEMA: "ExternalReference.1", target_url: file.url, name: asset.name },
      available_range:
        asset.durationMs === null ? null : range(0, fileFrames(asset.durationMs, fps)),
    };
  };

  const effects = (track: Track, clip: Clip, sound: boolean) => {
    const found: object[] = [];
    const base = { metadata: {}, enabled: true };
    if (isSourced(clip) && clip.speed !== 1) {
      found.push({
        ...{ ...base, OTIO_SCHEMA: "LinearTimeWarp.1", name: "Speed" },
        ...{ effect_name: "LinearTimeWarp", time_scalar: clip.speed },
      });
    }
    if (sound && isSourced(clip)) {
      found.push({
        ...{ ...base, OTIO_SCHEMA: "Effect.1", name: "Volume", effect_name: "Volume" },
        metadata: { picassio: { gainDb: gainOf(doc, track, clip) } },
      });
    }
    return found;
  };

  const child = (track: Track, sound: boolean, { clip, frames, fade }: Piece): object[] => {
    if (!clip || (sound && clip.type !== "audio" && !isAudible(doc, clip))) {
      return [{ ...item("Gap.1", ""), source_range: range(0, frames) }];
    }
    const from = isSourced(clip)
      ? startFrame(
          clip.inMs,
          doc.assets[clip.assetId]?.durationMs ?? Number.POSITIVE_INFINITY,
          frames * clip.speed,
          fps,
        )
      : 0;
    const muted = sound && "muted" in clip && clip.muted;
    const transition = !sound && fade > 0 && "transitionIn" in clip ? clip.transitionIn : null;
    return [
      ...(transition
        ? [
            {
              ...{ OTIO_SCHEMA: "Transition.1", name: transition.type, metadata: {} },
              transition_type:
                transition.type === "crossfade" ? "SMPTE_Dissolve" : "Custom_Transition",
              // It plays over the start of a clip, while the one before goes on.
              ...{ in_offset: time(0), out_offset: time(fade) },
            },
          ]
        : []),
      {
        ...item("Clip.2", clip.name || nameOf(doc, clip), !muted),
        effects: effects(track, clip, sound),
        source_range: range(from, frames),
        media_references: { DEFAULT_MEDIA: reference(clip) },
        active_media_reference_key: "DEFAULT_MEDIA",
      },
    ];
  };

  const track = (from: Track, sound: boolean, name = from.name) => ({
    ...item("Track.1", name, !(sound ? from.muted : from.hidden)),
    ...{ kind: sound ? "Audio" : "Video", source_range: null },
    children: pieces(from, fps).flatMap((piece) => child(from, sound, piece)),
  });
  const pictures = picturesOf(doc);
  // A video track holds only pictures in this format. The sound of its clips gets a track of its own.
  const withSound = pictures.filter(({ clips }) => clips.some((clip) => isAudible(doc, clip)));

  return JSON.stringify(
    {
      ...{ OTIO_SCHEMA: "Timeline.1", name, metadata: {}, global_start_time: null },
      tracks: {
        ...item("Stack.1", "tracks"),
        source_range: null,
        markers: doc.markers.map((marker) => ({
          ...{ OTIO_SCHEMA: "Marker.2", name: marker.name, comment: marker.notes },
          ...{ color: "GREEN", metadata: {} },
          marked_range: range(toFrames(marker.atMs, fps), 0),
        })),
        children: [
          ...pictures.map((from) => track(from, false)),
          ...withSound.map((from) => track(from, true, `${from.name} sound`)),
          ...soundsOf(doc).map((from) => track(from, true)),
        ],
      },
    },
    null,
    1,
  );
}

const nameOf = (doc: ProjectDoc, clip: Clip) => {
  if (clip.type === "text") return clip.text.slice(0, 60);
  return ("assetId" in clip && doc.assets[clip.assetId]?.name) || clip.type;
};
