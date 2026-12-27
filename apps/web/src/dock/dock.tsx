import { useEditor } from "../editor/store.ts";
import { Tabs } from "../ui/tabs.tsx";
import { CaptionsPanel } from "./captions-panel.tsx";
import { Generate } from "./generate.tsx";
import { Graphics } from "./graphics.tsx";
import { Inspector } from "./inspector.tsx";
import { Library, useLibrary } from "./library.tsx";
import { openTab, useDock } from "./open.ts";
import { usePlacing } from "./use-generated.ts";
import { useSmartNews } from "./use-smart-jobs.ts";

/** The panel on the right. Selecting a clip never switches tabs, adding something to fill in does. */
export function Dock() {
  const projectId = useEditor((s) => s.projectId);
  useLibrary(projectId);
  usePlacing(projectId);
  useSmartNews(projectId);
  const tab = useDock((s) => s.tab);
  return (
    <Tabs
      label="Dock"
      value={tab}
      onChange={openTab}
      tabs={[
        { value: "inspect", label: "Inspect", content: <Inspector /> },
        { value: "library", label: "Library", content: <Library /> },
        { value: "captions", label: "Captions", content: <CaptionsPanel /> },
        {
          value: "graphics",
          label: "Graphics",
          // What was added holds example words, so its form comes next.
          content: <Graphics onAdded={() => openTab("inspect")} />,
        },
        { value: "generate", label: "Generate", content: <Generate /> },
      ]}
    />
  );
}
