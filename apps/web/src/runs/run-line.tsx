import { CircleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { useEditorStore } from "../editor/store.ts";
import { runTitle } from "./live.ts";
import type { Run, useRun } from "./server.ts";

/** Reads out how the video goes on. `open`: its screen shows, which says most of it itself. */
export function useRunNews({ run, loading, error }: ReturnType<typeof useRun>, open: boolean) {
  const editor = useEditorStore();
  const known = useRef<Run | null>(undefined);
  useEffect(() => {
    if (loading || error) return;
    const before = known.current;
    known.current = run;
    // What was there when the project opened is no news.
    if (!run || before === undefined) return;
    const same = before?.id === run.id;
    if (same && runTitle(before) === runTitle(run)) return;
    // A screen that has only just appeared is not read out.
    const stays = same && before.status !== "review" && run.status !== "review";
    if (!open || !stays) editor.getState().tell(runTitle(run));
  }, [run, loading, error, open, editor]);
}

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
