import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { drawWaveform } from "../timeline/waveform.ts";
import { type Asset, fileUrl } from "./assets.ts";

/** The whole sound as bars, in the current text colour. */
export function Waveform({ asset }: { asset: Asset }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { data: peaks } = useQuery({
    queryKey: ["peaks", asset.id],
    enabled: asset.files.includes("peaks"),
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async () => {
      const response = await fetch(fileUrl(asset.id, "peaks"));
      if (!response.ok) throw new Error("No waveform");
      return new Uint8Array(await response.arrayBuffer());
    },
  });

  useEffect(() => {
    const element = canvas.current;
    if (!element || !peaks?.length) return;
    const scale = window.devicePixelRatio;
    const { clientWidth: width, clientHeight: height } = element;
    element.width = width * scale;
    element.height = height * scale;
    const ctx = element.getContext("2d")!;
    ctx.scale(scale, scale);
    ctx.fillStyle = getComputedStyle(element).color;
    drawWaveform(ctx, { peaks, width, height, bucketAt: (px) => (px / width) * peaks.length });
  }, [peaks]);

  return <canvas ref={canvas} className="h-full w-full" />;
}
