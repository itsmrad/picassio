import { useState } from "react";
import { useEditor } from "../editor/store.ts";
import { useActions } from "../ui/shortcuts.ts";
import { Tabs } from "../ui/tabs.tsx";
import { Library, useLibrary } from "./library.tsx";

/** The panel on the right. Selecting a clip never switches tabs. `onShow` brings it on screen. */
export function Dock({ onShow }: { onShow(): void }) {
  useLibrary(useEditor((s) => s.projectId));
  const [tab, setTab] = useState("library");
  const tabs = [{ value: "library", label: "Library", content: <Library /> }];
  useActions(
    tabs.map(({ value, label }) => ({
      label: `Open ${label}`,
      group: "Panels",
      run: () => {
        setTab(value);
        onShow();
      },
    })),
  );
  return <Tabs label="Side panel" value={tab} onChange={setTab} tabs={tabs} />;
}
