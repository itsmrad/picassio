import { runTitle } from "./live.ts";
import type { Run } from "./server.ts";

/** One line in the chat while a video is being made, or waits for an answer. */
export function RunLine({ run, onOpen }: { run: Run | null; onOpen(): void }) {
  if (!run || !["active", "review", "paused"].includes(run.status)) return null;
  const done = run.tasks.filter((t) => t.status === "succeeded").length;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mx-4 flex h-8 flex-none items-center justify-between gap-2 border-t border-bg-3 text-sm hover:text-text-1"
    >
      <span className="truncate">{runTitle(run)}</span>
      <span className="flex-none text-text-2">
        {run.status === "active" ? `${done} of ${run.tasks.length} steps` : "Open"}
      </span>
    </button>
  );
}
