import { findClip } from "@picassio/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CircleAlert, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useMarkClips } from "../chat/mark.ts";
import { dollars } from "../chat/words.ts";
import { useEditor } from "../editor/store.ts";
import { readAgain } from "../lib/queries.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Popover } from "../ui/popover.tsx";
import { Progress } from "../ui/progress.tsx";
import { Spinner } from "../ui/spinner.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { LimitField } from "./brief-form.tsx";
import { runTitle, type SceneState, sceneState } from "./live.ts";
import type { Scene } from "./plan.ts";
import { ScenePicture } from "./scene-picture.tsx";
import {
  estimate,
  madeBy,
  type Request,
  type Run,
  redoPicture,
  redoScene,
  restUsd,
  resume,
  runKey,
  stop,
  type Task,
} from "./server.ts";

/** A run as it works: what it costs, each scene, and what to do when it stops. */
export function RunView({ run, onNew }: { run: Run; onNew(): void }) {
  const { status, tasks, plan, spentUsd, budgetUsd } = run;
  const queries = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState<number | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const done = tasks.filter((t) => t.status === "succeeded").length;
  const working = tasks.filter((t) => t.status === "started");
  const atLimit = run.pausedBy === "run_limit";
  // Its limit was for the first part alone, so the rest needs the price of everything.
  const looks = run.pausedBy === "first_part";
  const whole = useQuery({
    queryKey: ["run-price", run.id, tasks.find((t) => t.key === "look")?.finishedAt],
    enabled: looks,
    queryFn: async () => {
      const costs = await estimate(run.input.request as Request);
      return { ...costs, restUsd: (await restUsd(run.id)) ?? costs.highUsd };
    },
  });
  const wholeUsd =
    looks && whole.data
      ? Math.max(budgetUsd, spentUsd + 0.01, spentUsd + whole.data.restUsd)
      : undefined;
  // Another limit or an empty account stopped it, so a higher limit here would not help.
  const asksLimit = status !== "paused" || atLimit || (looks && whole.isError);
  // The price on the button comes before a limit that was typed while there was none.
  const nextLimit = wholeUsd ?? limit ?? (atLimit ? Math.ceil(budgetUsd * 1.5) : roomyLimit(run));

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setRefused(null);
    try {
      await work();
      setLimit(null);
    } catch (error) {
      setRefused((error as Error).message);
    }
    // Also after a refusal: it may have moved on in another tab.
    await readAgain(queries, runKey(run.id));
    setBusy(false);
  };
  const again = () => act(() => resume(run.id, asksLimit || looks ? { budgetUsd: nextLimit } : {}));

  return (
    <section aria-label="Video in progress" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
        <header className="flex flex-col gap-1.5">
          <h3 className="font-semibold text-lg">{plan?.title ?? "Your video"}</h3>
          <p role="status" className="text-text-2">
            {runTitle(run)}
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
          {/* Also when it is ready: a scene that stayed as it was, or came out plain. */}
          {run.message && ["failed", "paused", "succeeded"].includes(status) && (
            <p role="alert" className="flex gap-2">
              <CircleAlert
                size={16}
                className={cx(
                  "mt-0.5 flex-none",
                  status !== "succeeded" && !looks && "text-danger",
                )}
                aria-hidden
              />
              <span>
                <KeyMessage>{run.message}</KeyMessage>
              </span>
            </p>
          )}
        </header>
        <Steps tasks={tasks.filter((t) => !t.scenes.length)} />
        {plan && (
          <ol aria-label="Scenes" className="flex flex-col divide-y divide-bg-3">
            {plan.scenes.map((scene, i) => (
              <SceneRow
                key={scene.id}
                run={run}
                scene={scene}
                number={i + 1}
                busy={busy}
                looks={looks}
                shotUsd={looks ? costOfShot(spentUsd, whole.data) : undefined}
                onRetry={again}
                onRedo={(note, limitUsd) =>
                  act(() =>
                    (looks ? redoPicture : redoScene)(
                      run.id,
                      { id: scene.id, ...(note && { note }) },
                      limitUsd,
                    ),
                  )
                }
              />
            ))}
          </ol>
        )}
      </div>
      <footer className="flex flex-none flex-col gap-2 border-t border-bg-3 px-4 py-3">
        {refused && (
          <p role="alert" className="text-danger text-sm">
            <KeyMessage>{refused}</KeyMessage>
          </p>
        )}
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
                {asksLimit && <LimitField value={nextLimit} onChange={setLimit} />}
                <Button
                  look="primary"
                  busy={busy}
                  disabled={looks && whole.isPending}
                  onClick={again}
                >
                  {status === "failed"
                    ? "Try again"
                    : wholeUsd
                      ? `Make the rest, up to ${dollars(wholeUsd - spentUsd)}`
                      : "Continue"}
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

/** The limit it has, or a higher one when most of it is used and the work would soon stop. */
const roomyLimit = ({ spentUsd, budgetUsd }: Run) =>
  spentUsd > budgetUsd * 0.9 ? Math.ceil(spentUsd * 1.5) : budgetUsd;

/** The most that one picture costs, and one whole shot. Undefined until that is known. */
function costOfShot(spentUsd: number, costs?: Awaited<ReturnType<typeof estimate>>) {
  if (!costs || !("firstShotUsd" in costs)) return;
  // The server's type names only what every kind of video has.
  const { parts, shots, firstShotUsd } = costs as unknown as {
    parts: { pictures: number; checks: number };
    shots: number;
    firstShotUsd: number;
  };
  // Its words can take longer than in the reference, so what it did cost counts too.
  return {
    picture: (parts.pictures + parts.checks) / shots,
    whole: Math.max(firstShotUsd, spentUsd),
  };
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

const SAYS: Record<SceneState, string> = {
  waiting: "Waiting",
  working: "Working on it",
  ready: "Ready, added with the rest",
  done: "Done",
  failed: "It did not work.",
};

/** The picture of a shot that is not on the timeline yet, to look at before the rest is made. */
function FramePicture({ runId, frame }: { runId: string; frame: Task }) {
  const { data } = useQuery({
    queryKey: ["run-frame", runId, frame.key, frame.finishedAt],
    queryFn: () => madeBy(runId, frame.key),
  });
  return data ? (
    <img alt="" src={`/api/assets/${data}/files/thumb`} className="size-full object-cover" />
  ) : null;
}

interface RowProps {
  run: Run;
  scene: Scene;
  number: number;
  busy: boolean;
  /** The run waits for the person to look at the first part. */
  looks: boolean;
  shotUsd?: { picture: number; whole: number };
  onRetry(): void;
  onRedo(note: string, limitUsd: number): void;
}
function SceneRow({ run, scene, number, busy, looks, shotUsd, onRetry, onRedo }: RowProps) {
  const doc = useEditor((s) => s.doc);
  const mark = useMarkClips();
  const { state, task } = sceneState(run, scene.id);
  // The server gives the clips of a scene these names.
  const picture = `${run.id}_${scene.id}_picture`;
  const clip = findClip(doc, picture)?.clip;
  const frame = run.tasks.find((t) => t.key === `frame:${scene.id}` && t.status === "succeeded");
  const hasClip = run.tasks.some((t) => t.key === `clip:${scene.id}`);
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
        ) : frame ? (
          <FramePicture runId={run.id} frame={frame} />
        ) : (
          number
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{scene.headline}</span>
        <span
          className={state === "failed" ? "text-danger text-sm" : "truncate text-sm text-text-2"}
        >
          {(state === "failed" ? task?.error : task?.message) ?? SAYS[state]}
        </span>
        {state === "working" && <Progress value={task?.progress ?? 0} label={`Scene ${number}`} />}
      </div>
      {state === "failed" && run.status !== "active" && (
        <Button size="sm" aria-label={`Try again: scene ${number}`} busy={busy} onClick={onRetry}>
          Try again
        </Button>
      )}
      {state === "done" && run.status === "succeeded" && (
        <Redo what="scene" run={run} number={number} busy={busy} onRedo={onRedo} />
      )}
      {frame && looks && (
        <Redo
          what={hasClip ? "picture and its clip" : "picture"}
          costsUsd={hasClip ? shotUsd?.whole : shotUsd?.picture}
          run={run}
          number={number}
          busy={busy}
          onRedo={onRedo}
        />
      )}
    </li>
  );
}

interface RedoProps extends Pick<RowProps, "run" | "number" | "busy" | "onRedo"> {
  what: "scene" | "picture" | "picture and its clip";
  /** The limit begins with room for this. */
  costsUsd?: number;
}
function Redo({ what, costsUsd = 0, run, number, busy, onRedo }: RedoProps) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [limit, setLimit] = useState<number | null>(null);
  const least = Math.ceil((run.spentUsd + costsUsd) * 100) / 100;
  const limitUsd = limit ?? Math.max(roomyLimit(run), least);
  const label = `Make ${what === "scene" ? "scene" : "picture"} ${number} again`;
  return (
    <Popover
      label={label}
      align="end"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <IconButton size="sm" label={label} disabled={busy}>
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
          maxLength={600}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <LimitField value={limitUsd} onChange={setLimit} />
        <p className="text-sm text-text-2">This video has cost {dollars(run.spentUsd)} so far.</p>
        <Button
          look="primary"
          onClick={() => {
            // The words stay, in case it is refused.
            setOpen(false);
            onRedo(note.trim(), limitUsd);
          }}
        >
          {what === "scene"
            ? "Make this scene again"
            : `Make this ${what} again, up to ${dollars(Math.max(0, limitUsd - run.spentUsd))}`}
        </Button>
      </div>
    </Popover>
  );
}
