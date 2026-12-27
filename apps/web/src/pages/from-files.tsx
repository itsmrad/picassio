import { useEffect, useRef, useState } from "react";
import { mediaType } from "../dock/uploads.ts";

export interface Size {
  width: number;
  height: number;
}

/** The one whose shape is closest to `size`. */
export function closest<T extends Size>(formats: T[], size: Size): T {
  const off = (f: Size) => Math.abs(Math.log((f.width * size.height) / (f.height * size.width)));
  return formats.reduce((best, format) => (off(format) < off(best) ? format : best));
}

/** Size of the first video or picture, or null when there is none that this browser can read. */
export async function sizeIn(files: File[]): Promise<Size | null> {
  const file = files.find((f) => /^(video|image)/.test(mediaType(f) ?? ""));
  if (!file) return null;
  const url = URL.createObjectURL(file);
  const size = await new Promise<Size | null>((resolve) => {
    const fail = () => resolve(null);
    // Some videos neither load nor fail in a browser that cannot play them.
    setTimeout(fail, 3000);
    if (mediaType(file)!.startsWith("image")) {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = fail;
      image.src = url;
    } else {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.onloadedmetadata = () =>
        resolve({ width: video.videoWidth, height: video.videoHeight });
      video.onerror = fail;
      video.src = url;
    }
  });
  URL.revokeObjectURL(url);
  return size?.width && size.height ? size : null;
}

const hasFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes("Files");

/** Takes files dropped anywhere on the page, and says so while they are above it. */
export function DropToStart({ onFiles }: { onFiles(files: File[]): void }) {
  const [over, setOver] = useState(false);
  const latest = useRef(onFiles);
  latest.current = onFiles;
  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setOver(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!event.relatedTarget) setOver(false);
    };
    const onDrop = (event: DragEvent) => {
      setOver(false);
      if (!hasFiles(event)) return;
      event.preventDefault();
      latest.current([...event.dataTransfer!.files]);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);
  if (!over) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-bg-1/90">
      <p className="rounded-control bg-bg-3 px-4 py-2 font-medium">Drop to start a project</p>
    </div>
  );
}
