import { Film } from "lucide-react";
import { useState } from "react";
import { inkOn, onBlack } from "../lib/ink.ts";
import { Input } from "../ui/input.tsx";
import type { ProjectItem } from "./project-list.ts";

interface FrameProps {
  project: Pick<ProjectItem, "canvas" | "coverAssetId">;
  /** Pixels: the room it has. */
  height?: number;
}
/** The first picture of the project, in the project's own shape. */
export function Frame({ project: { canvas, coverAssetId }, height = 168 }: FrameProps) {
  const [broken, setBroken] = useState(false);
  const shape = canvas.width / canvas.height;
  return (
    <div
      style={{
        aspectRatio: shape,
        width: `min(100%, ${height * shape}px)`,
        backgroundColor: onBlack(canvas.background),
      }}
      className="grid place-items-center overflow-hidden rounded-clip outline outline-line"
    >
      {coverAssetId && !broken ? (
        <img
          alt=""
          loading="lazy"
          src={`/api/assets/${coverAssetId}/files/thumb`}
          onError={() => setBroken(true)}
          className="size-full object-cover"
        />
      ) : (
        <Film
          aria-hidden
          className="size-5 opacity-40"
          color={inkOn(canvas.background)}
          strokeWidth={1.5}
        />
      )}
    </div>
  );
}

interface NameInputProps {
  name: string;
  label?: string;
  /** `null` keeps the old name. `byKey` when Enter or Escape ended it, not a click elsewhere. */
  onDone(name: string | null, byKey: boolean): void;
}
export function NameInput({ name, label = "Project name", onDone }: NameInputProps) {
  const [typed, setTyped] = useState(name);
  const keep = (byKey: boolean) => {
    const next = typed.trim();
    onDone(next && next !== name ? next : null, byKey);
  };
  return (
    <Input
      size="sm"
      aria-label={label}
      maxLength={200}
      autoFocus
      value={typed}
      onFocus={(event) => event.target.select()}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={() => keep(false)}
      onKeyDown={(event) => {
        if (event.key === "Enter") keep(true);
        if (event.key === "Escape") onDone(null, true);
      }}
      className="-ml-2"
    />
  );
}
