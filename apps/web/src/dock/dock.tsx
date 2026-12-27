import type { ReactNode } from "react";
import { useEditor } from "../editor/store.ts";
import { Tabs } from "../ui/tabs.tsx";
import { CaptionsPanel } from "./captions-panel.tsx";
import { Generate } from "./generate.tsx";
import { Graphics } from "./graphics.tsx";
import { Inspector } from "./inspector.tsx";
import { Library, useLibrary } from "./library.tsx";
import { openTab, useDock } from "./open.ts";
import { usePlacing } from "./use-generated.ts";

/**
 * The panel on the right. Selecting a clip never switches tabs, adding something to fill in does.
 * On a phone there is no room beside it, so the chat is its first tab.
 */
export function Dock({ chat }: { chat?: ReactNode }) {
  const projectId = useEditor((s) => s.projectId);
  useLibrary(projectId);
  usePlacing(projectId);
  const tab = useDock((s) => (s.tab === "chat" && !chat ? "library" : s.tab));
  return (
    <Tabs
      label="Dock"
      value={tab}
      onChange={openTab}
      tabs={[
        ...(chat ? [{ value: "chat" as const, label: "Chat", content: chat, keep: true }] : []),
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
