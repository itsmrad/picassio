import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Link } from "wouter";
import { playback } from "../editor/playback.ts";
import { useEditor } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Progress } from "../ui/progress.tsx";
import { Select } from "../ui/select.tsx";
import { type Asset, fileUrl } from "./assets.ts";
import { ToWriteDown } from "./captions-panel.tsx";
import { clock } from "./clock.ts";
import { aboutHowLong, dollars } from "./draft.ts";
import { useDock } from "./open.ts";
import { SMART } from "./smart.ts";
import { SHAPES, type Shape } from "./smart-edits.tsx";
import type { Job } from "./use-generated.ts";
import { isActive } from "./use-smart-jobs.ts";
import { useTranscriptOf } from "./use-transcripts.ts";

interface Moment {
  startMs: number;
  endMs: number;
  title: string;
  reason: string;
}
interface Result {
  highlights: Moment[];
}
type Video = Pick<Asset, "id" | "name">;

const close = () => useDock.setState({ moments: null });
const readJob = (id: string) => read(api.jobs[":id"].$get({ param: { id } }));

/** Finds the parts of a long video that work as short clips, and makes projects of the chosen ones. */
export function Moments({ video }: { video: Video }) {
  const projectId = useEditor((s) => s.projectId);
  const said = useTranscriptOf(projectId, video.id);
  const words = said.transcripts.get(video.id);
  const { job, unread, refetch, setJob } = useSearch(video.id);
  const { made, make } = useMade(video.id);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const attempt = async (request: () => Promise<Job>) => {
    setAsking(true);
    setProblem(null);
    try {
      await setJob(await request());
    } catch (error) {
      setProblem((error as Error).message);
    }
    setAsking(false);
  };

  const found = job?.status === "succeeded" && (job.result as unknown as Result).highlights;
  const count = found ? found.length : 0;
  const title = found
    ? count === 1
      ? "1 moment found"
      : `${count} moments found`
    : SMART.moments.title;
  const failed = said.error ?? unread;
  const loading = said.loading || job === undefined;
  const status = () => {
    if (failed) return null;
    if (loading) return "Loading";
    if (found) return readyOf(made) ?? title;
    if (job && isActive(job))
      return `${job.message ?? "Waiting to start"}. You can close this and come back.`;
    return null;
  };
  const body = () => {
    if (failed)
      return (
        <>
          <p role="alert">This video did not load. {failed.message}</p>
          <Buttons>
            <Button onClick={() => (unread ? refetch() : said.refetch())}>Try again</Button>
          </Buttons>
        </>
      );
    if (loading) return null;
    if (found) return <Found video={video} moments={found} made={made} make={make} />;
    if (job && isActive(job))
      return (
        <div className="mt-1.5 flex flex-col gap-1.5">
          <Progress value={job.progress} label={SMART.moments.title} />
          <Problem>{problem}</Problem>
          <Buttons>
            <Button
              busy={asking}
              onClick={() =>
                attempt(() => read(api.jobs[":id"].cancel.$post({ param: { id: job.id } })))
              }
            >
              Cancel
            </Button>
          </Buttons>
        </div>
      );
    if (said.missing.length)
      return (
        <>
          <p className="mb-3">
            Moments are picked by what is said, so this video needs a transcript first. Choose the
            language to see the price.
          </p>
          <div className="-mx-4 -mb-3">
            <ToWriteDown said={said} name={video.name} />
          </div>
        </>
      );
    if (!words?.length)
      return <p>No words were found in this video, so there is nothing to pick from.</p>;
    return (
      <Start
        video={video}
        busy={asking}
        problem={problem ?? (job?.status === "failed" ? job.error : null)}
        onStart={() =>
          attempt(() => read(api.smart.highlights.$post({ json: { assetId: video.id } })))
        }
      />
    );
  };
  return (
    // One for every step, so that it knows what to give the focus back to.
    <Dialog open onClose={close} width={640} title={title} description={video.name}>
      {/* Always the same element, or a screen reader does not say what changed. */}
      <p role="status" className={found ? "sr-only" : "text-text-2"}>
        {status()}
      </p>
      {body()}
    </Dialog>
  );
}

/**
 * At the bottom of the dialog, also when what is above them is long. Browsers measure `bottom`
 * from inside the padding of the dialog, so 0 would leave them over the last line.
 */
const Buttons = ({ children }: { children: ReactNode }) => (
  <div className="sticky -bottom-4 -mx-4 mt-2 -mb-4 flex justify-end gap-2 rounded-b-dialog bg-bg-1 px-4 py-4">
    {children}
  </div>
);

/** The last search in this video. `job` is null when there was none. */
function useSearch(assetId: string) {
  const queries = useQueryClient();
  const queryKey = ["moments", assetId];
  const { data, error, refetch } = useQuery({
    queryKey,
    queryFn: async (): Promise<Job | null> => {
      const query = { type: "highlights.find" };
      const jobs = await read(api.assets[":id"].jobs.$get({ param: { id: assetId }, query }));
      return jobs.find((job) => isActive(job) || job.status === "succeeded") ?? jobs[0] ?? null;
    },
    refetchInterval: ({ state }) => !!state.data && isActive(state.data) && 1500,
  });
  return {
    job: data,
    unread: data === undefined ? error : null,
    refetch,
    async setJob(job: Job) {
      // An answer still on its way does not know this one.
      await queries.cancelQueries({ queryKey });
      queries.setQueryData(queryKey, job);
    },
  };
}

function Start({
  video,
  busy,
  problem,
  onStart,
}: {
  video: Video;
  busy: boolean;
  problem: string | null;
  onStart(): void;
}) {
  const price = useQuery({
    queryKey: ["moments-price", video.id],
    queryFn: () => read(api.smart.highlights.estimate.$post({ json: { assetId: video.id } })),
    retry: false,
  });
  return (
    <>
      <p>
        An AI model reads what is said and picks up to 8 parts that work as short clips. You choose
        which ones to use.
      </p>
      {price.data && (
        <p className="mt-2 text-sm text-text-2">Takes {aboutHowLong(price.data.seconds)}.</p>
      )}
      <Problem>{problem ?? price.error?.message}</Problem>
      <Buttons>
        <Button onClick={close}>Cancel</Button>
        {/* Nobody pays a price they have not seen. */}
        <Button look="primary" busy={busy} disabled={!price.data} onClick={onStart}>
          Find moments
          {price.data && <span className="tabular-nums">{dollars(price.data.usd)}</span>}
        </Button>
      </Buttons>
    </>
  );
}

const Problem = ({ children }: { children?: string | null }) =>
  children && (
    <p role="alert" className="mt-2 text-danger text-sm">
      <KeyMessage>{children}</KeyMessage>
    </p>
  );

/** What was found, best first. Each chosen moment becomes a project of its own. */
function Found({
  video,
  moments,
  made,
  make,
}: { video: Video; moments: Moment[] } & ReturnType<typeof useMade>) {
  const [chosen, setChosen] = useState<ReadonlySet<Moment>>(new Set());
  const [shape, setShape] = useState<Shape>("9:16");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const player = useRef<HTMLVideoElement>(null);
  const files = useQuery({
    queryKey: ["moments-file", video.id],
    queryFn: () => read(api.assets[":id"].$get({ param: { id: video.id } })),
  });
  const file = files.data?.files.includes("proxy") ? "proxy" : "original";

  const play = ({ startMs, endMs }: Moment) => {
    playback.getState().pause();
    // The browser stops at the second time by itself.
    player.current!.src = `${fileUrl(video.id, file)}#t=${startMs / 1000},${endMs / 1000}`;
    setProblem(null);
    // What goes wrong is said by `onError`.
    player.current!.play().catch(() => {});
  };
  const start = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await make(
        moments.filter((moment) => chosen.has(moment)),
        shape,
      );
      setChosen(new Set());
    } catch (error) {
      setProblem((error as Error).message);
    }
    setBusy(false);
  };
  const count = chosen.size;
  return (
    <>
      {/* biome-ignore lint/a11y/useMediaCaption: the words are not timed for it, and each moment says what it is about */}
      <video
        ref={player}
        controls
        playsInline
        preload="none"
        aria-label={video.name}
        poster={files.data?.files.includes("thumb") ? fileUrl(video.id, "thumb") : undefined}
        onError={() => setProblem("This video did not load. Try again.")}
        className="aspect-video max-h-[32dvh] w-full rounded-clip bg-bg-0"
      />
      <Problem>{problem}</Problem>
      <p className="mt-3 text-sm text-text-2">
        Each one you choose becomes its own project, with captions. This is free, and your video
        stays as it is.
      </p>
      <ul aria-label="Moments" className="mt-1 flex flex-col divide-y divide-line">
        {moments.map((moment) => (
          <li key={moment.startMs} className="py-2.5">
            <div className="flex items-start gap-2">
              <Checkbox
                className="min-w-0 flex-1 items-start"
                checked={chosen.has(moment)}
                onChange={(on) => {
                  const next = new Set(chosen);
                  if (on) next.add(moment);
                  else next.delete(moment);
                  setChosen(next);
                }}
                label={
                  <span className="min-w-0 wrap-anywhere">
                    <span className="block font-medium">{moment.title}</span>
                    <span className="block text-sm text-text-2">{moment.reason}</span>
                    <span className="block text-sm text-text-3 tabular-nums">
                      {clock(moment.endMs - moment.startMs)} long, from {clock(moment.startMs)}
                    </span>
                  </span>
                }
              />
              <IconButton label={`Play ${moment.title}`} onClick={() => play(moment)}>
                <Play />
              </IconButton>
            </div>
            {made
              .filter((one) => one.startMs === moment.startMs)
              .map((one) => (
                <Made key={one.job.id} title={moment.title} {...one} />
              ))}
          </li>
        ))}
      </ul>
      <Buttons>
        <Select
          label="Shape of the new projects"
          className="mr-auto min-w-0"
          value={shape}
          options={SHAPES}
          onChange={setShape}
        />
        <Button look="primary" busy={busy} disabled={!count} onClick={start}>
          {count > 1 ? `Make ${count} projects` : "Make a project"}
        </Button>
      </Buttons>
    </>
  );
}

interface MadeOne {
  startMs: number;
  shape: Shape;
  job: Job;
}

/** Says how many of the projects are there. Null while there is none. */
function readyOf(made: MadeOne[]) {
  const ready = made.filter(({ job }) => job.status === "succeeded").length;
  if (!ready) return null;
  return made.length === 1
    ? "The project is ready."
    : `${ready} of ${made.length} projects are ready.`;
}

/** The projects made from this video since the page was opened. */
function useMade(assetId: string) {
  const queries = useQueryClient();
  const queryKey = ["moments-made", assetId];
  const known = () => queries.getQueryData<MadeOne[]>(queryKey) ?? [];
  const { data: made = [] } = useQuery({
    queryKey,
    queryFn: () =>
      Promise.all(
        known().map(async (one) =>
          isActive(one.job) ? { ...one, job: await readJob(one.job.id) } : one,
        ),
      ),
    refetchInterval: ({ state }) => !!state.data?.some((one) => isActive(one.job)) && 1500,
    // They stay in view when the dialog is closed and opened again.
    gcTime: Number.POSITIVE_INFINITY,
  });
  return {
    made,
    async make(moments: Moment[], shape: Shape) {
      const clips = moments.map(({ startMs, endMs, title }) => ({ startMs, endMs, title }));
      const jobs = await read(
        api.smart.highlights.projects.$post({ json: { assetId, aspect: shape, clips } }),
      );
      // An answer still on its way does not know the new ones.
      await queries.cancelQueries({ queryKey });
      const started = jobs.map((job, i) => ({ startMs: clips[i]!.startMs, shape, job }));
      const ids = new Set(jobs.map((job) => job.id));
      queries.setQueryData(queryKey, [
        ...known().filter((one) => !ids.has(one.job.id)),
        ...started,
      ]);
    },
  };
}

function Made({ title, shape, job }: MadeOne & { title: string }) {
  const name = SHAPES.find((s) => s.value === shape)!.label;
  const { projectId, note } = (job.result ?? {}) as { projectId?: string; note?: string };
  if (projectId)
    return (
      <p className="mt-1 pl-6 text-sm">
        {name} is ready.{" "}
        <Link
          href={`/project/${projectId}`}
          aria-label={`Open the project ${title}, ${name}`}
          className="font-medium underline underline-offset-2 hover:no-underline"
        >
          Open the project
        </Link>
        {note && <span className="block text-text-2">{note}</span>}
      </p>
    );
  if (isActive(job))
    return (
      <div className="mt-1 flex flex-col gap-1 pl-6 text-sm text-text-2">
        {name}: {job.message ?? "Waiting to start"}
        <Progress value={job.progress} label={`Making ${title}`} />
      </div>
    );
  return (
    <p role="alert" className="mt-1 pl-6 text-danger text-sm">
      {job.error ?? "The project was not made."}
    </p>
  );
}
