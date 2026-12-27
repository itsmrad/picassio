import { useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Tabs } from "../ui/tabs.tsx";
import { CaptionsPanel } from "./captions-panel.tsx";
import { Graphics } from "./graphics.tsx";
import { Inspector } from "./inspector.tsx";
import { Library, useLibrary } from "./library.tsx";

const TABS = ["inspect", "library", "captions", "graphics"] as const;
type Tab = (typeof TABS)[number];
const KEY = "picassio.dock";

/** The panel on the right. Selecting a clip never switches tabs. `onShow` brings it on screen. */
export function Dock({ onShow }: { onShow(): void }) {
  useLibrary(useEditor((s) => s.projectId));
  const [tab, setTab] = useState<Tab>(
    () => TABS.find((t) => t === localStorage.getItem(KEY)) ?? "library",
  );
  const open = (next: Tab) => {
    localStorage.setItem(KEY, next);
    setTab(next);
  };
  return (
    <Tabs
      label="Dock"
      onFound={onShow}
      value={tab}
      onChange={open}
      tabs={[
        { value: "inspect", label: "Inspect", content: <Inspector /> },
        { value: "library", label: "Library", content: <Library /> },
        { value: "captions", label: "Captions", content: <CaptionsPanel /> },
        {
          value: "graphics",
          label: "Graphics",
          // What was added holds example words, so its form comes next.
          content: <Graphics onAdded={() => open("inspect")} />,
        },
      ]}
    />
  );
}
