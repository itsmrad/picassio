import {
  type ClipOf,
  isSourced,
  type ProjectDoc,
  projectDurationMs,
  type Track,
} from "@picassio/core";
import {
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

/** The project as an FCPXML file. `leftOut` says what it cannot hold. */
export function fcpxmlFile(name: string, doc: ProjectDoc, media: MediaFiles): string {
  const { width, height, fps } = doc.canvas;
  const time = (frames: number) => (frames ? `${frames}/${fps}s` : "0s");
  const total = Math.max(1, toFrames(projectDurationMs(doc), fps));
  const ids = new Map([...media.keys()].map((id, i) => [id, `m${i + 1}`]));

  const resources = [...media].map(([assetId, file]) => {
    const { kind, name, durationMs, hasAudio, ...size } = doc.assets[assetId]!;
    const id = ids.get(assetId)!;
    const [format, picture] = [`${id}f`, kind !== "audio"];
    const rate = file.fps ? { frameDuration: frameDuration(file.fps) } : {};
    return [
      picture
        ? tag("format", {
            ...{ id: format, name: file.fps ? undefined : "FFVideoFormatRateUndefined" },
            ...{ ...rate, width: size.width, height: size.height },
          })
        : "",
      tag(
        "asset",
        {
          ...{
            id,
            name,
            start: "0s",
            duration: durationMs === null ? "0s" : `${durationMs}/1000s`,
          },
          ...(picture && { hasVideo: 1, format }),
          ...(hasAudio && { hasAudio: 1, audioSources: 1, audioChannels: 2 }),
        },
        tag("media-rep", { kind: "original-media", src: file.url }),
      ),
    ].join("");
  });

  const text = (clip: ClipOf<"text">, place: object, style: string) => {
    const { font, size, color, align, italic, weight } = clip.style;
    const look = {
      ...{ font, fontSize: Math.round(size * height), fontColor: rgba(color), alignment: align },
      ...{ bold: weight >= 600 ? 1 : undefined, italic: italic ? 1 : undefined },
    };
    return tag(
      "title",
      { ref: "title", name: clip.name || clip.text.slice(0, 60), ...place },
      tag("text", {}, tag("text-style", { ref: style }, plain(clip.text))) +
        tag("text-style-def", { id: style }, tag("text-style", look)),
    );
  };

  let styles = 0;
  const child = (track: Track, piece: Piece): string => {
    const { clip, start, frames } = piece;
    const place = { offset: time(start), duration: time(frames) };
    const off = track.kind === "visual" ? track.hidden : track.muted;
    if (clip?.type === "text") {
      return text(clip, { ...place, enabled: off ? 0 : undefined }, `s${++styles}`);
    }
    const id = clip && "assetId" in clip && ids.get(clip.assetId);
    if (!clip || !id || !("assetId" in clip)) {
      return tag("gap", { name: clip?.name || "Gap", ...place, start: "0s" });
    }
    const asset = doc.assets[clip.assetId]!;
    const named = { ref: id, name: clip.name || asset.name, ...place };
    const fill = "transform" in clip && clip.transform.fit === "cover" ? "fill" : "fit";
    const conform = clip.type === "audio" ? "" : tag("adjust-conform", { type: fill });
    if (!isSourced(clip)) {
      return tag("video", { ...named, start: "0s", enabled: off ? 0 : undefined }, conform);
    }
    const heard = !track.muted && !clip.muted && (clip.type === "audio" || isAudible(doc, clip));
    const seen = clip.type === "video" && !track.hidden;
    const { inMs, speed } = clip;
    const lengthMs = asset.durationMs ?? 0;
    // After a change of speed, the start counts in the time that the change gives.
    const from = startFrame(
      inMs / speed,
      (asset.durationMs ?? Number.POSITIVE_INFINITY) / speed,
      frames,
      fps,
    );
    return tag(
      "asset-clip",
      {
        ...{ ...named, start: time(from) },
        ...{ enabled: heard || seen ? undefined : 0 },
        ...(asset.kind === "video" && !(heard && seen) && { srcEnable: heard ? "audio" : "video" }),
      },
      (speed === 1
        ? ""
        : tag(
            "timeMap",
            {},
            tag("timept", { time: "0s", value: "0s", interp: "linear" }) +
              tag("timept", {
                ...{ time: `${Math.round(lengthMs / speed)}/1000s`, value: `${lengthMs}/1000s` },
                interp: "linear",
              }),
          )) +
        conform +
        (asset.hasAudio ? tag("adjust-volume", { amount: `${gainOf(doc, track, clip)}dB` }) : ""),
    );
  };

  const lane = (track: Track, number: number) => {
    const all = pieces(track, fps);
    if (!all.length) return "";
    const items = all.flatMap((piece, i) => {
      const before = all[i - 1];
      // The format puts a transition across the middle of a cut.
      const half = before?.clip ? Math.floor(Math.min(piece.fade, before.frames) / 2) : 0;
      const place = { offset: time(piece.start - half), duration: time(half * 2) };
      const fade = half ? tag("transition", { name: "Cross Dissolve", ...place }) : "";
      return [fade, child(track, piece)];
    });
    return tag("spine", { lane: number, offset: "0s", name: track.name }, items.join(""));
  };

  const markers = doc.markers.map(({ atMs, name, notes }) => {
    const start = time(toFrames(atMs, fps));
    return tag("marker", { start, duration: time(1), value: name, note: notes || undefined });
  });
  const story = tag(
    "gap",
    { name: "Gap", offset: "0s", start: "0s", duration: time(total) },
    [
      ...picturesOf(doc).map((track, i) => lane(track, i + 1)),
      ...soundsOf(doc).map((track, i) => lane(track, -i - 1)),
      ...markers,
    ].join(""),
  );
  const canvas = { id: "canvas", frameDuration: `1/${fps}s`, width, height };
  const basicTitle =
    ".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti";
  const title = tag("effect", { id: "title", name: "Basic Title", uid: basicTitle });
  const sequence = { format: "canvas", duration: time(total), tcStart: "0s", tcFormat: "NDF" };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n${tag(
    "fcpxml",
    { version: "1.10" },
    tag("resources", {}, tag("format", canvas) + title + resources.join("")) +
      tag(
        "library",
        {},
        tag(
          "event",
          { name },
          tag("project", { name }, tag("sequence", sequence, tag("spine", {}, story))),
        ),
      ),
  )}`;
}

/** 29.97 and its relatives are whole numbers divided by 1.001. */
function frameDuration(fps: number) {
  const whole = Math.round(fps * 1.001);
  return Math.abs(whole / 1.001 - fps) < 0.002
    ? `1001/${whole * 1000}s`
    : `1000/${Math.round(fps * 1000)}s`;
}

const rgba = (color: string) =>
  [1, 3, 5, 7]
    .map((i) => (Number.parseInt(color.slice(i, i + 2) || "ff", 16) / 255).toFixed(3))
    .join(" ");

/** Also drops characters that XML does not allow. */
const plain = (value: unknown) =>
  String(value)
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replace(/[&<>"\n]/g, (char) => `&#${char.charCodeAt(0)};`);

function tag(name: string, attributes: Record<string, unknown>, content = "") {
  const words = Object.entries(attributes)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => ` ${key}="${plain(value)}"`);
  return `<${name}${words.join("")}>${content}</${name}>`;
}
