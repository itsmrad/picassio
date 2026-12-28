import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { isFocusFree } from "../ui/keep-focus.ts";
import { BriefForm } from "./brief-form.tsx";
import { dropDraft } from "./draft.ts";
import { PlanEditor } from "./plan-editor.tsx";
import { RunView } from "./run-view.tsx";
import type { Run, useRun } from "./server.ts";

const isScript = (run: Run) => run.status === "review" && !!run.plan;

/** A whole video from a brief: the form, then the script, then the work. */
export function MakeVideo({ run, loading, error, again }: ReturnType<typeof useRun>) {
  const queries = useQueryClient();
  // The run that was put aside to write a new brief.
  const [aside, setAside] = useState<string | null>(null);
  const isBrief = !run || run.id === aside;
  const screen = loading || error ? null : isBrief ? "brief" : isScript(run) ? "script" : "work";
  // The button that led here is gone, so the keyboard goes on from the new screen.
  useEffect(() => {
    const section = document.querySelector<HTMLElement>("aside[aria-label=Chat] > section");
    if (!screen || !section || !isFocusFree()) return;
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
  }, [screen]);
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
