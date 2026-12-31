import { projectDurationMs } from "@picassio/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type CSSProperties, lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { Group, Panel, type PanelSize, Separator, usePanelRef } from "react-resizable-panels";
import { useLocation } from "wouter";
import { useAssetNews } from "../dock/assets.ts";
import { Dock } from "../dock/dock.tsx";
import { useWatchedFiles } from "../dock/import.ts";
import { forgetDraft } from "../dock/kept-draft.ts";
import { startDock, startsWithBrief, useDock } from "../dock/open.ts";
import { useRecordings } from "../dock/recording.ts";
import { playback } from "../editor/playback.ts";
import {
  createEditor,
  type Editor,
  EditorContext,
  isStillHere,
  useEditor,
} from "../editor/store.ts";
import { ApiError, api, auth, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { openKeys, saysSettings } from "../settings/key-link.tsx";
import { useDroppedFiles, useNoFiles } from "../timeline/drop.ts";
import { Timeline } from "../timeline/timeline.tsx";
import { NOT_PHONE } from "../timeline/view.ts";
import { Boundary } from "../ui/boundary.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { EmptyState } from "../ui/empty-state.tsx";
import { focusHeading } from "../ui/focus-heading.ts";
import { type Action, useActions } from "../ui/shortcuts.ts";
import { Spinner } from "../ui/spinner.tsx";
import { toast } from "../ui/toast.tsx";
import { TopBar } from "./editor-top-bar.tsx";

// Larger than the rest of the editor. The timeline does not wait for them, and they do not wait for
// the project.
const loadChat = () => import("../chat/chat-panel.tsx");
const loadPreview = () => import("../preview/preview.tsx");
const ChatPanel = lazy(async () => ({ default: (await loadChat()).ChatPanel }));
const Preview = lazy(async () => ({ default: (await loadPreview()).Preview }));
for (const load of [loadChat, loadPreview]) load().catch(() => {});

export default function EditorPage({ projectId }: { projectId: string }) {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const [editor, setEditor] = useState<Editor | null>(null);
  /** The person was taken out of the project, or it went to the bin, while it was open. */
  const [ended, setEnded] = useState(false);
  const me = auth.useSession().data?.user.id;
  const [userId] = useState(me ?? "");
  const project = useQuery({
    queryKey: ["project", projectId],
    queryFn: () => read(api.projects[":id"].$get({ param: { id: projectId } })),
    // Only the first copy is used. From then on the editor keeps itself up to date.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });

  useEffect(() => {
    if (!project.data || ended) return;
    const { role } = project.data;
    const opened = createEditor({ ...project.data, userId });
    startDock(!project.data.doc.tracks.some((track) => track.clips.length));
    playback.getState().pause();
    playback.getState().seek(0);
    const { catchUp, setName } = opened.getState();
    /** Null when it answers that there is no such project for whoever is signed in. */
    const readAgain = () =>
      read(api.projects[":id"].$get({ param: { id: projectId } })).catch((error) => {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      });
    const checkAccess = async () => {
      let now = await readAgain();
      if (!now) {
        // Someone else signed in: the page asks this person to come back, and keeps their edits.
        if (!(await isStillHere(userId))) return;
        now = await readAgain();
      }
      if (!now) return setEnded(true);
      if (now.role === role) return;
      toast(
        now.role === "viewer"
          ? "The owner changed what you can do. You can only view this project now."
          : "The owner changed what you can do. You can edit this project now.",
      );
      // Opens it again, with what they may do from now on.
      queries.setQueryData(["project", projectId], now);
    };
    // Without an answer the stream of events tries again, and this with it.
    const check = () => void checkAccess().catch(() => {});
    const stop = listen(
      projectId,
      {
        "project.revision": (event) => void catchUp(event.revision as number),
        "project.renamed": (event) => setName(event.name as string),
        // The last word of a stream that ends names only the project of this page.
        "project.access": ({ id, episodes = [] }) =>
          [id, ...(episodes as string[])].includes(projectId) && check(),
      },
      () => void catchUp(),
      // The computer may have slept while the person was removed.
      check,
    );
    setEditor(opened);
    return () => {
      stop();
      setEditor(null);
      // The name and the picture in the list may have changed, also by an edit still on its way.
      const refresh = () => queries.invalidateQueries({ queryKey: ["projects"] });
      void refresh();
      void opened.getState().close().then(refresh);
    };
  }, [project.data, projectId, queries, ended, userId]);

  if (ended) {
    return (
      <EmptyState
        className="h-full bg-bg-1"
        title="You can't open this project any more"
        hint="You are not in it any more, or it is in the bin. Ask its owner if you need it."
        action={<Button onClick={() => go("/")}>All projects</Button>}
      />
    );
  }

  if (project.error) {
    const missing = project.error instanceof ApiError && project.error.status === 404;
    return (
      <EmptyState
        className="h-full bg-bg-1"
        title={missing ? "This project does not exist" : "The project did not open"}
        hint={
          missing ? "It may be in the bin, or its owner took you out of it." : project.error.message
        }
        action={
          <>
            {!missing && <Button onClick={() => project.refetch()}>Try again</Button>}
            <Button look={missing ? "secondary" : "quiet"} onClick={() => go("/")}>
              All projects
            </Button>
            {missing && (
              <Button look="quiet" onClick={() => go("/bin")}>
                Open the bin
              </Button>
            )}
          </>
        }
      />
    );
  }
  if (!editor) return <Frame />;
  return (
    <EditorContext value={editor}>
      <Workspace />
    </EditorContext>
  );
}

/** What a project looks like while it loads: the real layout, still empty. */
const Frame = () => (
  <div
    role="status"
    aria-label="Opening the project"
    style={
      {
        "--chat": `${sizes().chat}px`,
        "--dock": `${sizes().dock}px`,
        "--timeline": `${sizes().timeline}px`,
      } as CSSProperties
    }
    className="grid h-full grid-rows-[44px_40%_1fr] gap-px *:bg-bg-1 lg:grid-cols-[var(--chat)_1fr_var(--dock)] lg:grid-rows-[44px_1fr_var(--timeline)]"
  >
    <div className="lg:col-span-3" />
    <div className="max-lg:order-last lg:row-span-2" />
    <div className="grid place-items-center bg-bg-0!">
      <Spinner className="animate-spin text-text-3" />
    </div>
    <div className="max-lg:hidden" />
    <div className="max-lg:hidden lg:col-span-2" />
  </div>
);

function Workspace() {
  const wide = useWindow(WIDE);
  useEffect(focusHeading, []);
  // Not in the side panel, which also goes away when the window gets narrow.
  useEffect(() => forgetDraft, []);
  useNotices();
  useRetryAfterSignIn();
  useDroppedFiles();
  useRecordings();
  const told = useEditor((s) => s.told);
  const isViewer = useEditor((s) => s.role === "viewer");
  const projectId = useEditor((s) => s.projectId);
  useAssetNews(projectId);
  useWatchedFiles(projectId);
  return (
    <div className="flex h-full flex-col gap-px">
      <p aria-live="polite" data-told className="sr-only">
        <span key={told.count}>{told.text}</span>
      </p>
      {isViewer ? <ViewerLayout /> : wide ? <WideLayout /> : <NarrowLayout />}
    </div>
  );
}

/** Panel sizes in pixels that suit the window. */
function sizes() {
  const width = window.innerWidth;
  if (width >= 1920) return { chat: 400, dock: 340, timeline: 336 };
  if (width >= 1440) return { chat: 344, dock: 340, timeline: 320 };
  return { chat: 320, dock: 336, timeline: 308 };
}
type Sizes = ReturnType<typeof sizes>;

/** Sizes the person chose and panels they hid, for every project in this browser. */
const LAYOUT = "picassio.layout";
interface Layout extends Partial<Sizes> {
  hidden?: Partial<Record<keyof Sizes, boolean>>;
}
const savedLayout = (): Layout => JSON.parse(localStorage.getItem(LAYOUT) ?? "{}");
/** The timeline keeps its toolbar when hidden. It is higher for a finger. */
const HIDDEN = { chat: 0, dock: 0, timeline: matchMedia("(pointer: coarse)").matches ? 44 : 36 };
const remember =
  (panel: keyof Sizes) =>
  ({ inPixels }: PanelSize) => {
    const layout = savedLayout();
    const hidden = inPixels <= HIDDEN[panel];
    localStorage.setItem(
      LAYOUT,
      JSON.stringify({
        ...layout,
        ...(!hidden && { [panel]: Math.round(inPixels) }),
        hidden: { ...layout.hidden, [panel]: hidden },
      }),
    );
  };

function WideLayout() {
  const [size] = useState(() => {
    const { hidden, ...chosen } = savedLayout();
    const start = { ...sizes(), ...chosen };
    for (const panel of ["chat", "dock", "timeline"] as const) {
      // The brief is in the chat, so a chat that was hidden opens for it.
      const asked = panel === "chat" && startsWithBrief();
      if (hidden?.[panel] && !asked) start[panel] = HIDDEN[panel];
    }
    return start;
  });
  const chat = usePanelRef();
  const dock = usePanelRef();
  const timeline = usePanelRef();

  const panels = { chat, dock, timeline };
  const toggle = (name: keyof Sizes) => () => {
    const panel = panels[name].current;
    if (panel?.isCollapsed()) panel.resize(savedLayout()[name] ?? sizes()[name]);
    else panel?.collapse();
  };
  // Asked for from the timeline, so it has to be seen.
  const asked = useDock((s) => s.typing ?? s.wanted);
  useEffect(() => {
    const panel = dock.current;
    if (asked && panel?.isCollapsed()) panel.resize(savedLayout().dock ?? sizes().dock);
  }, [asked, dock]);
  const reset = () => {
    const now = sizes();
    chat.current?.resize(now.chat);
    timeline.current?.resize(now.timeline);
    dock.current?.resize(now.dock);
  };
  const group = "View";
  const view: Action[] = [
    { label: "Show or hide chat", group, keys: ["mod+j"], run: toggle("chat") },
    { label: "Show or hide the side panel", group, keys: ["mod+i"], run: toggle("dock") },
    { label: "Show or hide the timeline", group, keys: ["shift+t"], run: toggle("timeline") },
    { label: "Reset layout", group, run: reset },
  ];
  useActions([
    ...view,
    { label: "Next panel", group, keys: ["f6"], run: () => focusRegion(1) },
    { label: "Previous panel", group, keys: ["shift+f6"], run: () => focusRegion(-1) },
  ]);
  const showDock = () => {
    if (dock.current?.isCollapsed()) toggle("dock")();
    focusDock();
  };

  return (
    <>
      <TopBar view={view} />
      <Group role="main" className="min-h-0 flex-1">
        <Panel
          id="chat"
          panelRef={chat}
          onResize={remember("chat")}
          defaultSize={size.chat}
          minSize={288}
          maxSize={520}
          collapsible
          groupResizeBehavior="preserve-pixel-size"
        >
          <Region name="Chat">
            <ChatPanel />
          </Region>
        </Panel>
        <Divider name="chat" onReset={() => chat.current?.resize(sizes().chat)} />
        <Panel id="work" minSize={640}>
          <Group orientation="vertical">
            <Panel id="upper" minSize={240}>
              <Group>
                <Panel id="preview" minSize={360}>
                  <Region name="Preview" className="h-full bg-bg-0">
                    <Preview />
                  </Region>
                </Panel>
                <Divider name="the side panel" onReset={() => dock.current?.resize(sizes().dock)} />
                <Panel
                  id="dock"
                  panelRef={dock}
                  onResize={remember("dock")}
                  defaultSize={size.dock}
                  minSize={336}
                  maxSize={420}
                  collapsible
                  groupResizeBehavior="preserve-pixel-size"
                >
                  <Region name="Side panel">
                    <Dock onShow={showDock} />
                  </Region>
                </Panel>
              </Group>
            </Panel>
            <Divider
              name="the timeline"
              across
              onReset={() => timeline.current?.resize(sizes().timeline)}
            />
            <Panel
              id="timeline"
              panelRef={timeline}
              onResize={remember("timeline")}
              defaultSize={size.timeline}
              minSize={176}
              maxSize="60%"
              collapsible
              collapsedSize={HIDDEN.timeline}
              groupResizeBehavior="preserve-pixel-size"
            >
              <Region name="Timeline">
                <Timeline />
              </Region>
            </Panel>
          </Group>
        </Panel>
      </Group>
    </>
  );
}

/** Also scrolls to it. */
const focusDock = () =>
  document.querySelector<HTMLElement>("[data-region][aria-label='Side panel']")?.focus();

/**
 * On a phone the preview stays, small while it is empty, and every other panel is a tab below it. A wider window is most
 * often a computer zoomed in to 200%, so it scrolls and has the timeline between them.
 */
function NarrowLayout() {
  const phone = !useWindow(NOT_PHONE);
  const empty = useEditor((s) => projectDurationMs(s.doc) === 0);
  return (
    <>
      <TopBar />
      <main className="flex min-h-0 flex-1 flex-col gap-px sm:overflow-y-auto">
        <Region
          name="Preview"
          className={cx("shrink-0 bg-bg-0 sm:h-60", empty ? "h-14" : "h-[calc(40%+44px)]")}
        >
          <Preview phone={phone} />
        </Region>
        {!phone && (
          <Region name="Timeline" className="h-72 shrink-0 bg-bg-1">
            <Timeline />
          </Region>
        )}
        <Region name="Side panel" className="flex-1 bg-bg-1 sm:min-h-96 sm:shrink-0">
          <Dock
            chat={<ChatPanel />}
            timeline={phone ? <Timeline /> : undefined}
            onShow={focusDock}
          />
        </Region>
      </main>
    </>
  );
}

/** For people who may only look: the picture and the timeline, without what makes or changes things. */
function ViewerLayout() {
  useNoFiles();
  return (
    <>
      <TopBar />
      <main className="flex min-h-0 flex-1 flex-col gap-px">
        <Region name="Preview" className="min-h-0 flex-1 bg-bg-0">
          <Preview />
        </Region>
        <Region name="Timeline" className="h-2/5 shrink-0 bg-bg-1">
          <Timeline />
        </Region>
      </main>
    </>
  );
}

interface RegionProps {
  name: string;
  className?: string;
  children: ReactNode;
}
function Region({ name, className = "h-full bg-bg-1", children }: RegionProps) {
  return (
    <section
      aria-label={name}
      data-region
      tabIndex={-1}
      className={cx(
        "relative min-h-0 min-w-0 overflow-hidden outline-none",
        // On top, because an outline of its own would be behind what is in it.
        "focus-visible:after:pointer-events-none focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:z-50 focus-visible:after:border-2 focus-visible:after:border-focus",
        className,
      )}
    >
      <Boundary>
        <Suspense>{children}</Suspense>
      </Boundary>
    </section>
  );
}

function focusRegion(step: 1 | -1) {
  const regions = [...document.querySelectorAll<HTMLElement>("[data-region]")].filter(
    (region) => region.offsetWidth > 0,
  );
  const current = regions.findIndex((region) => region.contains(document.activeElement));
  const next = current < 0 && step < 0 ? -1 : current + step;
  regions.at(next % regions.length)?.focus();
}

interface DividerProps {
  /** The panel it resizes. */
  name: string;
  across?: boolean;
  onReset(): void;
}
/** The gap between two panels. Drag it, use the arrow keys, or double-click to reset. */
const Divider = ({ name, across, onReset }: DividerProps) => (
  <Separator
    aria-label={`Resize ${name}`}
    disableDoubleClick
    onDoubleClick={onReset}
    className={cx(
      "relative bg-bg-0 transition-colors focus-visible:z-50 duration-80 data-[separator=active]:bg-line-control data-[separator=focus]:bg-focus data-[separator=hover]:bg-line-control",
      across ? "h-px" : "w-px",
    )}
  />
);

const WIDE = "(min-width: 1024px)";
/** Whether the window is at least this wide. */
function useWindow(width: string) {
  const [fits, setFits] = useState(() => matchMedia(width).matches);
  useEffect(() => {
    const query = matchMedia(width);
    const update = () => setFits(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [width]);
  return fits;
}

function useRetryAfterSignIn() {
  // The person, not the session: a session that is only read again is no reason to try again.
  const user = auth.useSession().data?.user.id;
  const retry = useEditor((s) => s.retry);
  useEffect(() => {
    if (user) retry();
  }, [user, retry]);
}

/** Shows what the editor store has to say, such as why an edit was refused. */
function useNotices() {
  const notice = useEditor((s) => s.notice);
  const dismiss = useEditor((s) => s.dismiss);
  useEffect(() => {
    if (!notice) return;
    toast(notice.text, {
      kind: notice.kind,
      ...(saysSettings(notice.text) && {
        action: { label: "Open Settings", run: () => openKeys(notice.text) },
      }),
    });
    dismiss();
  }, [notice, dismiss]);
}
