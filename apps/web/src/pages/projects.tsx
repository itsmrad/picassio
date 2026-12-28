import { Clapperboard, Ellipsis, Film, Scissors } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link } from "wouter";
import { ACCEPT } from "../dock/uploads.ts";
import { projectDownloads } from "../export/project-downloads.ts";
import { ago, length } from "../lib/format.ts";
import { inkOn, onBlack } from "../lib/ink.ts";
import { People } from "../people/people.tsx";
import { Boundary } from "../ui/boundary.tsx";
import { Button } from "../ui/button.tsx";
import { ContextMenu } from "../ui/context-menu.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Input } from "../ui/input.tsx";
import { Menu, type MenuEntry, menuItem } from "../ui/menu.tsx";
import { useActions } from "../ui/shortcuts.ts";
import { DropToStart } from "./drop-to-start.tsx";
import { Page } from "./page.tsx";
import { type ProjectItem, useProjects } from "./project-list.ts";
import { FORMATS, MATCH_FIRST, useCreateProject, useProjectActions } from "./use-projects.ts";

const OpenProjectDialog = lazy(async () => ({
  default: (await import("./open-project-dialog.tsx")).OpenProjectDialog,
}));

/** With fewer projects than this, looking is quicker than searching. */
const SEARCH_FROM = 8;

export function ProjectsPage() {
  const projects = useProjects();
  const create = useCreateProject();
  const picker = useRef<HTMLInputElement>(null);
  const projectPicker = useRef<HTMLInputElement>(null);
  const [opening, setOpening] = useState<File[] | null>(null);
  const [search, setSearch] = useState("");
  const all = projects.data ?? [];
  const words = search.trim().toLowerCase();
  const found = all.filter((project) => project.name.toLowerCase().includes(words));

  const startFrom = (files: File[]) => {
    if (files.length && !create.isPending) create.mutate({ ...MATCH_FIRST, files });
  };
  const dropped = (files: File[]) => {
    if (opening) return;
    if (files.some((file) => /\.(zip|json)$/i.test(file.name))) setOpening(files);
    else startFrom(files);
  };
  const shapes = [MATCH_FIRST, ...FORMATS];
  const formats = shapes.map((format) => ({
    label: `New project: ${format.label}`,
    group: "Projects",
    run: () => create.mutate(format),
  }));
  const fromWords = {
    label: "New project: From words",
    group: "Projects",
    run: () => create.mutate({ ...FORMATS[1]!, brief: true }),
  };
  const fromFiles = {
    label: "New project: From my files",
    group: "Projects",
    run: () => picker.current?.click(),
  };
  const fromProjectFile = {
    label: "New project: Open a project file",
    group: "Projects",
    run: () => projectPicker.current?.click(),
  };
  useActions([...formats, fromWords, fromFiles, fromProjectFile]);
  const newProject = (
    <Menu
      align="end"
      items={[
        ...formats.map((action, i) => ({ ...menuItem(action), label: shapes[i]!.label })),
        "separator",
        { ...menuItem(fromWords), label: "From words" },
        { ...menuItem(fromFiles), label: "From my files" },
        { ...menuItem(fromProjectFile), label: "Open a project file" },
      ]}
    >
      <Button
        look={projects.data?.length === 0 ? "secondary" : "primary"}
        busy={create.isPending}
        // A menu opens before the click that `busy` stops.
        disabled={create.isPending}
      >
        New project
      </Button>
    </Menu>
  );

  return (
    <Page wide>
      <input
        ref={projectPicker}
        type="file"
        multiple
        accept=".zip,.json,video/*,audio/*,image/*"
        aria-label="Project file"
        className="hidden"
        onChange={({ target }) => {
          if (target.files?.length) setOpening([...target.files]);
          target.value = "";
        }}
      />
      {opening && (
        <Boundary>
          <Suspense>
            <OpenProjectDialog
              files={opening}
              onChooseAgain={() => projectPicker.current?.click()}
              onClose={() => setOpening(null)}
            />
          </Suspense>
        </Boundary>
      )}
      <DropToStart onFiles={dropped} />
      <input
        ref={picker}
        type="file"
        multiple
        accept={ACCEPT}
        aria-label="Files for a new project"
        className="hidden"
        onChange={({ target }) => {
          startFrom([...(target.files ?? [])]);
          target.value = "";
        }}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2 touch:-mt-2">
        <h1 tabIndex={-1} className="flex-1 font-semibold text-xl">
          Projects
        </h1>
        {all.length >= SEARCH_FROM && (
          <Input
            type="search"
            aria-label="Search projects"
            placeholder="Search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="max-w-50 max-sm:order-last max-sm:max-w-none"
          />
        )}
        <Link
          href="/bin"
          className="inline-flex h-7 items-center touch:h-11 rounded-control px-3 font-medium text-text-2 hover:bg-bg-3 hover:text-text-1"
        >
          Bin
        </Link>
        {newProject}
      </div>

      <ul
        aria-label="Other ways to start"
        className="mb-6 grid gap-3 sm:grid-cols-2"
      >
        <li>
          <Link
            href="/recreate"
            className="flex h-full items-center gap-3 rounded-control bg-bg-2 px-4 py-3 hover:bg-bg-3"
          >
            <Clapperboard aria-hidden className="size-4 shrink-0 text-text-2" />
            <span className="min-w-0">
              <span className="block font-medium">Make a video like this one</span>
              <span className="block text-sm text-text-2">
                Paste a link or drop a video you like, and make your own.
              </span>
            </span>
          </Link>
        </li>
      <li>
      <Link
        href="/clips"
        className="flex h-full items-center gap-3 rounded-control bg-bg-2 px-4 py-3 hover:bg-bg-3"
      >
        <Scissors aria-hidden className="size-4 shrink-0 text-text-2" />
        <span className="min-w-0">
          <span className="block font-medium">Make clips from a long video</span>
          <span className="block text-sm text-text-2">
            Turn a talk or a stream into short clips with captions.
          </span>
        </span>
      </Link>
      </li>
      </ul>

      {projects.error && !projects.data && (
        <EmptyState
          className="py-24"
          title="Your projects did not load"
          hint={projects.error.message}
          action={<Button onClick={() => projects.refetch()}>Try again</Button>}
        />
      )}
      {projects.isPending && <Loading />}
      {projects.data?.length === 0 && (
        <EmptyState
          className="py-24"
          title="Make your first video"
          hint="Open the sample to see how the editor works, write what your video is about, or drop your videos, pictures, and music here."
          action={
            <>
              <Button
                look="primary"
                busy={create.isPending}
                onClick={() => create.mutate({ ...FORMATS[0]!, sample: true })}
              >
                Open the sample
              </Button>
              <Button busy={create.isPending} onClick={fromWords.run}>
                Start from words
              </Button>
            </>
          }
        />
      )}
      {all.length > 0 && found.length === 0 && (
        <EmptyState
          className="py-24"
          title={`No project is called "${search.trim()}"`}
          action={<Button onClick={() => setSearch("")}>Show all projects</Button>}
        />
      )}
      <ul className={GRID}>
        {found.map((project) => (
          <ProjectCell key={project.id} project={project} />
        ))}
      </ul>
    </Page>
  );
}

const GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-4 sm:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-y-6";

/** Grey cells, but only when loading is slow enough to notice. */
const Loading = () => (
  <div role="status" aria-label="Loading projects" className={`${GRID} animate-late`}>
    {["a", "b", "c", "d", "e"].map((key) => (
      <div key={key} className="h-48 rounded-control bg-bg-0" />
    ))}
  </div>
);

function ProjectCell({ project }: { project: ProjectItem }) {
  const actions = useProjectActions();
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [people, setPeople] = useState(false);
  const options = useRef<HTMLButtonElement>(null);
  const { role } = project;
  const items: MenuEntry[] = [
    role !== "viewer" && {
      label: "Rename",
      movesFocus: true,
      onSelect: () => setRenaming(true),
    },
    { label: "People", onSelect: () => setPeople(true) },
    { label: "Duplicate", onSelect: () => void actions.duplicate(project.id) },
    "separator",
    ...projectDownloads(project),
    role === "owner" && "separator",
    role === "owner" && { label: "Move to bin", danger: true, onSelect: () => setRemoving(true) },
  ];
  const href = `/project/${project.id}`;
  return (
    <>
      <ContextMenu items={() => items}>
        <li className="group relative min-w-0">
          <Link
            href={href}
            tabIndex={-1}
            aria-hidden
            className="mb-2 grid h-48 place-items-center overflow-hidden rounded-control bg-bg-0 p-3 transition-colors duration-80 group-hover:bg-bg-3"
          >
            <Frame project={project} />
          </Link>
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              {renaming ? (
                <NameInput
                  name={project.name}
                  onDone={(name, byKey) => {
                    // The field goes first, so that losing the focus does not end it again.
                    flushSync(() => setRenaming(false));
                    if (byKey) options.current?.focus();
                    if (name) void actions.rename(project, name);
                  }}
                />
              ) : (
                <Link href={href} title={project.name} className="block truncate font-medium">
                  {project.name}
                </Link>
              )}
              <p className="truncate text-sm text-text-2">
                {role !== "owner" && (role === "viewer" ? "View only, " : "Shared, ")}
                {project.durationMs > 0 && `${length(project.durationMs)}, `}
                {ago(project.updatedAt)}
              </p>
            </div>
            <Menu align="end" items={items}>
              <button
                ref={options}
                type="button"
                aria-label={`Options for ${project.name}`}
                className="-mr-1.5 grid size-7 shrink-0 place-items-center rounded-control text-text-2 hover:bg-bg-3 hover:text-text-1 data-[state=open]:bg-bg-3 touch:size-11"
              >
                <Ellipsis aria-hidden className="size-4" />
              </button>
            </Menu>
          </div>
        </li>
      </ContextMenu>
      {people && (
        <People
          project={project}
          onClose={() => setPeople(false)}
          onLeft={() => {
            setPeople(false);
            void actions.refresh();
          }}
        />
      )}
      <Dialog
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Move "${project.name}" to the bin?`}
        description="You can bring it back from the bin for 7 days."
        footer={
          <>
            <Button onClick={() => setRemoving(false)}>Cancel</Button>
            <Button look="danger" onClick={() => void actions.remove(project)}>
              Move to bin
            </Button>
          </>
        }
      />
    </>
  );
}

/** The first picture of the project, in the project's own shape. */
function Frame({ project: { canvas, coverAssetId } }: { project: ProjectItem }) {
  const [broken, setBroken] = useState(false);
  const shape = canvas.width / canvas.height;
  return (
    <div
      style={{
        aspectRatio: shape,
        // The cell is 168 pixels high inside its padding.
        width: `min(100%, ${168 * shape}px)`,
        backgroundColor: onBlack(canvas.background),
      }}
      className="grid place-items-center overflow-hidden rounded-clip outline outline-line"
    >
      {coverAssetId && !broken ? (
        <img
          alt=""
          loading="lazy"
          src={`/api/assets/${coverAssetId}/files/thumb`}
          onError={() => setBroken(true)}
          className="size-full object-cover"
        />
      ) : (
        <Film
          aria-hidden
          className="size-5 opacity-40"
          color={inkOn(canvas.background)}
          strokeWidth={1.5}
        />
      )}
    </div>
  );
}

interface NameInputProps {
  name: string;
  /** `null` keeps the old name. `byKey` when Enter or Escape ended it, not a click elsewhere. */
  onDone(name: string | null, byKey: boolean): void;
}
function NameInput({ name, onDone }: NameInputProps) {
  const [typed, setTyped] = useState(name);
  const keep = (byKey: boolean) => {
    const next = typed.trim();
    onDone(next && next !== name ? next : null, byKey);
  };
  return (
    <Input
      size="sm"
      aria-label="Project name"
      maxLength={200}
      autoFocus
      value={typed}
      onFocus={(event) => event.target.select()}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={() => keep(false)}
      onKeyDown={(event) => {
        if (event.key === "Enter") keep(true);
        if (event.key === "Escape") onDone(null, true);
      }}
      className="-ml-2"
    />
  );
}
