import { useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Tabs } from "../ui/tabs.tsx";
import { Inspector } from "./inspector.tsx";
import { Library, useLibrary } from "./library.tsx";

type Tab = "inspect" | "library";
const KEY = "picassio.dock";

/** The panel on the right. Selecting a clip never switches tabs. `onShow` brings it on screen. */
export function Dock({ onShow }: { onShow(): void }) {
  useLibrary(useEditor((s) => s.projectId));
  const [tab, setTab] = useState<Tab>(() =>
    localStorage.getItem(KEY) === "inspect" ? "inspect" : "library",
  );
  return (
    <Tabs
      label="Dock"
      onFound={onShow}
      value={tab}
      onChange={(next) => {
        localStorage.setItem(KEY, next);
        setTab(next);
      }}
      tabs={[
        { value: "inspect", label: "Inspect", content: <Inspector /> },
        { value: "library", label: "Library", content: <Library /> },
      ]}
    />
  );
}
