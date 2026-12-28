import type { Recipe, RecipeChange } from "@picassio/server/recipe";
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { ApiError } from "../lib/api.ts";
import { Page } from "../pages/page.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { EmptyState } from "../ui/empty-state.tsx";
import { Loading } from "../ui/loading.tsx";
import { Progress } from "../ui/progress.tsx";
import { toast } from "../ui/toast.tsx";
import { MakeIt } from "./make-it.tsx";
import type { Mine, Recreation } from "./recipe.ts";
import { readAgain, useChange, useRecreation, useStory } from "./server.ts";
import { Understood } from "./understood.tsx";
import { Yours } from "./yours.tsx";

const STEPS = [
  { path: "", label: "The video" },
  { path: "yours", label: "Yours" },
  { path: "make", label: "Make it" },
];

/** What every step gets. A change is shown at once and saved. */
export interface StepProps {
  item: Recreation & { recipe: Recipe };
  onChange(change: { recipe: RecipeChange } | { mine: Mine }): void;
}

export function RecreatePage({ id, step = "" }: { id: string; step?: string }) {
  const [, go] = useLocation();
  const { data: item, error, refetch } = useRecreation(id);
  const change = useChange(id);
  const story = useStory(id);
  const save: StepProps["onChange"] = (what) => {
    if ("mine" in what) return story(what.mine);
    change.mutate(what.recipe, {onError: (problem) => toast(problem.message, {kind:"error"})});
  };

  if (!item) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <Page>
        {error ? (
          <EmptyState
            className="py-24"
            title={missing ? "This video is not here" : "The video did not open"}
            hint={missing ? "It may have been deleted. Start again with a link." : error.message}
            action={
              missing ? (
                <Button onClick={() => go("/recreate")}>Choose a video</Button>
              ) : (
                <Button onClick={() => refetch()}>Try again</Button>
              )
            }
          />
        ) : (
          <Loading />
        )}
      </Page>
    );
  }
  const { recipe } = item;
  if (!recipe) return <Reading item={item} onAgain={() => void refetch()} />;
  const at = Math.max(
    0,
    STEPS.findIndex((s) => s.path === step),
  );
  const next = STEPS[at + 1];
  const props = { item: { ...item, recipe }, onChange: save };
  return (
    <Page wide>
      <h1 tabIndex={-1} className="mb-3 truncate font-semibold text-xl">
        {item.name}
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
      {at === 0 && <Understood {...props} />}
      {at === 1 && <Yours {...props} />}
      {at === 2 && (change.isPending ? <Loading /> : <MakeIt {...props} />)}
      {next && (
        <div className="sticky bottom-0 -mx-4 mt-8 -mb-8 flex items-center justify-end gap-3 border-line border-t bg-bg-1 px-4 py-3 sm:-mx-6 sm:px-6">
          <span className="text-sm text-text-2 max-sm:hidden">{change.isPending ? "Saving…" : "Your changes are saved."}</span>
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

function Reading({ item, onAgain }: { item: Recreation; onAgain(): void }) {
  const [busy, setBusy] = useState(false);
  const failed = item.status === "failed";
  return (
    <Page>
      <h1 tabIndex={-1} className="mb-6 truncate font-semibold text-xl">
        {item.name}
      </h1>
      {failed ? (
        <EmptyState
          isError
          className="py-16"
          title="We could not look at this video"
          hint={item.error}
          action={
            <>
              {item.canRetry && <Button
                look="primary"
                busy={busy}
                onClick={async () => {
                  setBusy(true);
                  await readAgain(item.id).catch((error: Error) =>
                    toast(error.message, { kind: "error" }),
                  );
                  onAgain();
                  setBusy(false);
                }}
              >
                Try again
              </Button>}
              <Link
                href="/recreate"
                className="inline-flex h-7 touch:h-11 items-center px-3 font-medium text-text-2 hover:text-text-1"
              >
                Choose another
              </Link>
            </>
          }
        />
      ) : (
        <div role="status" className="flex max-w-140 flex-col gap-2">
          <p className="font-medium">{item.message ?? "Waiting to start"}</p>
          <Progress value={item.progress} label="Looking at the video" />
          <p className="text-text-2">
            This takes a minute or two. You can close this page and come back to it.
          </p>
        </div>
      )}
    </Page>
  );
}
