import { CircleAlert } from "lucide-react";
import { runTitle } from "./live.ts";
import type { Run } from "./server.ts";

interface Props {
  run: Run | null;
  /** The person has seen how it ended. */
  seen: boolean;
  onOpen(): void;
}
/** One line in the chat about the video: while it is made, when it needs somebody, and its end. */
export function RunLine({ run, seen, onOpen }: Props) {
  if (!run || (seen && ["succeeded", "cancelled"].includes(run.status))) return null;
  // What it says about a finished video matters more than that it is ready.
  const note = run.status === "succeeded" && run.message;
  const done = run.tasks.filter((t) => t.status === "succeeded").length;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mx-4 flex h-8 flex-none items-center justify-between gap-2 border-t border-bg-3 text-sm hover:text-text-1"
    >
      <span className="flex min-w-0 items-center gap-2">
        {run.status === "failed" && (
          <CircleAlert size={14} className="flex-none text-danger" aria-hidden />
        )}
        <span className="truncate">
          {run.status === "failed" ? "Your video could not be finished" : note || runTitle(run)}
        </span>
      </span>
      <span className="flex-none text-text-2">
        {run.status === "active" ? `${done} of ${run.tasks.length} steps` : "Open"}
      </span>
    </button>
  );
}
