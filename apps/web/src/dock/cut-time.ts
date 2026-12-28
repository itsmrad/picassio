import type { OpInput } from "@picassio/core";

/** Where a moment of the video is once these parts are cut. */
export const afterCuts = (timeMs: number, cuts: OpInput[]): number =>
  cuts.reduce(
    (at, op) =>
      op.type === "range.delete" ? at - Math.max(0, Math.min(timeMs, op.endMs) - op.startMs) : at,
    timeMs,
  );
