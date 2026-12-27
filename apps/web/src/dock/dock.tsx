import { useRef, useState } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { useActions } from "../ui/shortcuts.ts";
import { Tabs } from "../ui/tabs.tsx";
import { CaptionsPanel } from "./captions-panel.tsx";
import { Generate } from "./generate.tsx";
import { Graphics } from "./graphics.tsx";
import { Inspector } from "./inspector.tsx";
import { FilePicker, Library, upload, useLibrary } from "./library.tsx";
import { usePlacing } from "./use-generated.ts";

const TABS = ["inspect", "library", "captions", "graphics", "generate"] as const;
type Tab = (typeof TABS)[number];
const KEY = "picassio.dock";

/** The panel on the right. Selecting a clip never switches tabs. `onShow` brings it on screen. */
export function Dock({ onShow }: { onShow(): void }) {
  const editor = useEditorStore();
  const projectId = useEditor((s) => s.projectId);
  useLibrary(projectId);
  usePlacing(projectId);
  const picker = useRef<HTMLInputElement>(null);
  const pick = () => picker.current?.click();
  const [tab, setTab] = useState<Tab>(
    () => TABS.find((t) => t === localStorage.getItem(KEY)) ?? "library",
  );
  const open = (next: Tab) => {
    localStorage.setItem(KEY, next);
    setTab(next);
  };
  const uploadMedia = () => {
    open("library");
    onShow();
    pick();
  };
  useActions([{ label: "Upload media", group: "Library", run: uploadMedia }]);
  return (
    <>
      <FilePicker ref={picker} onFiles={(files) => void upload(editor, files)} />
      <Tabs
        label="Dock"
        onFound={onShow}
        value={tab}
        onChange={open}
        tabs={[
          { value: "inspect", label: "Inspect", content: <Inspector /> },
          { value: "library", label: "Library", content: <Library onUpload={pick} /> },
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
    </>
  );
}
