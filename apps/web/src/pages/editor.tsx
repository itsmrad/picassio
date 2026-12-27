import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { Group, Panel, type PanelSize, Separator, usePanelRef } from "react-resizable-panels";
import { useLocation } from "wouter";
import { ChatPanel } from "../chat/chat-panel.tsx";
import { Dock } from "../dock/dock.tsx";
import { playback } from "../editor/playback.ts";
import { createEditor, type Editor, EditorContext, useEditor } from "../editor/store.ts";
import { ApiError, api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { Preview } from "../preview/preview.tsx";
import { Timeline } from "../timeline/timeline.tsx";
import { Boundary } from "../ui/boundary.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { EmptyState } from "../ui/empty-state.tsx";
import { useShortcut } from "../ui/shortcuts.ts";
import { toast } from "../ui/toast.tsx";
import { TopBar } from "./editor-top-bar.tsx";

export default function EditorPage({ projectId }: { projectId: string }) {
  const [, go] = useLocation();
  const [editor, setEditor] = useState<Editor | null>(null);
  const project = useQuery({
    queryKey: ["project", projectId],
    queryFn: () => read(api.projects[":id"].$get({ param: { id: projectId } })),
    // Only the first copy is used. From then on the editor keeps itself up to date.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });

  useEffect(() => {
    if (!project.data) return;
    const opened = createEditor(project.data);
    playback.getState().pause();
    playback.getState().seek(0);
    const { catchUp, setName } = opened.getState();
    const stop = listen(
      projectId,
      {
        "project.revision": (event) => void catchUp(event.revision as number),
        "project.renamed": (event) => setName(event.name as string),
      },
      () => void catchUp(),
    );
    setEditor(opened);
    return () => {
      stop();
      opened.getState().close();
      setEditor(null);
    };
  }, [project.data, projectId]);

  if (project.error) {
    const missing = project.error instanceof ApiError && project.error.status === 404;
    return (
      <EmptyState
        className="h-full bg-bg-1"
        title={missing ? "This project does not exist" : "The project did not open"}
        hint={missing ? "It may be in the bin." : project.error.message}
        action={
          <>
            {!missing && <Button onClick={() => project.refetch()}>Try again</Button>}
            <Button look={missing ? "secondary" : "quiet"} onClick={() => go("/")}>
              All projects
            </Button>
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
    className="grid h-full grid-cols-[344px_1fr] grid-rows-[44px_1fr] gap-px *:bg-bg-1"
  >
    <div className="col-span-2" />
    <div />
    <div className="opacity-60" />
  </div>
);

function Workspace() {
  const wide = useWide();
  useNotices();
  useLeaveWarning();
  const name = useEditor((s) => s.name);
  return (
    <main className="flex h-full flex-col gap-px">
      <h1 className="sr-only">{name}</h1>
      {wide ? <WideLayout /> : <NarrowLayout />}
    </main>
  );
}

/** Panel sizes in pixels that suit the window. */
function sizes() {
  const width = window.innerWidth;
  if (width >= 1920) return { chat: 400, dock: 340, timeline: 336 };
  if (width >= 1440) return { chat: 344, dock: 300, timeline: 320 };
  return { chat: 320, dock: 280, timeline: 300 };
}
type Sizes = ReturnType<typeof sizes>;

/** Sizes the person chose, for every project in this browser. */
const LAYOUT = "picassio.layout";
const savedSizes = (): Partial<Sizes> => JSON.parse(localStorage.getItem(LAYOUT) ?? "{}");
const remember = (panel: keyof Sizes) => (size: PanelSize) =>
  localStorage.setItem(
    LAYOUT,
    JSON.stringify({ ...savedSizes(), [panel]: Math.round(size.inPixels) }),
  );

function WideLayout() {
  const [size] = useState(() => ({ ...sizes(), ...savedSizes() }));
  const chat = usePanelRef();
  const dock = usePanelRef();
  const timeline = usePanelRef();

  const toggle = (panel: typeof chat) => () =>
    panel.current?.isCollapsed() ? panel.current.expand() : panel.current?.collapse();
  useShortcut("mod+j", "Show or hide chat", toggle(chat), { group: "View" });
  useShortcut("mod+i", "Show or hide the side panel", toggle(dock), { group: "View" });
  useShortcut("shift+t", "Show or hide the timeline", toggle(timeline), { group: "View" });
  useShortcut("f6", "Next panel", () => focusRegion(1), { group: "View" });
  useShortcut("shift+f6", "Previous panel", () => focusRegion(-1), { group: "View" });
  const reset = () => {
    const now = sizes();
    chat.current?.resize(now.chat);
    timeline.current?.resize(now.timeline);
    dock.current?.resize(now.dock);
  };

  return (
    <>
      <TopBar
        view={[
          { label: "Show or hide chat", shortcut: "mod+j", onSelect: toggle(chat) },
          { label: "Show or hide the side panel", shortcut: "mod+i", onSelect: toggle(dock) },
          { label: "Show or hide the timeline", shortcut: "shift+t", onSelect: toggle(timeline) },
          { label: "Reset layout", onSelect: reset },
        ]}
      />
      <Group className="min-h-0 flex-1">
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
        <Divider onReset={() => chat.current?.resize(sizes().chat)} />
        <Panel id="work" minSize={640}>
          <Group orientation="vertical">
            <Panel id="upper" minSize={240}>
              <Group>
                <Panel id="preview" minSize={360}>
                  <Region name="Preview" className="h-full bg-bg-0">
                    <Preview />
                  </Region>
                </Panel>
                <Divider onReset={() => dock.current?.resize(sizes().dock)} />
                <Panel
                  id="dock"
                  panelRef={dock}
                  onResize={remember("dock")}
                  defaultSize={size.dock}
                  minSize={264}
                  maxSize={420}
                  collapsible
                  groupResizeBehavior="preserve-pixel-size"
                >
                  <Region name="Side panel">
                    <Dock />
                  </Region>
                </Panel>
              </Group>
            </Panel>
            <Divider across onReset={() => timeline.current?.resize(sizes().timeline)} />
            <Panel
              id="timeline"
              panelRef={timeline}
              onResize={remember("timeline")}
              defaultSize={size.timeline}
              minSize={176}
              maxSize="60%"
              collapsible
              collapsedSize={36}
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

/** On a phone: watch, and ask for changes in chat. */
const NarrowLayout = () => (
  <>
    <TopBar />
    <Region name="Preview" className="h-[45%] shrink-0 bg-bg-0">
      <Preview />
    </Region>
    <Region name="Chat" className="flex-1 bg-bg-1">
      <ChatPanel />
    </Region>
  </>
);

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
      className={cx("min-h-0 min-w-0 overflow-hidden -outline-offset-2", className)}
    >
      <Boundary>{children}</Boundary>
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

/** The gap between two panels. Drag it, use the arrow keys, or double-click to reset. */
const Divider = ({ across, onReset }: { across?: boolean; onReset(): void }) => (
  <Separator
    disableDoubleClick
    onDoubleClick={onReset}
    className={cx(
      "relative bg-bg-0 outline-none transition-colors duration-80 data-[separator=active]:bg-line-control data-[separator=focus]:bg-focus data-[separator=hover]:bg-line-control",
      across ? "h-px" : "w-px",
    )}
  />
);

const WIDE = "(min-width: 1024px)";
function useWide() {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const query = matchMedia(WIDE);
    const update = () => setWide(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

/** Shows what the editor store has to say, such as why an edit was refused. */
function useNotices() {
  const notice = useEditor((s) => s.notice);
  const dismiss = useEditor((s) => s.dismiss);
  useEffect(() => {
    if (!notice) return;
    toast(notice.text, { kind: notice.kind });
    dismiss();
  }, [notice, dismiss]);
}

function useLeaveWarning() {
  const saved = useEditor((s) => s.status === "saved");
  useEffect(() => {
    if (saved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saved]);
}
