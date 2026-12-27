import { findClip } from "@picassio/core";
import { Check, CircleAlert, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useMarkClips } from "../chat/mark.ts";
import { dollars } from "../chat/words.ts";
import { useEditor } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Popover } from "../ui/popover.tsx";
import { Progress } from "../ui/progress.tsx";
import { Spinner } from "../ui/spinner.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { toast } from "../ui/toast.tsx";
import { LimitField } from "./brief-form.tsx";
import { sceneState } from "./live.ts";
import type { Scene } from "./plan.ts";
import { ScenePicture } from "./scene-picture.tsx";
import { type Run, redoScene, resume, stop, type Task } from "./server.ts";

export const TITLES: Record<Run["status"], string> = {
  active: "Making your video",
  review: "Your script is ready",
  paused: "Stopped at your spending limit",
  succeeded: "Your video is ready",
  failed: "Something did not work",
  cancelled: "Stopped",
};

/** A run as it works: what it costs, each scene, and what to do when it stops. */
export function RunView({ run, onNew }: { run: Run; onNew(): void }) {
  const { status, tasks, plan, spentUsd, budgetUsd } = run;
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState<number | null>(null);
  const done = tasks.filter((t) => t.status === "succeeded").length;
  const working = tasks.filter((t) => t.status === "started");
  // Continuing at the old limit would stop again at once.
  const nextLimit = limit ?? (status === "paused" ? Math.ceil(budgetUsd * 1.5) : budgetUsd);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      setLimit(null);
    } catch (error) {
      toast((error as Error).message, { kind: "error" });
    }
    setBusy(false);
  };
  const again = () => act(() => resume(run.id, nextLimit));

  return (
    <section aria-label="Video in progress" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
        <header className="flex flex-col gap-1.5">
          <h3 className="font-semibold text-lg">{plan?.title ?? "Your video"}</h3>
          <p role="status" className="text-text-2">
            {TITLES[status]}
            {working.length > 1 && `, ${working.length} steps at once`}
          </p>
          <Progress value={done / Math.max(1, tasks.length)} label="Steps finished" />
          <p className="flex justify-between text-sm text-text-2">
            <span>
              {done} of {tasks.length} steps
            </span>
            <span>
              {dollars(spentUsd)} of {dollars(budgetUsd)}
            </span>
          </p>
          {run.message && (status === "failed" || status === "paused") && (
            <p role="alert" className="flex gap-2">
              <CircleAlert size={16} className="mt-0.5 flex-none text-danger" aria-hidden />
              {run.message}
            </p>
          )}
        </header>
        <Steps tasks={tasks.filter((t) => !t.scenes?.length)} />
        {plan && (
          <ol aria-label="Scenes" className="flex flex-col divide-y divide-bg-3">
            {plan.scenes.map((scene, i) => (
              <SceneRow
                key={scene.id}
                run={run}
                scene={scene}
                number={i + 1}
                busy={busy}
                onRetry={again}
                onRedo={(note, limitUsd) =>
                  act(() => redoScene(run.id, { id: scene.id, ...(note && { note }) }, limitUsd))
                }
              />
            ))}
          </ol>
        )}
      </div>
      <footer className="flex flex-none flex-col gap-2 border-t border-bg-3 px-4 py-3">
        {status === "active" ? (
          <>
            <Button busy={busy} onClick={() => act(() => stop(run.id))}>
              Stop
            </Button>
            <p className="text-sm text-text-2">Finished steps are kept, so you can continue.</p>
          </>
        ) : (
          <>
            {status !== "succeeded" && (
              <>
                <LimitField value={nextLimit} onChange={setLimit} />
                <Button look="primary" busy={busy} onClick={again}>
                  {status === "failed" ? "Try again" : "Continue"}
                </Button>
              </>
            )}
            <Button look={status === "succeeded" ? "secondary" : "quiet"} onClick={onNew}>
              Make another video
            </Button>
          </>
        )}
      </footer>
    </section>
  );
}

/** Work that is not for one scene. Finished steps fold away. */
function Steps({ tasks }: { tasks: Task[] }) {
  const open = tasks.filter((t) => t.status === "started" || t.status === "failed");
  const done = tasks.filter((t) => t.status === "succeeded");
  return (
    <div className="flex flex-col gap-1 text-sm">
      {done.length > 0 && (
        <details className="text-text-2">
          <summary className="cursor-pointer">
            {done.length === 1 ? "1 finished step" : `${done.length} finished steps`}
          </summary>
          <ul className="mt-1 flex flex-col gap-1">
            {done.map((t) => (
              <li key={t.key} className="flex items-center gap-2">
                <Check size={14} aria-hidden /> {t.title}
              </li>
            ))}
          </ul>
        </details>
      )}
      <ul aria-label="Steps now" className="flex flex-col gap-1">
        {open.map((t) => (
          <li key={t.key} className="flex items-center gap-2">
            {t.status === "failed" ? (
              <CircleAlert size={14} className="flex-none text-danger" aria-hidden />
            ) : (
              <Spinner />
            )}
            <span className="flex-none">{t.title}</span>
            <span className="truncate text-text-2">{t.error ?? t.message}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface RowProps {
  run: Run;
  scene: Scene;
  number: number;
  busy: boolean;
  onRetry(): void;
  onRedo(note: string, limitUsd: number): void;
}
function SceneRow({ run, scene, number, busy, onRetry, onRedo }: RowProps) {
  const doc = useEditor((s) => s.doc);
  const mark = useMarkClips();
  const { state, task } = sceneState(run, scene.id);
  // The server gives the clips of a scene these names.
  const picture = `${run.id}_${scene.id}_picture`;
  const clip = findClip(doc, picture)?.clip;
  const { width, height } = doc.canvas;
  return (
    <li
      aria-label={`Scene ${number}`}
      data-state={state}
      className="group flex items-center gap-3 py-2"
    >
      <button
        type="button"
        disabled={!clip}
        aria-label={`Show scene ${number} on the timeline`}
        className="grid h-14 flex-none place-items-center overflow-hidden rounded-clip bg-bg-3 text-text-2"
        style={{ aspectRatio: `${width} / ${height}` }}
        onClick={() => mark([picture, `${run.id}_${scene.id}_voice`])}
      >
        {clip ? (
          <ScenePicture doc={doc} timeMs={clip.startMs + clip.durationMs * 0.7} />
        ) : state === "working" ? (
          <Spinner />
        ) : (
          number
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{scene.headline}</span>
        <span
          className={state === "failed" ? "text-danger text-sm" : "truncate text-sm text-text-2"}
        >
          {state === "failed"
            ? (task?.error ?? "It did not work.")
            : state === "working"
              ? (task?.message ?? "Working on it")
              : state === "done"
                ? "Done"
                : "Waiting"}
        </span>
        {state === "working" && <Progress value={task?.progress ?? 0} label={`Scene ${number}`} />}
      </div>
      {state === "failed" && run.status !== "active" && (
        <Button size="sm" busy={busy} onClick={onRetry}>
          Try again
        </Button>
      )}
      {state === "done" && run.status === "succeeded" && (
        <Redo run={run} number={number} busy={busy} onRedo={onRedo} />
      )}
    </li>
  );
}

function Redo({ run, number, busy, onRedo }: Omit<RowProps, "scene" | "onRetry">) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [limit, setLimit] = useState<number | null>(null);
  const { spentUsd, budgetUsd } = run;
  // Most of it is used, so another scene would soon stop.
  const limitUsd = limit ?? (spentUsd > budgetUsd * 0.9 ? Math.ceil(spentUsd * 1.5) : budgetUsd);
  return (
    <Popover
      label={`Make scene ${number} again`}
      align="end"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <IconButton size="sm" label={`Make scene ${number} again`} disabled={busy}>
          <RotateCcw aria-hidden />
        </IconButton>
      }
    >
      {/* Not a form: Enter in the spending limit must not start anything that costs money. */}
      <div className="flex w-64 flex-col gap-2">
        <Textarea
          autoFocus
          aria-label="What should change?"
          placeholder="What should change? For example: use a map"
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <LimitField value={limitUsd} onChange={setLimit} />
        <p className="text-sm text-text-2">This video has cost {dollars(spentUsd)} so far.</p>
        <Button
          look="primary"
          onClick={() => {
            setOpen(false);
            setNote("");
            onRedo(note.trim(), limitUsd);
          }}
        >
          Make this scene again
        </Button>
      </div>
    </Popover>
  );
}
