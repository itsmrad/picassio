import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, Redo2, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useEditor } from "../editor/store.ts";
import { ExportButton } from "../export/export-button.tsx";
import { api, read } from "../lib/api.ts";
import { setTheme, type Theme, useTheme } from "../lib/theme.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Menu, type MenuEntry } from "../ui/menu.tsx";
import { useShortcut } from "../ui/shortcuts.ts";
import { toast } from "../ui/toast.tsx";

const THEMES: { value: Theme; label: string }[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "Same as my computer" },
];

export function TopBar({ view = [] }: { view?: MenuEntry[] }) {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const theme = useTheme((s) => s.theme);
  const status = useEditor((s) => s.status);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  useShortcut("mod+z", "Undo", () => void undo());
  useShortcut("mod+shift+z", "Redo", () => void redo());

  const leave = () => {
    void queries.invalidateQueries({ queryKey: ["projects"] });
    go("/");
  };
  const back = () => {
    if (status !== "offline") return leave();
    toast("Your last changes are not saved yet. They will be lost if you leave.", {
      kind: "error",
      action: { label: "Leave", run: leave },
    });
  };

  return (
    <header className="flex h-11 shrink-0 items-center gap-1 bg-bg-1 pr-3 pl-2">
      <IconButton label="All projects" onClick={back}>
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
        ]}
      >
        <button
          type="button"
          aria-label="View options"
          className="grid size-6 place-items-center rounded-control text-text-2 hover:bg-bg-3 data-[state=open]:bg-bg-3"
        >
          <ChevronDown aria-hidden className="size-3" />
        </button>
      </Menu>
      <SaveState />
      <span aria-hidden className="mx-2 h-4 w-px bg-bg-3" />
      <IconButton label="Undo" shortcut="mod+z" onClick={() => undo()}>
        <Undo2 />
      </IconButton>
      <IconButton label="Redo" shortcut="mod+shift+z" onClick={() => redo()}>
        <Redo2 />
      </IconButton>
      <span className="flex-1" />
      <ExportButton />
    </header>
  );
}

const STATES = {
  saved: "Saved",
  saving: "Saving",
  offline: "Not saved. No connection, keep this tab open.",
};
const SaveState = () => {
  const status = useEditor((s) => s.status);
  return (
    <span
      role="status"
      className={
        status === "offline" ? "ml-1 truncate text-sm text-warn" : "ml-1 text-sm text-text-3"
      }
    >
      {STATES[status]}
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
          setTyped(null);
          // After React has put the old name back, so that blur does not save the new one.
          const input = event.currentTarget;
          setTimeout(() => input.blur());
        }
      }}
      className="field-sizing-content h-7 min-w-8 max-w-80 truncate rounded-control px-1.5 font-semibold hover:bg-bg-2 focus:bg-bg-2 max-md:max-w-40"
    />
  );
}
