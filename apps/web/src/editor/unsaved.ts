import { create } from "zustand";

/** Whether the open project has edits that would be lost if the editor closed now. */
export const useUnsaved = create(() => ({ unsaved: false }));

let warn: (() => void) | null = null;
/** Until the returned function is called, Back and Forward stay on this page and call `run`. */
export function holdHistory(run: () => void) {
  const here = location.href;
  warn = () => {
    // The address has changed by now. Put it back before the router sees it.
    history.pushState(null, "", here);
    run();
  };
  return () => {
    warn = null;
  };
}
// Listeners on `window` run in the order they were added, so this must load before the router starts.
window.addEventListener("popstate", (event) => {
  if (!warn) return;
  event.stopImmediatePropagation();
  warn();
});
