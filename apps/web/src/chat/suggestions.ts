import { type ProjectDoc, projectDurationMs, type Track } from "@picassio/core";

/** Requests that make sense for the project as it is now. Three at most. */
export function suggestions(doc: ProjectDoc): string[] {
  const has = (role: Track["role"]) => doc.tracks.some((t) => t.role === role && t.clips.length);
  const clips = doc.tracks.flatMap((t) => t.clips);
  const speech = clips.some(
    (c) =>
      (c.type === "video" || c.type === "audio") && !c.muted && doc.assets[c.assetId]?.hasAudio,
  );
  if (!clips.length) {
    return Object.keys(doc.assets).length
      ? ["Make a first cut from my files", "Tell me what is in my files"]
      : [];
  }
  const ideas = [
    speech && "Cut every pause longer than half a second",
    speech && !has("captions") && "Add captions, up to 5 words at a time",
    has("captions") && "Make the captions bigger and highlight the spoken word",
    has("music") && speech && "Lower the music while someone speaks",
    projectDurationMs(doc) > 60_000 && "Make a 30 second version of the best parts",
    doc.canvas.width > doc.canvas.height && "Turn this into a vertical video for phones",
    "Add a title over the first 3 seconds",
    "Watch the video and tell me what to improve",
  ];
  return ideas.filter((idea) => typeof idea === "string").slice(0, 3);
}
