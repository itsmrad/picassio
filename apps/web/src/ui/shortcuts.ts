import { useEffect, useRef } from "react";
import { create } from "zustand";

/** Something a person can do. Its key, menu entry, tooltip, and place in Ctrl+K all come from here. */
export interface Action {
  label: string;
  /** Its heading in the lists. */
  group: string;
  /** Such as "mod+z". The first one is shown in menus and tooltips. */
  keys?: string[];
  run(event: KeyboardEvent): void;
  /** Why it cannot run now, in words that say what to do. */
  blocked?(): string | false | null;
  /** For things that are on or off, or one of several. */
  checked?(): boolean;
  /** Its name inside a menu that already says the rest. Ctrl+K then shows it only when searched. */
  short?: string;
  /** Other words that Ctrl+K finds it by. */
  also?: string;
  /** Shown at the right in Ctrl+K, such as a time. */
  detail?: string;
  /** For things that remove something. */
  danger?: boolean;
  /** Its keys also work in a text field. */
  whileTyping?: boolean;
  /** Whether its keys do now what the browser does with them. */
  passes?(): boolean;
}

type Ref<T> = { readonly current: T };
const active = new Set<Ref<Action[]>>();
type Find = () => Action[] | undefined;
const finders = new Set<Ref<Find>>();
/** `version` changes when there is something new to find. */
export const useCommandMenu = create(() => ({ open: false, version: 0 }));
const somethingNew = () => useCommandMenu.setState((s) => ({ version: s.version + 1 }));

/** The newest component comes first. An action registered once for each key is listed once. */
export function listActions(): Action[] {
  const all = new Map<string, Action>();
  for (const action of [...active].reverse().flatMap((list) => list.current)) {
    const id = `${action.group}/${action.label}`;
    const same = all.get(id);
    if (!same) all.set(id, action);
    else if (action.keys) {
      const keys = [...new Set([...(same.keys ?? []), ...action.keys])];
      all.set(id, { ...same, label: same.label, keys });
    }
  }
  return [...all.values()];
}
export const findActions = () => [...finders].map((find) => find.current());

export const perform = (action: Action) => action.run(new KeyboardEvent("keydown"));

/** Leaves full screen first: only the picture can be seen and focused there. */
export function outOfFullScreen(open: () => void) {
  if (!document.fullscreenElement) return open();
  void document.exitFullscreen().then(open, open);
}

/** What an `IconButton` needs to be this action. */
export const asButton = (action: Action) => ({
  label: action.label,
  shortcut: action.keys?.[0],
  onClick: () => perform(action),
});

/**
 * Adds actions to Ctrl+K and the shortcut sheet, and turns on their keys, while the component is on
 * screen: `useActions([{ label: "Upload media", group: "Library", run: choose }])`.
 */
export function useActions(actions: Action[], enabled = true) {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    if (!enabled) return;
    active.add(latest);
    // A panel may load while the menu is open.
    somethingNew();
    return () => void active.delete(latest);
  }, [enabled]);
}

/**
 * Things to find in Ctrl+K by name, such as media. Built when the menu opens, and again when one of
 * `changes` is another value than before. `find` returns undefined while they are still loading.
 */
export function useFinder(find: Find, ...changes: unknown[]) {
  const latest = useRef(find);
  latest.current = find;
  useEffect(() => {
    finders.add(latest);
    return () => void finders.delete(latest);
  }, []);
  useEffect(somethingNew, changes);
}

/**
 * One action with a key: `useShortcut("mod+z", "Undo", undo)`.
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
  useActions([{ label, group, keys: [combo], run }], enabled);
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
    // A list to choose one thing from takes all keys. The transcript handles its own first.
    if (
      target?.closest("[role=menu], [role=listbox]:not([aria-multiselectable]), [role=separator]")
    )
      return;
    const typing = target?.closest(TYPING);
    if (document.querySelector("[data-modal]")) return;
    if (target?.closest("[role=dialog]") && !event.ctrlKey && !event.metaKey) return;
    const presses = event.key === " " || event.key === "Enter";
    if (presses && usingKeyboard && target?.closest("button, a, summary, [role=button]")) return;
    const action = [...active]
      .reverse()
      .flatMap((list) => list.current)
      .find((a) => (a.whileTyping || !typing) && a.keys?.some((key) => matches(key, event)));
    if (!action || action.passes?.()) return;
    event.preventDefault();
    action.run(event);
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
