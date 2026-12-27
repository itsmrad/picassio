import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Tabs } from "../ui/tabs.tsx";
import { Library, useLibrary } from "./library.tsx";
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

const TABS = ["inspect", "library", "captions", "graphics", "generate"] as const;
type Tab = (typeof TABS)[number];
const KEY = "picassio.dock";

/** The panel on the right. Selecting a clip never switches tabs. */
export function Dock() {
  const projectId = useEditor((s) => s.projectId);
  useLibrary(projectId);
  usePlacing(projectId);
  const [tab, setTab] = useState<Tab>(
    () => TABS.find((t) => t === localStorage.getItem(KEY)) ?? "library",
  );
  // Once the project is open, so that every tab also works when the connection drops later.
  useEffect(() => {
    for (const panel of Object.values(load)) panel().catch(() => {});
  }, []);
  const open = (next: Tab) => {
    localStorage.setItem(KEY, next);
    setTab(next);
  };
  return (
    <Tabs
      label="Dock"
      value={tab}
      onChange={open}
      tabs={[
        { value: "inspect", label: "Inspect", content: later(<Inspector />) },
        { value: "library", label: "Library", content: <Library /> },
        { value: "captions", label: "Captions", content: later(<CaptionsPanel />) },
        {
          value: "graphics",
          label: "Graphics",
          // What was added holds example words, so its form comes next.
          content: later(<Graphics onAdded={() => open("inspect")} />),
        },
        { value: "generate", label: "Generate", content: later(<Generate />) },
      ]}
    />
  );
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
