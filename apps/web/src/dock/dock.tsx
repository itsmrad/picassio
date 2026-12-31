import { lazy, type ReactNode, Suspense, useEffect, useRef } from "react";
import { useEditor } from "../editor/store.ts";
import { usePlacingShots } from "../films/use-films.ts";
import { Loading } from "../ui/loading.tsx";
import { loadEarly } from "../ui/part.tsx";
import { useActions } from "../ui/shortcuts.ts";
import { Tabs } from "../ui/tabs.tsx";
import {
  FilePicker,
  Library,
  RECORDINGS,
  Recorder,
  record,
  Stock,
  upload,
  useLibrary,
} from "./library.tsx";
import { openTab, useDock } from "./open.ts";
import { stop, useRecorder } from "./recording.ts";
import { useTidy } from "./smart.ts";
import { usePlacing } from "./use-generated.ts";
import { useSmartNews } from "./use-smart-jobs.ts";

// These bring the graphic templates, their maps, and their icons: more than the rest of the editor.
const load = {
  inspect: () => import("./inspector.tsx"),
  captions: () => import("./captions-panel.tsx"),
  graphics: () => import("./graphics.tsx"),
  generate: () => import("./generate.tsx"),
  moments: () => import("./moments.tsx"),
  onTimeline: () => import("../timeline/clip-graphic.tsx"),
};
const Inspector = lazy(async () => ({ default: (await load.inspect()).Inspector }));
const CaptionsPanel = lazy(async () => ({ default: (await load.captions()).CaptionsPanel }));
const Graphics = lazy(async () => ({ default: (await load.graphics()).Graphics }));
const FinishTidy = lazy(async () => ({ default: (await import("./finish-tidy.tsx")).FinishTidy }));
const Generate = lazy(async () => ({ default: (await load.generate()).Generate }));
const Moments = lazy(async () => ({ default: (await load.moments()).Moments }));

/**
 * The panel on the right. Selecting a clip never switches tabs, adding something to fill in does.
 * On a phone there is no room beside it, so the chat and the timeline are its first tabs. `onShow`
 * brings it on screen.
 */
export function Dock(props: { chat?: ReactNode; timeline?: ReactNode; onShow(): void }) {
  const { chat, timeline, onShow } = props;
  const projectId = useEditor((s) => s.projectId);
  useLibrary(projectId);
  usePlacing(projectId);
  usePlacingShots(projectId);
  useSmartNews(projectId);
  const tidying = useTidy((s) => s.asked?.projectId === projectId && s.asked.clipIds);
  const picker = useRef<HTMLInputElement>(null);
  const pick = () => picker.current?.click();
  const uploadMedia = () => {
    openTab("library");
    onShow();
    pick();
  };
  const isRecording = useRecorder((s) => s.step === "recording");
  useActions([
    { label: "Upload media", group: "Library", run: uploadMedia },
    ...(isRecording
      ? [{ label: "Stop recording", group: "Library", run: () => stop() }]
      : RECORDINGS.map(({ kind, label }) => ({
          label: `Record ${label.toLowerCase()}`,
          group: "Library",
          also: kind === "voice" ? "voice-over microphone" : "video webcam",
          run: () => {
            openTab("library");
            onShow();
            record(kind);
          },
        }))),
  ]);
  const tab = useDock(({ tab }) =>
    (tab === "chat" && !chat) || (tab === "timeline" && !timeline) ? "library" : tab,
  );
  const moments = useDock((s) => s.moments);
  // Once the project is open, so that all of these also work when the connection drops later.
  useEffect(() => {
    for (const part of Object.values(load)) part().catch(() => {});
    loadEarly(Recorder, Stock);
  }, []);
  return (
    <>
      {/* Here, so that it finishes whatever is selected or open by then. */}
      <Suspense>{tidying && <FinishTidy clipIds={tidying} />}</Suspense>
      <FilePicker ref={picker} onFiles={(files) => void upload(projectId, files)} />
      <Tabs
        label="Dock"
        onFound={onShow}
        value={tab}
        onChange={openTab}
        tabs={[
          ...(chat
            ? [{ value: "chat" as const, label: "Chat", content: later(chat), keep: true }]
            : []),
          ...(timeline
            ? [{ value: "timeline" as const, label: "Timeline", content: timeline, keep: true }]
            : []),
          { value: "inspect", label: "Inspect", content: later(<Inspector />) },
          { value: "library", label: "Library", content: <Library onUpload={pick} /> },
          { value: "captions", label: "Captions", content: later(<CaptionsPanel />) },
          {
            value: "graphics",
            label: "Graphics",
            // What was added holds example words, so its form comes next.
            content: later(<Graphics onAdded={showForm} />),
          },
          { value: "generate", label: "Generate", content: later(<Generate />) },
        ]}
      />
      {moments && (
        <Suspense>
          <Moments key={moments.id} video={moments} />
        </Suspense>
      )}
    </>
  );
}

function showForm() {
  // The button that was pressed goes away with its tab.
  document.activeElement?.closest<HTMLElement>("[data-region]")?.focus();
  openTab("inspect");
}

const later = (panel: ReactNode) => (
  <Suspense fallback={<Loading className="px-4 py-1.5" />}>{panel}</Suspense>
);
