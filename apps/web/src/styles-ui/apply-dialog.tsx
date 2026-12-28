import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useProjects } from "../pages/use-projects.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Field } from "../ui/field.tsx";
import { Progress } from "../ui/progress.tsx";
import { Select } from "../ui/select.tsx";
import { type Applying, forget, hasEnded, useApplying } from "./apply-news.tsx";
import {
  applyStyle,
  type Part,
  type PartReport,
  type Saved,
  type Style,
  stopJob,
  useApply,
} from "./server.ts";

interface Props {
  style: Style;
  open: boolean;
  onClose(): void;
  onSaved: Saved;
}

/** Edits a project in this style, then says what became of each part. */
export function ApplyDialog({ style, open, onClose, onSaved }: Props) {
  const [, go] = useLocation();
  const { data: projects, error: noProjects, refetch } = useProjects(open);
  const [chosen, setChosen] = useState<string | null>(null);
  const [changed, setChanged] = useState<Partial<Record<Part, boolean>>>({});
  const [work, setWork] = useState<Applying | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const job = useApply(work);
  const ended = hasEnded(job.data?.status);
  // While this is closed, a message says how it ended.
  useEffect(() => {
    if (!work || !open) return;
    if (ended) forget(work.jobId);
    useApplying.setState({ shown: work.jobId });
    return () => useApplying.setState({ shown: null });
  }, [work, open, ended]);

  // One that was deleted since is not in the list any more.
  const known = projects?.find((p) => p.id === chosen) ?? (projects?.length === 1 && projects[0]);
  const project = known || null;
  const isOn = ({ part, ready }: Style["parts"][number]) => changed[part] ?? ready;
  const parts = style.parts.filter(isOn).map(({ part }) => part);

  const attempt = async (what: () => Promise<void>) => {
    setBusy(true);
    setRefused(null);
    try {
      await what();
    } catch (error) {
      setRefused((error as Error).message);
    }
    setBusy(false);
  };
  const start = () =>
    attempt(async () => {
      const { id } = await onSaved((id) => applyStyle(id, project!.id, parts));
      const { id: projectId, name } = project!;
      const started = { jobId: id, projectId, project: name, style: style.name };
      useApplying.setState((s) => ({ running: [...s.running, started] }));
      setWork(started);
    });
  const problem = refused && (
    <p role="alert" className="text-danger text-sm">
      {refused}
    </p>
  );
  const title = `Edit a project in "${style.name}"`;

  if (!work)
    return (
      <Dialog
        open={open}
        onClose={onClose}
        title={title}
        description="It makes one change, which you can undo in the project."
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button look="primary" busy={busy} disabled={!project || !parts.length} onClick={start}>
              Edit the project
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {noProjects ? (
            <p role="alert" className="flex items-center justify-between gap-2 text-sm">
              Your projects did not load. {noProjects.message}
              <Button size="sm" onClick={() => refetch()}>
                Try again
              </Button>
            </p>
          ) : projects?.length === 0 ? (
            <p>You have no project yet. Make one with some footage first.</p>
          ) : (
            <Field label="Project">
              <Select
                label="Project"
                placeholder="Choose a project"
                value={project?.id ?? null}
                onChange={setChosen}
                options={(projects ?? []).map(({ id, name }) => ({ value: id, label: name }))}
              />
            </Field>
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-medium">What to change</legend>
            {style.parts.map((state) => (
              <Checkbox
                key={state.part}
                checked={isOn(state)}
                onChange={(on) => setChanged({ ...changed, [state.part]: on })}
                className="items-start"
                label={
                  <span>
                    {state.name}
                    {state.why && <span className="block text-sm text-text-2">{state.why}</span>}
                  </span>
                }
              />
            ))}
          </fieldset>
          {problem}
        </div>
      </Dialog>
    );

  const again = () => setWork(null);
  const status = job.data?.status ?? "queued";
  if (status === "succeeded" && job.data?.result) {
    const { changes, parts: reports, notes } = job.data.result;
    return (
      <Dialog
        open={open}
        onClose={onClose}
        title={changes ? "The project was edited" : "Nothing had to change"}
        footer={
          <>
            <Button onClick={again}>Edit another project</Button>
            <Button look="primary" onClick={() => go(`/project/${work.projectId}`)}>
              Open the project
            </Button>
          </>
        }
      >
        <ul aria-label="What became of each part" className="flex flex-col divide-y divide-line">
          {reports.map((report) => (
            <Result key={report.part} {...report} />
          ))}
        </ul>
        {notes.map((note) => (
          <p key={note} className="mt-3 text-sm text-text-2">
            {note}
          </p>
        ))}
      </Dialog>
    );
  }
  if (status === "failed" || status === "cancelled")
    return (
      <Dialog
        open={open}
        onClose={onClose}
        title={status === "cancelled" ? "Stopped" : "The project was not edited"}
        description={status === "cancelled" ? "The project stays as it was." : job.data?.error}
        footer={
          <>
            <Button onClick={onClose}>Close</Button>
            <Button look="primary" onClick={again}>
              Try again
            </Button>
          </>
        }
      />
    );
  const progress = job.data?.progress ?? 0;
  // A new try clears the error before its answer is there.
  const unseen = job.error || (!job.data && job.errorUpdateCount > 0);
  const doing =
    job.data?.message ?? (status === "running" ? "Watching your footage" : "Waiting to start");
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description="You can close this. The work goes on."
      footer={
        <Button busy={busy} onClick={() => attempt(() => stopJob(work.jobId))}>
          Stop
        </Button>
      }
    >
      <div className="flex flex-col gap-1.5">
        <Progress value={progress} label="Editing the project" />
        <span role="status" className="text-sm text-text-2">
          {unseen ? "Can't see how it is going. Looking again in a moment." : doing}
        </span>
        {problem}
      </div>
    </Dialog>
  );
}

const SAYS: Record<PartReport["result"], string> = {
  closer: "Closer to the style",
  changed: "Changed",
  same: "Already like the style",
  left: "Left alone",
};
function Result({ name, result, why, done }: PartReport) {
  const more = why ?? done;
  return (
    <li className="grid grid-cols-[1fr_1.6fr] gap-3 py-2">
      <span className="font-medium">{name}</span>
      <span>
        {SAYS[result]}
        {more && <span className="block text-sm text-text-2">{more}</span>}
      </span>
    </li>
  );
}
