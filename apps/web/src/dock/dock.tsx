import { type ReactNode, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Tabs } from "../ui/tabs.tsx";
import { CaptionsPanel } from "./captions-panel.tsx";
import { Generate } from "./generate.tsx";
import { Graphics } from "./graphics.tsx";
import { Inspector } from "./inspector.tsx";
import { Library, useLibrary } from "./library.tsx";
import { usePlacing } from "./use-generated.ts";

const TABS = ["chat", "inspect", "library", "captions", "graphics", "generate"] as const;
type Tab = (typeof TABS)[number];
const KEY = "picassio.dock";

/**
 * The panel on the right. Selecting a clip never switches tabs. On a phone there is no room beside
 * it, so the chat is its first tab.
 */
export function Dock({ chat }: { chat?: ReactNode }) {
  const projectId = useEditor((s) => s.projectId);
  useLibrary(projectId);
  usePlacing(projectId);
  const [tab, setTab] = useState<Tab>(
    () => TABS.find((t) => t === localStorage.getItem(KEY) && (chat || t !== "chat")) ?? "library",
  );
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
        ...(chat ? [{ value: "chat" as const, label: "Chat", content: chat, keep: true }] : []),
        { value: "inspect", label: "Inspect", content: <Inspector /> },
        { value: "library", label: "Library", content: <Library /> },
        { value: "captions", label: "Captions", content: <CaptionsPanel /> },
        {
          value: "graphics",
          label: "Graphics",
          // What was added holds example words, so its form comes next.
          content: <Graphics onAdded={() => open("inspect")} />,
        },
        { value: "generate", label: "Generate", content: <Generate /> },
      ]}
    />
  );
}
