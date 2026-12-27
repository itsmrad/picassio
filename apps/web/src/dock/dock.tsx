import { useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Tabs } from "../ui/tabs.tsx";
import { Library, useLibrary } from "./library.tsx";

/** The panel on the right. Selecting a clip never switches tabs. */
export function Dock() {
  useLibrary(useEditor((s) => s.projectId));
  const [tab, setTab] = useState("library");
  return (
    <Tabs
      label="Side panel"
      value={tab}
      onChange={setTab}
      tabs={[{ value: "library", label: "Library", content: <Library /> }]}
    />
  );
}
