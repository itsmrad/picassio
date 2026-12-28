import { useEffect, useRef, useState } from "react";

const hasFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes("Files");

interface Props {
  onFiles(files: File[]): void;
  /** What dropping them here does. */
  label?: string;
}
/** Takes files dropped anywhere on the page, and says so while they are above it. */
export function DropToStart({ onFiles, label = "Drop to start a project" }: Props) {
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
      <p className="rounded-control bg-bg-3 px-4 py-2 font-medium">{label}</p>
    </div>
  );
}
