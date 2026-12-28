import type { Recipe, RecipeChange } from "@picassio/server/recipe";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { dollars } from "../chat/words.ts";
import { ApiError } from "../lib/api.ts";
import { useKept } from "../lib/kept.ts";
import { Page } from "../pages/page.tsx";
import {
  changeStyle,
  type Example,
  isSaved,
  retryExample,
  type Style,
  useJob,
} from "../styles-ui/server.ts";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { EmptyState } from "../ui/empty-state.tsx";
import { Loading } from "../ui/loading.tsx";
import { Progress } from "../ui/progress.tsx";
import { MakeIt } from "./make-it.tsx";
import { type Mine, NOTHING_YET } from "./recipe.ts";
import { isUnnamed, pictureOf, useCorrect, useReadingPrice, useRecreation } from "./server.ts";
import { Understood } from "./understood.tsx";
import { Yours } from "./yours.tsx";

const STEPS = [
  { path: "", label: "The video" },
  { path: "yours", label: "Yours" },
  { path: "make", label: "Make it" },
];

/** What every step gets. */
export interface StepProps {
  item: {
    styleId: string;
    videoId: string;
    recipe: Recipe;
    mine: Mine;
    picture(shotId: string): string;
  };
  /** `now` is what the server will make of it, to show at once. */
  onCorrect(change: RecipeChange, now: Partial<Recipe>): void;
  /** Gets the newest one, because an upload can end after more was typed. */
  onMine(change: (mine: Mine) => Mine): void;
}

export function RecreatePage({ id, step = "" }: { id: string; step?: string }) {
  const [, go] = useLocation();
  const { style, video, analysis, recipe } = useRecreation(id);
  const { data, error } = style;
  if (!data) {
    const missing = !isSaved(id) || (error instanceof ApiError && error.status === 404);
    return (
      <Page>
        {missing || error ? (
          <EmptyState
            className="py-24"
            title={missing ? "This video is not here" : "The video did not open"}
            hint={missing ? "It may have been deleted. Start again with a link." : error?.message}
            action={
              missing ? (
                <Button onClick={() => go("/recreate")}>Choose a video</Button>
              ) : (
                <Button onClick={() => style.refetch()}>Try again</Button>
              )
            }
          />
        ) : (
          <Loading />
        )}
      </Page>
    );
  }
  if (video && recipe) return <Steps style={data} video={video} recipe={recipe} step={step} />;
  const loading = video?.hasRecipe && analysis.isPending;
  return (
    <Page>
      <h1 tabIndex={-1} className="mb-6 truncate font-semibold text-xl">
        {data.name}
      </h1>
      {video?.hasRecipe && analysis.error ? (
        <EmptyState
          isError
          title="The shots did not load"
          hint={analysis.error.message}
          action={<Button onClick={() => void analysis.refetch()}>Try again</Button>}
        />
      ) : loading ? (
        <Loading />
      ) : (
        <Reading styleId={id} video={video} onRetry={() => style.refetch()} />
      )}
    </Page>
  );
}

function Steps(props: { style: Style; video: Example; recipe: Recipe; step: string }) {
  const { style, video, recipe, step } = props;
  const { id, name } = style;
  const [, go] = useLocation();
  const [mine, setMine] = useMine(video.id);
  const correct = useCorrect(id, video);
  useName(style, recipe.kind);
  const at = Math.max(
    0,
    STEPS.findIndex((s) => s.path === step),
  );
  const next = STEPS[at + 1];
  const steps: StepProps = {
    item: {
      ...{ styleId: id, videoId: video.id, recipe, mine },
      picture: (shotId) => pictureOf(id, video.id, shotId),
    },
    onCorrect: correct,
    onMine: setMine,
  };
  return (
    <Page wide>
      <h1 tabIndex={-1} className="mb-3 truncate font-semibold text-xl">
        {isUnnamed(name) ? shortKind(recipe.kind) : name}
      </h1>
      <nav aria-label="Steps" className="mb-6 border-line border-b">
        <ol className="flex gap-5">
          {STEPS.map(({ path, label }, i) => (
            <li key={path}>
              <Link
                href={`/recreate/${id}${path && `/${path}`}`}
                aria-current={i === at ? "step" : undefined}
                className={cx(
                  "-mb-px inline-flex touch:min-h-11 items-center gap-1.5 border-b-2 py-2 font-medium",
                  i === at
                    ? "border-text-1 text-text-1"
                    : "border-transparent text-text-2 hover:text-text-1",
                )}
              >
                <span aria-hidden className="text-text-2">
                  {i + 1}
                </span>
                {label}
              </Link>
            </li>
          ))}
        </ol>
      </nav>
      {/* A new step starts at its top, also for the keyboard. */}
      <Step key={at} moved={at > 0}>
        {at === 0 && <Understood {...steps} />}
        {at === 1 && <Yours {...steps} />}
        {at === 2 && <MakeIt {...steps} />}
      </Step>
      {next && (
        <div className="sticky bottom-0 -mx-4 mt-8 -mb-8 flex items-center justify-end gap-3 border-line border-t bg-bg-1 px-4 py-3 sm:-mx-6 sm:px-6">
          <Button
            look="primary"
            size="lg"
            className="max-sm:flex-1"
            onClick={() => go(`/recreate/${id}/${next.path}`)}
          >
            {at === 0 ? "Next: make it yours" : "Next: see the price"}
          </Button>
        </div>
      )}
    </Page>
  );
}

function Step({ moved, children }: { moved: boolean; children: React.ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moved) return;
    top.current?.focus({ preventScroll: true });
    top.current?.closest("main")?.scrollTo(0, 0);
  }, [moved]);
  return (
    <div ref={top} tabIndex={-1} className="outline-none">
      {children}
    </div>
  );
}

/** Kept on this device, so that leaving and coming back loses nothing. */
function useMine(videoId: string): [Mine, StepProps["onMine"]] {
  const [kept, keep] = useKept<string>(`picassio.recreate.${videoId}`, "");
  let mine = NOTHING_YET;
  try {
    mine = { ...NOTHING_YET, ...JSON.parse(kept || "{}") };
  } catch {}
  const newest = useRef(mine);
  return [
    mine,
    (change) => {
      newest.current = change(newest.current);
      keep(JSON.stringify(newest.current));
    },
  ];
}

const shortKind = (kind: string) => (kind.length > 80 ? `${kind.slice(0, 79).trim()}…` : kind);

/** Names the style after the kind of video, unless the person has named it. */
function useName({ id, name }: Style, kind: string) {
  const first = useRef(kind);
  useEffect(() => {
    if (isUnnamed(name)) void changeStyle(id, { name: shortKind(first.current) }).catch(() => {});
  }, [id, name]);
}

function Reading({
  styleId,
  video,
  onRetry,
}: {
  styleId: string;
  video: Example | undefined;
  onRetry(): Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [, go] = useLocation();
  const { data: job } = useJob(video?.jobId ?? "");
  const price = useReadingPrice();
  if (!video) {
    return (
      <EmptyState
        className="py-16"
        title="There is no video here"
        hint="It was removed. Start again with a link or a file."
        action={<Button onClick={() => go("/recreate")}>Choose a video</Button>}
      />
    );
  }
  const working = job
    ? job.status === "queued" || job.status === "running"
    : video.status === "waiting" || video.status === "analysing";
  if (working) {
    return (
      <div role="status" className="flex max-w-140 flex-col gap-2">
        <p className="font-medium">{job?.message ?? "Waiting to start"}</p>
        <Progress value={job?.progress ?? 0} label="Looking at the video" />
        <p className="text-text-2">
          This takes a minute or two. You can close this page and come back to it.
        </p>
      </div>
    );
  }
  const why = refused ?? video.error ?? job?.error ?? video.notes.join(" ");
  return (
    <EmptyState
      isError
      className="py-16"
      title="We could not read this video"
      hint={
        <>
          {why || "Try again, or choose another one."}
          {video.costUsd > 0 && ` It has cost ${dollars(video.costUsd)}.`}
        </>
      }
      action={
        <>
          {video.canRetry && (
            <Button
              look="primary"
              busy={busy}
              disabled={!price.data}
              onClick={async () => {
                setBusy(true);
                setRefused(null);
                try {
                  await retryExample(styleId, video.id);
                  await onRetry();
                } catch (error) {
                  setRefused((error as Error).message);
                }
                setBusy(false);
              }}
            >
              Try again{price.data && `, ${price.data}`}
            </Button>
          )}
          <Button onClick={() => go("/recreate")}>Choose another</Button>
        </>
      }
    />
  );
}
