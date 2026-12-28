import {
  type AssetRef,
  Clip,
  type ClipInput,
  clipEnd,
  emptyProject,
  type ProjectDoc,
  Track,
  Transform,
  TransitionType,
} from "@picassio/core";

/** The same numbers for the same seed, so a failure can be repeated. */
export function chance(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  for (let i = 0; i < 3; i++) next();
  const below = (max: number) => Math.floor(next() * max);
  return {
    below,
    maybe: () => next() < 0.5,
    one: <T>(from: readonly T[]) => from[below(from.length)]!,
  };
}

const TEXTS = ["Hello", 'A <b>"bold"</b> & new\nline', "नमस्ते 👋🏽", "]]>", "tab\tand \u0001 bell"];

/** A valid project of any shape that uses these assets, with times on and between frames. */
export function randomProject(seed: number, assets: AssetRef[]): ProjectDoc {
  const { below, maybe, one } = chance(seed);
  const doc = emptyProject({ fps: one([24, 25, 30, 50, 60] as const) });
  doc.assets = Object.fromEntries(assets.map((asset) => [asset.id, asset]));
  doc.audio.masterGainDb = -below(6);
  let count = 0;
  const common = () => ({
    id: `clip_${seed}_${count++}`,
    name: maybe() ? "" : one(TEXTS).slice(0, 20),
  });
  const audible = () => ({ gainDb: below(20) - 10, muted: below(4) === 0, fadeInMs: below(200) });
  const looks = () => ({
    transitionIn: maybe()
      ? { type: one(TransitionType.options), durationMs: 50 + below(900) }
      : null,
    transform: Transform.parse({
      ...{ fit: one(["cover", "contain"]), x: one([0.5, 0.25]) },
      keyframes: maybe() ? { x: [{ atMs: 3, value: 0.1 }] } : {},
    }),
  });
  const clip = (track: Track, startMs: number): Clip => {
    const place = { ...common(), startMs, durationMs: 1 + below(maybe() ? 60 : 3000) };
    if (track.role === "captions") {
      const word = { text: one(TEXTS), startMs: 0, endMs: place.durationMs };
      return Clip.parse({ type: "caption", ...place, words: [word] });
    }
    const usable = assets.filter((a) => (track.kind === "audio" ? a.hasAudio : a.kind !== "audio"));
    const kind = track.kind === "audio" ? "media" : one(["media", "media", "text", "graphic"]);
    if (kind === "text")
      return Clip.parse({ type: "text", ...place, ...looks(), text: one(TEXTS) });
    if (kind === "graphic") {
      const graphic = { template: "photo", content: { image: one(assets).id } };
      return Clip.parse({ type: "graphic", ...place, ...looks(), graphic });
    }
    const asset = one(usable);
    if (asset.kind === "image") {
      return Clip.parse({ type: "image", ...place, ...looks(), assetId: asset.id });
    }
    const speed = one([1, 1, 0.5, 2, 1.37]);
    // Cutting a fast or slow clip can start the rest between two whole milliseconds.
    const inMs = below(asset.durationMs! / 2) + one([0, 0.5, 0.275]);
    const longest = Math.floor((asset.durationMs! - inMs) / speed);
    const source = {
      ...{ ...place, durationMs: Math.min(place.durationMs, longest) },
      ...{ assetId: asset.id, speed, inMs, ...audible() },
    };
    const input: ClipInput =
      track.kind === "audio"
        ? { type: "audio", ...source }
        : { type: "video", ...source, ...looks() };
    return Clip.parse(input);
  };
  doc.tracks = doc.tracks.map((empty) => {
    const flags = { muted: below(5) === 0, hidden: below(5) === 0, locked: below(5) === 0 };
    const track = Track.parse({ ...empty, ...flags, gainDb: -below(9) });
    let at = maybe() ? 0 : below(2000);
    const silent = track.kind === "audio" && !assets.some((asset) => asset.hasAudio);
    for (let n = silent ? 0 : below(8); n > 0; n--) {
      const added = clip(track, at);
      track.clips.push(added);
      at = clipEnd(added) + (maybe() ? 0 : below(1500));
    }
    return track;
  });
  doc.markers = Array.from({ length: below(4) }, (_, i) => ({
    ...{ id: `mrk_${i}`, atMs: i * 1000 + below(900) },
    ...{ name: one(TEXTS), notes: maybe() ? "" : one(TEXTS) },
  }));
  return doc;
}
