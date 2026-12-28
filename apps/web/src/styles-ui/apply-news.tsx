import { useEffect } from "react";
import { useLocation } from "wouter";
import { create } from "zustand";
import { useUnsaved } from "../editor/unsaved.ts";
import { warnUnsaved } from "../pages/use-leave.ts";
import { toast } from "../ui/toast.tsx";
import { undoApply, useApplyEnd } from "./server.ts";

/** A style on its way into a project. */
export interface Applying {
  jobId: string;
  projectId: string;
  project: string;
  style: string;
}

// shortcut: a reload forgets these, and then only the project's history shows the edit. Ask the
// server for running jobs when edits take long enough for that to happen.
export const useApplying = create<{ running: Applying[]; shown: string | null }>(() => ({
  running: [],
  /** The one whose dialog is open. */
  shown: null,
}));
export const forget = (jobId: string) =>
  useApplying.setState((s) => ({ running: s.running.filter((one) => one.jobId !== jobId) }));
export const hasEnded = (status = "") => ["succeeded", "failed", "cancelled"].includes(status);

/** Says how applying a style went, on any page, once its dialog is closed. Rendered by the app. */
export function ApplyNews() {
  const { running, shown } = useApplying();
  // The next person to sign in here has nothing to do with them.
  useEffect(() => () => useApplying.setState({ running: [] }), []);
  return running
    .filter(({ jobId }) => jobId !== shown)
    .map((one) => <Follow key={one.jobId} {...one} />);
}

function Follow({ jobId, projectId, project, style }: Applying) {
  const [, go] = useLocation();
  const { data: job } = useApplyEnd(jobId);
  useEffect(() => {
    if (!job || !hasEnded(job.status)) return;
    forget(jobId);
    if (job.status === "failed")
      toast(`"${project}" was not edited. ${job.error ?? "Try again."}`, { kind: "error" });
    if (job.status !== "succeeded" || !job.result) return;
    const { changes, parts } = job.result;
    if (!changes) return toast(`Nothing had to change in "${project}".`);
    const path = `/project/${projectId}`;
    const open = () => (useUnsaved.getState().unsaved ? warnUnsaved(() => go(path)) : go(path));
    const undo = () =>
      undoApply(projectId, jobId).then(
        () => toast(`The style is undone in "${project}".`),
        (error: Error) => toast(error.message, { kind: "error" }),
      );
    // What is gone from the video would be a surprise.
    const gone = parts.flatMap((p) => (p.result === "closer" && p.done ? [p.done] : []));
    toast([`"${project}" now has the style "${style}".`, ...gone].join(" "), {
      action: [
        { label: "Undo", run: undo },
        ...(location.pathname === path ? [] : [{ label: "Open", run: open }]),
      ],
    });
  }, [job, jobId, projectId, project, style, go]);
  return null;
}
