import { applyOps, emptyProject as empty, Op, type OpInput } from "@picassio/core";
/** A talk: a cut each 30 s, and captions of 4 words that take 4 s, all the way. */
export function emptyProject(path: string, info: any, secs: number, captions: boolean) {
  const v = info.video;
  const ops: OpInput[] = [{ type: "asset.add", asset: { id: "film", kind: "video", name: "film", width: v.width, height: v.height, durationMs: Math.round(info.durationMs), hasAudio: !!info.audio } as any }];
  for (let s = 0; s < secs; s += 30) {
    const durationMs = Math.min(30, secs - s) * 1000;
    ops.push({ type: "clip.add", trackId: "trk_main", clip: { type: "video", id: `v${s}`, assetId: "film", startMs: s * 1000, durationMs, inMs: s * 1000 + (s / 30) * 200 } } as any);
  }
  let doc = applyOps(empty({ width: 1920, height: 1080, fps: 30 } as any), ops.map((o) => Op.parse(o)));
  doc = structuredClone((doc as any).doc ?? doc);
  if (captions) {
    const t = doc.tracks.find((t: any) => t.role === "captions")!;
    const adds: any[] = [];
    for (let s = 0; s < secs; s += 4)
      adds.push({ type: "clip.add", trackId: t.id, clip: { type: "caption", id: `c${s}`, startMs: s * 1000, durationMs: 3900, words: ["people", "learn", "this", "slowly"].map((text, i) => ({ text, startMs: i * 900, endMs: i * 900 + 800 })) } });
    const r = applyOps(doc, adds.map((o) => Op.parse(o))); doc = structuredClone((r as any).doc ?? r);
  }
  return { doc, files: { film: { path, info } } };
}
