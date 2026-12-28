import { lazy, type ReactNode, Suspense, useEffect } from "react";
import { useEditor } from "../editor/store.ts";
import { Tabs } from "../ui/tabs.tsx";
import { Library, useLibrary } from "./library.tsx";
import { openTab, useDock } from "./open.ts";
import { usePlacing } from "./use-generated.ts";

// These bring the graphic templates, their maps, and their icons: more than the rest of the editor.
const load = {
  inspect: () => import("./inspector.tsx"),
  captions: () => import("./captions-panel.tsx"),
  graphics: () => import("./graphics.tsx"),
  generate: () => import("./generate.tsx"),
};
const Inspector = lazy(async () => ({ default: (await load.inspect()).Inspector }));
const CaptionsPanel = lazy(async () => ({ default: (await load.captions()).CaptionsPanel }));
const Graphics = lazy(async () => ({ default: (await load.graphics()).Graphics }));
const Generate = lazy(async () => ({ default: (await load.generate()).Generate }));

/**
 * The panel on the right. Selecting a clip never switches tabs, adding something to fill in does.
 * On a phone there is no room beside it, so the chat is its first tab.
 */
export function Dock({ chat }: { chat?: ReactNode }) {
  const projectId = useEditor((s) => s.projectId);
  useLibrary(projectId);
  usePlacing(projectId);
  const tab = useDock((s) => (s.tab === "chat" && !chat ? "library" : s.tab));
  // Once the project is open, so that every tab also works when the connection drops later.
  useEffect(() => {
    for (const panel of Object.values(load)) panel().catch(() => {});
  }, []);
  return (
    <Tabs
      label="Dock"
      value={tab}
      onChange={openTab}
      tabs={[
        ...(chat
          ? [{ value: "chat" as const, label: "Chat", content: later(chat), keep: true }]
          : []),
        { value: "inspect", label: "Inspect", content: later(<Inspector />) },
        { value: "library", label: "Library", content: <Library /> },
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
  );
}

function showForm() {
  // The button that was pressed goes away with its tab.
  document.activeElement?.closest<HTMLElement>("[data-region]")?.focus();
  openTab("inspect");
}

const later = (panel: ReactNode) => (
  <Suspense
    fallback={
      <p role="status" className="p-3 text-text-2">
        Loading
      </p>
    }
  >
    {panel}
  </Suspense>
);
