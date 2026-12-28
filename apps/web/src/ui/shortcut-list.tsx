import { useEffect, useState } from "react";
import { Dialog } from "./dialog.tsx";
import {
  listActions,
  listenForShortcuts,
  outOfFullScreen,
  showShortcut,
  useShortcut,
} from "./shortcuts.ts";

/** Listens for shortcuts, and shows all of them when someone presses "?". Render it once. */
export function Shortcuts() {
  const [open, setOpen] = useState(false);
  useEffect(listenForShortcuts, []);
  useShortcut("?", "Show shortcuts", () => outOfFullScreen(() => setOpen(true)), {
    group: "General",
  });

  const actions = open ? listActions().filter((action) => action.keys) : [];
  const groups = Map.groupBy(actions, (action) => action.group);
  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts" width={720}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: so that the arrow keys can scroll the list */}
      <div tabIndex={0} className="gap-8 sm:columns-2">
        {[...groups].map(([group, rows]) => (
          <section key={group} className="mb-5 break-inside-avoid">
            <h3 className="mb-1 font-semibold text-sm text-text-2">{group}</h3>
            <dl>
              {rows.map(({ label, keys }) => (
                <div key={label} className="flex min-h-6 items-center justify-between gap-4">
                  <dt>{label}</dt>
                  <dd className="flex gap-1">
                    {keys!.map((combo) => (
                      <kbd
                        key={combo}
                        className="rounded-clip bg-bg-3 px-1.5 py-0.5 font-sans text-sm text-text-1"
                      >
                        {showShortcut(combo)}
                      </kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
