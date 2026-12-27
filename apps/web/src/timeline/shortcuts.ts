import type { Editor } from "../editor/store.ts";
import { shortcuts } from "./keys.ts";
import { view } from "./view.ts";

// shortcut: stands in for src/ui/shortcuts.ts, delete when it is on main

const NAMES: Record<string, string> = {
  " ": "space",
  arrowleft: "left",
  arrowright: "right",
  arrowup: "up",
  arrowdown: "down",
};
const BUSY = "input, textarea, select, [contenteditable=true], [role=menu], [role=dialog]";

export function listenForKeys(editor: Editor): () => void {
  const actions = new Map(shortcuts(editor).map(([combo, , run]) => [combo, run]));
  const onKey = (e: KeyboardEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    if (e.defaultPrevented || e.altKey || target?.closest(BUSY) || view.getState().dragging) return;
    const key = e.key.toLowerCase();
    const combo = `${e.ctrlKey || e.metaKey ? "mod+" : ""}${e.shiftKey ? "shift+" : ""}${NAMES[key] ?? key}`;
    const run = actions.get(combo);
    if (!run) return;
    e.preventDefault();
    run();
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
