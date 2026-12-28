import { ChevronDown, ChevronLeft, Redo2, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { usePossibleSteps } from "../editor/history.ts";
import { useEditor } from "../editor/store.ts";
import { ExportButton } from "../export/export-button.tsx";
import { api, read } from "../lib/api.ts";
import { setTheme, THEMES, useTheme } from "../lib/theme.ts";
import { cx } from "../ui/cx.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Menu, type MenuEntry } from "../ui/menu.tsx";
import { useShortcut } from "../ui/shortcuts.ts";
import { toast } from "../ui/toast.tsx";
import { History } from "./editor-history.tsx";
import { useLeave } from "./use-leave.ts";

export function TopBar({ view = [] }: { view?: MenuEntry[] }) {
  const leave = useLeave();
  const theme = useTheme((s) => s.theme);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const possible = usePossibleSteps();
  useShortcut("mod+z", "Undo", () => void undo());
  useShortcut("mod+shift+z", "Redo", () => void redo());

  return (
    <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-1 bg-bg-1 pr-4 pl-2 max-md:gap-0 max-md:px-0">
      <IconButton label="All projects" onClick={() => leave()}>
        <ChevronLeft />
      </IconButton>
      <ProjectName />
      <Menu
        items={[
          ...view,
          view.length > 0 && "separator",
          {
            label: "Theme",
            items: THEMES.map(({ value, label }) => ({
              label,
              checked: theme === value,
              onSelect: () => setTheme(value),
            })),
          },
          { label: "Settings", onSelect: () => leave("/settings") },
        ]}
      >
        <button
          type="button"
          aria-label="View options"
          className="grid size-6 place-items-center rounded-control text-text-2 max-md:size-11 hover:bg-bg-3 data-[state=open]:bg-bg-3"
        >
          <ChevronDown aria-hidden className="size-3" />
        </button>
      </Menu>
      <SaveState />
      <span aria-hidden className="mx-2 h-4 w-px bg-bg-3 max-md:hidden" />
      <IconButton
        label="Undo"
        shortcut="mod+z"
        off={possible.undo ? undefined : "Nothing to undo"}
        onClick={() => undo()}
      >
        <Undo2 />
      </IconButton>
      <IconButton
        label="Redo"
        shortcut="mod+shift+z"
        off={possible.redo ? undefined : "Nothing to redo"}
        onClick={() => redo()}
      >
        <Redo2 />
      </IconButton>
      <History />
      <span className="flex-1 max-md:hidden" />
      <ExportButton />
    </header>
  );
}

const STATES = {
  saved: "Saved",
  saving: "Saving",
  offline: "Not saved. No connection, keep this tab open.",
  "signed-out": "Not saved. Sign in again, keep this tab open.",
};
const SaveState = () => {
  const status = useEditor((s) => s.status);
  const stuck = status === "offline" || status === "signed-out";
  return (
    <span
      className={cx(
        // As wide as "Saving", so that the buttons after it stay still.
        "ml-1 min-w-9 text-sm",
        // On a phone there is room for the warning only, on its own line, so that all of it can be read.
        stuck
          ? "text-warn max-md:order-last max-md:ml-0 max-md:w-full max-md:p-3 max-md:pt-0"
          : "text-text-3 max-md:sr-only",
      )}
    >
      {/* Only trouble is read out. "Saved" would be, after every edit. */}
      <span role="status">{stuck && STATES[status]}</span>
      {!stuck && STATES[status]}
    </span>
  );
};

/** Click to rename. Enter keeps the new name, Escape does not. */
function ProjectName() {
  const id = useEditor((s) => s.projectId);
  const name = useEditor((s) => s.name);
  const setName = useEditor((s) => s.setName);
  const [typed, setTyped] = useState<string | null>(null);
  useEffect(() => {
    document.title = `${name} - Picassio`;
    return () => {
      document.title = "Picassio";
    };
  }, [name]);

  const finish = async () => {
    const next = typed?.trim();
    setTyped(null);
    if (!next || next === name) return;
    setName(next);
    try {
      await read(api.projects[":id"].$patch({ param: { id }, json: { name: next } }));
    } catch (error) {
      setName(name);
      toast((error as Error).message, { kind: "error" });
    }
  };
  return (
    <input
      aria-label="Project name"
      maxLength={200}
      value={typed ?? name}
      onFocus={(event) => event.target.select()}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          // Puts the old name back first, so that blur does not save the new one.
          flushSync(() => setTyped(null));
          event.currentTarget.blur();
        }
      }}
      className="field-sizing-content h-7 min-w-8 max-w-80 truncate rounded-control px-1.5 font-semibold hover:bg-bg-2 focus:bg-bg-2 max-md:h-11 max-md:max-w-none max-md:flex-1"
    />
  );
}
