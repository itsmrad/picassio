import { useEffect, useRef } from "react";

export interface Shortcut {
  combo: string;
  label: string;
  group: string;
  run(event: KeyboardEvent): void;
}

const active = new Set<Shortcut>();
export const listShortcuts = () => [...active];

/**
 * Registers a key while the component is on screen: `useShortcut("mod+z", "Undo", undo)`.
 * `mod` is Command on a Mac and Ctrl elsewhere. Other names: shift, alt, space, enter, escape,
 * delete, backspace, tab, home, end, left, right, up, down, f1 to f12, or the character itself.
 *
 * Nothing runs while someone types in a field or a dialog or menu is open. In a popover, only keys
 * with `mod` do. If two components use
 * the same key, the newest one wins. `event.repeat` is true while a key is held.
 */
export function useShortcut(
  combo: string,
  label: string,
  run: (event: KeyboardEvent) => void,
  { group = "Editor", enabled = true }: { group?: string; enabled?: boolean } = {},
) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!enabled) return;
    const shortcut = { combo, label, group, run: (e: KeyboardEvent) => latest.current(e) };
    active.add(shortcut);
    return () => void active.delete(shortcut);
  }, [combo, label, group, enabled]);
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const NAMES: Record<string, string> = {
  " ": "space",
  arrowleft: "left",
  arrowright: "right",
  arrowup: "up",
  arrowdown: "down",
};

/** Whether a key press is this shortcut. `mac` is a parameter for tests. */
export function matches(combo: string, event: KeyboardEvent, mac = isMac): boolean {
  const parts = combo.split("+");
  const wanted = parts.pop() || "+";
  let key = event.key.toLowerCase();
  key = NAMES[key] ?? key;
  // Alphabets without a-z, and Alt on a Mac, give another character: use the key's place instead.
  if (/^Key[A-Z]$/.test(event.code) && !/^[a-z]$/.test(key)) key = event.code[3]!.toLowerCase();
  if (key !== wanted) return false;
  if ((mac ? event.metaKey : event.ctrlKey) !== parts.includes("mod")) return false;
  if (mac ? event.ctrlKey : event.metaKey) return false;
  if (event.altKey !== parts.includes("alt")) return false;
  // "?" already needs Shift on most keyboards, so only letters and named keys look at it.
  const symbol = wanted.length === 1 && !/[a-z0-9]/.test(wanted);
  return symbol || event.shiftKey === parts.includes("shift");
}

const TYPING =
  "input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=button]), textarea, select, [contenteditable]:not([contenteditable=false])";
export const isTyping = () => !!document.activeElement?.closest(TYPING);

/** Returns a function that stops listening. */
export function listenForShortcuts(): () => void {
  // A button clicked with the mouse keeps the focus. Space should still play, not press it again.
  let usingKeyboard = false;
  const onPointer = () => {
    usingKeyboard = false;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Tab") usingKeyboard = true;
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(`${TYPING}, [role=menu], [role=listbox], [role=separator]`)) return;
    if (document.querySelector("[data-modal]")) return;
    if (target?.closest("[role=dialog]") && !event.ctrlKey && !event.metaKey) return;
    const presses = event.key === " " || event.key === "Enter";
    if (presses && usingKeyboard && target?.closest("button, a, summary, [role=button]")) return;
    const shortcut = [...active].reverse().find((s) => matches(s.combo, event));
    if (!shortcut) return;
    event.preventDefault();
    shortcut.run(event);
  };
  window.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("keydown", onKey);
  return () => {
    window.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("keydown", onKey);
  };
}

const WORDS: Record<string, string> = {
  left: "←",
  right: "→",
  up: "↑",
  down: "↓",
  space: "Space",
  escape: "Esc",
  delete: "Delete",
  backspace: "Backspace",
  enter: "Enter",
  home: "Home",
  end: "End",
};
const MAC_WORDS: Record<string, string> = {
  mod: "⌘",
  shift: "⇧",
  alt: "⌥",
  backspace: "⌫",
  enter: "↩",
};

/** "mod+shift+z" as people read it: "⇧⌘Z" on a Mac, "Ctrl+Shift+Z" elsewhere. */
export function showShortcut(combo: string, mac = isMac): string {
  const parts = combo.split("+").map((part) => part || "+");
  const words = parts.map((part) => {
    if (mac && MAC_WORDS[part]) return MAC_WORDS[part];
    if (part === "mod") return "Ctrl";
    return WORDS[part] ?? part.charAt(0).toUpperCase() + part.slice(1);
  });
  if (!mac) return words.join("+");
  const order = ["⌥", "⇧", "⌘"];
  const key = words.pop()!;
  return [...words.sort((a, b) => order.indexOf(a) - order.indexOf(b)), key].join("");
}
