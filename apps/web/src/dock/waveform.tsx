import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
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
    const bars = Math.floor(width / 3);
    for (let bar = 0; bar < bars; bar++) {
      const from = Math.floor((bar / bars) * peaks.length);
      const to = Math.max(from + 1, Math.floor(((bar + 1) / bars) * peaks.length));
      const loudest = peaks.subarray(from, to).reduce((a, b) => Math.max(a, b), 0);
      const size = Math.max(1, (loudest / 255) * height);
      ctx.fillRect(bar * 3, (height - size) / 2, 2, size);
    }
  }, [peaks]);

  return <canvas ref={canvas} className="h-full w-full" />;
}
