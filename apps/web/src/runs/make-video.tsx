import { useState } from "react";
import { BriefForm } from "./brief-form.tsx";
import { PlanEditor } from "./plan-editor.tsx";
import { RunView, TITLES } from "./run-view.tsx";
import type { Run } from "./server.ts";

/** A whole video from a brief: the form, then the script, then the work. */
export function MakeVideo({ run, loading }: { run: Run | null; loading: boolean }) {
  // The run that was put aside to write a new brief.
  const [aside, setAside] = useState<string | null>(null);
  if (loading) return null;
  if (!run || run.id === aside) {
    const back = run && (() => setAside(null));
    return <BriefForm onStarted={() => setAside(null)} {...(back && { onBack: back })} />;
  }
  if (run.status === "review" && run.plan)
    return <PlanEditor key={run.id} run={run} first={run.plan} />;
  return <RunView key={run.id} run={run} onNew={() => setAside(run.id)} />;
}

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
      <span className="truncate">{TITLES[run.status]}</span>
      <span className="flex-none text-text-2">
        {run.status === "active" ? `${done} of ${run.tasks.length} steps` : "Open"}
      </span>
    </button>
  );
}
