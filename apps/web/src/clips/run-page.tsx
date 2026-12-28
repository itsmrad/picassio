import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation } from "wouter";
import type { Job } from "../dock/use-generated.ts";
import { isActive } from "../dock/use-smart-jobs.ts";
import { ApiError, api, auth, read } from "../lib/api.ts";
import { withoutEnding } from "../lib/format.ts";
import { Page } from "../pages/page.tsx";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Loading } from "../ui/loading.tsx";
import { Progress } from "../ui/progress.tsx";
import { usePageTitle } from "../ui/use-page-title.ts";
import { ClipCard } from "./clip-card.tsx";
import { usePictures } from "./clip-player.tsx";
import { ExportSeveral } from "./export-several.tsx";
import { type ClipsMade, setRun, useRun, useVideo } from "./server.ts";

/** One run: what it is doing now, then the clips it made. */
export function RunPage({ id }: { id: string }) {
  const [, go] = useLocation();
  const { data: job, error, refetch } = useRun(id);
  const video = useVideo(job?.assetId ?? null);
  const name = video.data ? withoutEnding(video.data.name) : "a long video";
  const made = job?.status === "succeeded" ? (job.result as unknown as ClipsMade) : null;
  const title = job && isActive(job) ? `Making clips from ${name}` : `Clips from ${name}`;
  usePageTitle(title);

  if (error && !job) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <Page>
        <EmptyState
          isError
          className="py-24"
          title={missing ? "These clips are not here" : "Your clips did not load"}
          hint={missing ? "Check the address, or make new ones." : error.message}
          action={
            missing ? (
              <Button onClick={() => go("/clips")}>Make clips</Button>
            ) : (
              <Button onClick={() => refetch()}>Try again</Button>
            )
          }
        />
      </Page>
    );
  }
  return (
    <Page wide>
      <Link
        href="/clips"
        className="mb-1 inline-block touch:py-3 text-sm text-text-2 underline underline-offset-2 hover:no-underline"
      >
        All clips
      </Link>
      <h1 tabIndex={-1} className="mb-1 font-semibold text-xl wrap-anywhere">
        {title}
      </h1>
      {!job && <Loading what="your clips" className="max-w-140" />}
      {/* Always the same element, or a screen reader does not say what changed. */}
      <p role="status" className="max-w-140 text-text-2">
        {made
          ? `${made.clips.length === 1 ? "1 clip" : `${made.clips.length} clips`}, best first.`
          : job && isActive(job) && `${job.message ?? "Waiting to start"}.`}
      </p>
      {job && !made && <Working job={job} />}
      {made && <Results runId={id} assetId={job!.assetId!} made={made} />}
    </Page>
  );
}

function Working({ job }: { job: Job }) {
  const queries = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const param = { id: job.id };
  const attempt = async (request: () => Promise<Job>) => {
    setBusy(true);
    setProblem(null);
    try {
      await setRun(queries, await request());
    } catch (error) {
      setProblem((error as Error).message);
    }
    setBusy(false);
  };
  const again = job.assetId ? `/clips?video=${job.assetId}` : "/clips";
  const active = isActive(job);
  const failed = problem ?? (job.status === "failed" ? (job.error ?? "This did not work.") : null);
  return (
    <div className="mt-3 flex max-w-140 flex-col gap-3">
      {active && (
        <>
          <Progress value={job.progress} label="Making clips" />
          <p className="text-text-2">
            You can close this page. Your clips will be here, and in your projects.
          </p>
        </>
      )}
      {job.status === "cancelled" && <p>You stopped this. No more clips are being made.</p>}
      {failed && (
        <p role="alert" className="text-danger">
          <KeyMessage>{failed}</KeyMessage>
        </p>
      )}
      <div className="flex gap-2">
        {active ? (
          <Button
            busy={busy}
            onClick={() => attempt(() => read(api.jobs[":id"].cancel.$post({ param })))}
          >
            Stop
          </Button>
        ) : (
          <>
            {job.status === "failed" && (
              <Button
                look="primary"
                busy={busy}
                onClick={() => attempt(() => read(api.jobs[":id"].retry.$post({ param })))}
              >
                Try again
              </Button>
            )}
            <Link
              href={again}
              className="inline-flex h-7 touch:h-11 items-center rounded-control bg-bg-3 px-3 font-medium hover:bg-bg-4"
            >
              Change the choices
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

function Results({ runId, assetId, made }: { runId: string; assetId: string; made: ClipsMade }) {
  const { clips, aspect } = made;
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  /** Only one is open, so that only one loads its video. */
  const [open, setOpen] = useState<number | null>(null);
  const me = auth.useSession().data?.user.id;
  const projects = useQueries({
    queries: clips.map(({ projectId: id }) => ({
      queryKey: ["clip-project", id],
      queryFn: async () => ({
        ...(await read(api.projects[":id"].$get({ param: { id: id! } }))),
        userId: me!,
      }),
      enabled: !!id && !!me,
      retry: false,
    })),
  });
  const loaded = projects.flatMap(({ data }) => data ?? []);
  const pictures = usePictures(
    loaded,
    projects.every((p) => !p.isLoading),
  );
  const ticked = loaded.filter((project) => chosen.has(project.id));
  const count = ticked.length || loaded.length;
  const all = loaded.length > 0 && ticked.length === loaded.length;
  return (
    <>
      <details className="mt-1 mb-4 max-w-140 text-sm text-text-2">
        <summary className="w-fit touch:py-3 underline underline-offset-2">
          What the score rests on
        </summary>
        <p className="mt-1">
          An AI model compared the clips of this video on four things: how strongly each one opens,
          how well it holds together, what a viewer gets from it, and how likely someone is to pass
          it on. It is an opinion to help you choose. Nobody can know how many people will watch.
        </p>
      </details>
      {loaded.length > 0 && (
        <div className="sticky -top-px z-10 mb-4 flex flex-wrap items-center gap-3 border-line border-b bg-bg-1 py-2">
          <Checkbox
            className="flex-1"
            label={ticked.length ? `${ticked.length} chosen` : "Choose all"}
            checked={all || (ticked.length > 0 && "mixed")}
            onChange={() => setChosen(new Set(all ? [] : loaded.map((project) => project.id)))}
          />
          <Button look="primary" onClick={() => setExporting(true)}>
            {ticked.length && !all ? `Export ${count}` : `Export all ${count}`}
          </Button>
        </div>
      )}
      <ol
        aria-label="Clips"
        className="grid gap-x-5 gap-y-8 sm:grid-cols-[repeat(auto-fill,minmax(230px,1fr))]"
      >
        {clips.map((clip, i) => (
          <ClipCard
            key={clip.startMs}
            {...{ clip, aspect, assetId, runId }}
            project={projects[i]!.data}
            missing={projects[i]!.error}
            picture={clip.projectId ? pictures.get(clip.projectId) : undefined}
            chosen={!!clip.projectId && chosen.has(clip.projectId)}
            onChoose={(on) => {
              const next = new Set(chosen);
              if (on) next.add(clip.projectId!);
              else next.delete(clip.projectId!);
              setChosen(next);
            }}
            open={open === i}
            onOpen={() => setOpen(i)}
          />
        ))}
      </ol>
      {exporting && (
        <ExportSeveral
          projects={ticked.length ? ticked : loaded}
          onClose={() => setExporting(false)}
        />
      )}
    </>
  );
}
