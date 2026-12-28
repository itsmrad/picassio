import { useEffect, useRef } from "react";
import { helpAction } from "../help/help-dialog.tsx";
import { themeActions } from "../lib/theme.ts";
import { Dialog } from "./dialog.tsx";
import { Loading } from "./loading.tsx";
import { loadEarly, part } from "./part.tsx";
import { type Action, outOfFullScreen, perform, useActions, useCommandMenu } from "./shortcuts.ts";

export const KEY = "mod+k";
export const closeFinder = () => useCommandMenu.setState({ open: false });

export const findAction: Action = {
  label: "Find an action",
  group: "General",
  keys: [KEY],
  whileTyping: true,
  // Holding the keys that just closed it must not open it again.
  run: (event) => event.repeat || outOfFullScreen(() => useCommandMenu.setState({ open: true })),
};
const Finder = part(async () => (await import("./finder.tsx")).Finder, <Loading className="p-4" />);
const ALWAYS = [findAction, helpAction, ...themeActions];

/** Finds and runs every action by its name. Panels add theirs with `useActions`. Render it once. */
export function CommandMenu() {
  const open = useCommandMenu((s) => s.open);
  const chosen = useRef<Action | null>(null);
  useActions(ALWAYS);
  useEffect(() => loadEarly(Finder), []);
  return (
    <Dialog
      open={open}
      onClose={closeFinder}
      title="Find an action"
      width={600}
      bare
      // Later, because an action may move the focus or open a dialog of its own.
      onClosed={() => {
        const action = chosen.current;
        chosen.current = null;
        if (action && !action.blocked?.()) perform(action);
      }}
    >
      <Finder
        onChoose={(action) => {
          chosen.current = action;
          closeFinder();
        }}
      />
    </Dialog>
  );
}
