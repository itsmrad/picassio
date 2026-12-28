import { ChevronLeft, Ellipsis } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, Redirect, useLocation } from "wouter";
import { ApiError } from "../lib/api.ts";
import { Page } from "../pages/page.tsx";
import { NameInput } from "../pages/project-parts.tsx";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Field } from "../ui/field.tsx";
import { focusHeading } from "../ui/focus-heading.ts";
import { Input } from "../ui/input.tsx";
import { Loading } from "../ui/loading.tsx";
import { Menu, type MenuEntry } from "../ui/menu.tsx";
import { usePageTitle } from "../ui/use-page-title.ts";
import { EpisodeList } from "./episode-list.tsx";
import { type Series, seriesPath, useAddEpisode, useSeriesActions, useSeriesOf } from "./server.ts";

/** The series of a project, with their episodes in the order of the story. */
export function SeriesPage({ projectId }: { projectId: string }) {
  const [, go] = useLocation();
  const { data, error, isPending, refetch } = useSeriesOf(projectId);
  const [making, setMaking] = useState(false);
  const mayEdit = !!data && data.project.role !== "viewer";
  usePageTitle(data ? `Series in ${data.project.name}` : "Series");

  // Whoever comes back from an episode finds the list where that episode is.
  const isLoaded = !!data;
  useEffect(() => {
    if (!isLoaded || !location.hash) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [isLoaded]);

  // An episode has no series of its own. It is in one.
  if (data && data.project.rootId !== projectId) {
    return <Redirect replace to={seriesPath(data.project.rootId, projectId)} />;
  }

  const missing = error instanceof ApiError && error.status === 404;
  return (
    <Page wide>
      {data && (
        <Link
          href={`/project/${projectId}`}
          className="-ml-1 mb-1 inline-flex max-w-full items-center gap-1 rounded-control pr-2 text-text-2 hover:text-text-1 touch:-mt-4 touch:h-11"
        >
          <ChevronLeft aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{data.project.name}</span>
        </Link>
      )}
      <header className="mb-6 flex items-center gap-2">
        <h1 tabIndex={-1} className="flex-1 font-semibold text-xl">
          Series
        </h1>
        {mayEdit && data.series.length > 0 && (
          <Button onClick={() => setMaking(true)}>New series</Button>
        )}
      </header>
      {isPending && <Loading what="series" />}
      {error && !data && (
        <EmptyState
          isError
          className="py-24"
          title={missing ? "This project does not exist" : "The series did not load"}
          hint={missing ? "It may be in the bin, or its owner took you out of it." : error.message}
          action={
            missing ? (
              <Button onClick={() => go("/")}>All projects</Button>
            ) : (
              <Button onClick={() => refetch()}>Try again</Button>
            )
          }
        />
      )}
      {data?.series.length === 0 && (
        <EmptyState
          className="py-24"
          title="No series yet"
          hint={
            mayEdit
              ? "A series keeps episodes in order. Each episode is a video of its own."
              : "Whoever can edit this project can make one."
          }
          action={
            mayEdit && (
              <Button look="primary" onClick={() => setMaking(true)}>
                New series
              </Button>
            )
          }
        />
      )}
      <div className="grid grid-cols-1 gap-12">
        {data?.series.map((series) => (
          <SeriesPart key={series.id} {...{ projectId, series, role: data.project.role }} />
        ))}
      </div>
      <NewSeries projectId={projectId} open={making} onClose={() => setMaking(false)} />
    </Page>
  );
}

function NewSeries(props: { projectId: string; open: boolean; onClose(): void }) {
  const { projectId, open, onClose } = props;
  const { create } = useSeriesActions();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setName("");
    setError(null);
    onClose();
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) return setError("Give the series a name.");
    setBusy(true);
    if (await create(projectId, name.trim())) close();
    setBusy(false);
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title="New series"
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button look="primary" type="submit" form="new-series" busy={busy}>
            Create series
          </Button>
        </>
      }
    >
      <form id="new-series" onSubmit={submit} noValidate>
        <Field label="Name" error={error}>
          <Input
            autoFocus
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}

interface PartProps {
  projectId: string;
  series: Series;
  role: "owner" | "editor" | "viewer";
}
function SeriesPart({ projectId, series, role }: PartProps) {
  const { id, name, episodes } = series;
  const actions = useSeriesActions();
  const add = useAddEpisode(id);
  const [naming, setNaming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const options = useRef<HTMLButtonElement>(null);
  const mayEdit = role !== "viewer";
  const count = episodes.length === 1 ? "1 episode" : `${episodes.length} episodes`;
  const lastSeason = episodes.at(-1)?.season ?? 0;
  const addTo = (season?: number) =>
    add.mutate(season, { onSuccess: (episode) => setNaming(episode.id) });
  const items: MenuEntry[] = [
    { label: "Rename", movesFocus: true, onSelect: () => setRenaming(true) },
    episodes.length > 0 && { label: "Add season", onSelect: () => addTo(lastSeason + 1) },
    role === "owner" && "separator",
    role === "owner" && { label: "Move to bin", danger: true, onSelect: () => setRemoving(true) },
  ];
  return (
    <section aria-label={name}>
      <header className="mb-2 flex items-center gap-2">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <NameInput
              name={name}
              label="Series name"
              onDone={(next, byKey) => {
                // The field goes first, so that losing the focus does not end it again.
                flushSync(() => setRenaming(false));
                if (byKey) options.current?.focus();
                if (next) void actions.rename(series, next);
              }}
            />
          ) : (
            <h2 className="truncate font-semibold text-lg" title={name}>
              {name}
            </h2>
          )}
          {episodes.length > 0 && <p className="text-sm text-text-2">{count}</p>}
        </div>
        {mayEdit && (
          <>
            <Button busy={add.isPending} onClick={() => addTo()}>
              Add episode
            </Button>
            <Menu align="end" items={items}>
              <button
                ref={options}
                type="button"
                aria-label={`Options for ${name}`}
                className="grid size-7 shrink-0 place-items-center rounded-control text-text-2 hover:bg-bg-3 hover:text-text-1 data-[state=open]:bg-bg-3 touch:size-11"
              >
                <Ellipsis aria-hidden className="size-4" />
              </button>
            </Menu>
          </>
        )}
      </header>
      {episodes.length ? (
        <EpisodeList {...{ projectId, series, role, naming }} onNamed={() => setNaming(null)} />
      ) : (
        <p className="border-line border-y py-6 text-center text-text-2">
          {mayEdit ? "No episodes yet. Add the first one." : "No episodes yet."}
        </p>
      )}
      <Dialog
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Move "${name}" to the bin?`}
        description="Its episodes go with it. You can bring all of it back from the bin for 7 days."
        footer={
          <>
            <Button onClick={() => setRemoving(false)}>Cancel</Button>
            <Button
              look="danger"
              onClick={async () => {
                setRemoving(false);
                if (await actions.remove(series)) focusHeading();
              }}
            >
              Move to bin
            </Button>
          </>
        }
      />
    </section>
  );
}
