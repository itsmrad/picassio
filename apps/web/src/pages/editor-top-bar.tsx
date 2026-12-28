import { ChevronDown, ChevronLeft, Redo2, Undo2, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { usePossibleSteps } from "../editor/history.ts";
import { useEditor } from "../editor/store.ts";
import { ExportButton } from "../export/export-button.tsx";
import { helpAction } from "../help/help-dialog.tsx";
import { api, read } from "../lib/api.ts";
import { themeActions, useTheme } from "../lib/theme.ts";
import { People } from "../people/people.tsx";
import { placeOf, seriesPath, useOneSeries } from "../series/server.ts";
import { settingsActions } from "../settings/names.ts";
import { findAction } from "../ui/command-menu.tsx";
import { cx } from "../ui/cx.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Menu, menuItem } from "../ui/menu.tsx";
import { type Action, asButton, useActions } from "../ui/shortcuts.ts";
import { toast } from "../ui/toast.tsx";
import { History } from "./editor-history.tsx";
import { useProjectFinder } from "./project-finder.ts";
import { useLeave } from "./use-leave.ts";

export function TopBar({ view = [] }: { view?: Action[] }) {
  const leave = useLeave();
  const name = useEditor((s) => s.name);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const isViewer = useEditor((s) => s.role === "viewer");
  // The menu shows which theme is on.
  useTheme((s) => s.theme);
  const projectId = useEditor((s) => s.projectId);
  const seriesId = useEditor((s) => s.seriesId);
  const series = useOneSeries(seriesId).data;
  const episode = series?.episodes.find((one) => one.id === projectId);
  const projects = { label: "All projects", group: "Editor", run: () => leave() };
  const toSeries = {
    label: seriesId ? "Back to the series" : "Series",
    group: "Editor",
    // Until its series is known, the project list is the way out.
    run: () =>
      leave(seriesId ? series && seriesPath(series.project.id, projectId) : seriesPath(projectId)),
  };
  const found = usePossibleSteps();
  const possible = isViewer ? { undo: false, redo: false } : found;
  const back = {
    label: "Undo",
    group: "Editor",
    keys: ["mod+z"],
    run: () => void undo(),
    blocked: () => !possible.undo && "Nothing to undo",
  };
  const again = {
    label: "Redo",
    group: "Editor",
    keys: ["mod+shift+z"],
    run: () => void redo(),
    blocked: () => !possible.redo && "Nothing to redo",
  };
  const settings = { label: "Settings", group: "Editor", run: () => leave("/settings") };
  const [showsPeople, setShowsPeople] = useState(false);
  // The people of an episode are those of the project that its series is in.
  const peopleOf = series?.project ?? { id: projectId, name };
  const people = { label: "People", group: "Editor", run: () => setShowsPeople(true) };
  useActions([back, again, projects, toSeries, people, settings, ...settingsActions(leave)]);
  useProjectFinder(leave, projectId);

  return (
    <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-1 bg-bg-1 pr-4 pl-2 max-md:gap-0 max-md:px-0">
      <h1 tabIndex={-1} className="sr-only">
        {name}
      </h1>
      <IconButton {...asButton(seriesId ? toSeries : projects)}>
        <ChevronLeft />
      </IconButton>
      <ProjectName />
      {series && episode && (
        <span className="max-w-60 truncate text-sm text-text-2 max-lg:hidden">
          {series.name}, {placeOf(episode, series.episodes)}
        </span>
      )}
      <Menu
        items={[
          menuItem(findAction),
          menuItem(people),
          menuItem(toSeries),
          !!seriesId && menuItem(projects),
          menuItem(helpAction),
          ...view.map(menuItem),
          "separator",
          { label: "Theme", items: themeActions.map(menuItem) },
          menuItem(settings),
        ]}
      >
        <button
          type="button"
          aria-label="View options"
          className="grid size-6 place-items-center rounded-control text-text-2 touch:size-11 hover:bg-bg-3 data-[state=open]:bg-bg-3"
        >
          <ChevronDown aria-hidden className="size-3" />
        </button>
      </Menu>
      {isViewer ? (
        <span className="mr-2 ml-1 text-sm text-text-2">View only</span>
      ) : (
        <>
          <SaveState />
          <span aria-hidden className="mx-2 h-4 w-px bg-bg-3 max-md:hidden" />
          <IconButton {...asButton(back)} off={back.blocked() || undefined}>
            <Undo2 />
          </IconButton>
          <IconButton {...asButton(again)} off={again.blocked() || undefined}>
            <Redo2 />
          </IconButton>
          <History />
        </>
      )}
      <span className="flex-1 max-md:hidden" />
      {/* On a phone it is in the menu beside the name. */}
      <IconButton {...asButton(people)} className="max-md:hidden">
        <Users />
      </IconButton>
      {showsPeople && (
        <People project={peopleOf} onClose={() => setShowsPeople(false)} onLeft={() => leave()} />
      )}
      {!isViewer && <ExportButton />}
    </header>
  );
}

const STATES = {
  saved: "Saved",
  saving: "Saving",
  offline: "Not saved. No connection, keep this tab open.",
  "signed-out": "Not saved. Sign in again, keep this tab open.",
};
const SaveState = () => {
  const status = useEditor((s) => s.status);
  const stuck = status === "offline" || status === "signed-out";
  return (
    <span
      className={cx(
        // As wide as "Saving", so that the buttons after it stay still.
        "ml-1 min-w-9 text-sm",
        // On a phone there is room for the warning only, on its own line, so that all of it can be read.
        stuck
          ? "text-warn max-md:order-last max-md:ml-0 max-md:w-full max-md:p-3 max-md:pt-0"
          : "text-text-3 max-md:sr-only",
      )}
    >
      {/* Only trouble is read out. "Saved" would be, after every edit. */}
      <span role="status">{stuck && STATES[status]}</span>
      {!stuck && STATES[status]}
    </span>
  );
};

/** Click to rename. Enter keeps the new name, Escape does not. */
function ProjectName() {
  const id = useEditor((s) => s.projectId);
  const name = useEditor((s) => s.name);
  const setName = useEditor((s) => s.setName);
  const isViewer = useEditor((s) => s.role === "viewer");
  const [typed, setTyped] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useActions(
    isViewer
      ? []
      : [{ label: "Rename the project", group: "Editor", run: () => field.current?.focus() }],
  );
  useEffect(() => {
    document.title = `${name} - Picassio`;
    return () => {
      document.title = "Picassio";
    };
  }, [name]);

  const finish = async () => {
    const next = typed?.trim();
    setTyped(null);
    if (!next || next === name) return;
    setName(next);
    try {
      await read(api.projects[":id"].$patch({ param: { id }, json: { name: next } }));
    } catch (error) {
      setName(name);
      toast((error as Error).message, { kind: "error" });
    }
  };
  return (
    <input
      ref={field}
      aria-label={useEditor((s) => s.seriesId) ? "Episode name" : "Project name"}
      maxLength={200}
      readOnly={isViewer}
      value={typed ?? name}
      onFocus={(event) => !isViewer && event.target.select()}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          // Puts the old name back first, so that blur does not save the new one.
          flushSync(() => setTyped(null));
          event.currentTarget.blur();
        }
      }}
      className="field-sizing-content h-7 min-w-8 max-w-80 truncate rounded-control px-1.5 font-semibold hover:bg-bg-2 focus:bg-bg-2 touch:h-11 max-md:max-w-none max-md:flex-1"
    />
  );
}
