import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { BriefForm } from "./brief-form.tsx";
import { dropDraft } from "./draft.ts";
import { PlanEditor } from "./plan-editor.tsx";
import { RunView } from "./run-view.tsx";
import type { useRun } from "./server.ts";

/** A whole video from a brief: the form, then the script, then the work. */
export function MakeVideo({ run, loading, error, again }: ReturnType<typeof useRun>) {
  const queries = useQueryClient();
  // The run that was put aside to write a new brief.
  const [aside, setAside] = useState<string | null>(null);
  if (loading) return null;
  // Never the empty form: a video may be in the making.
  if (error)
    return (
      <EmptyState
        className="flex-1"
        title="Your video could not be loaded"
        hint={error}
        action={<Button onClick={again}>Try again</Button>}
      />
    );
  if (!run || run.id === aside) {
    const back = run && (() => setAside(null));
    const onStarted = () => {
      if (run) dropDraft(queries, run.id);
      setAside(null);
    };
    return <BriefForm onStarted={onStarted} {...(back && { onBack: back })} />;
  }
  const onNew = () => setAside(run.id);
  if (run.status === "review" && run.plan)
    return <PlanEditor key={run.id} run={run} first={run.plan} onNew={onNew} />;
  return <RunView key={run.id} run={run} onNew={onNew} />;
}
