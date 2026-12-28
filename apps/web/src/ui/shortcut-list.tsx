import { useEffect, useState } from "react";
import { Dialog } from "./dialog.tsx";
import { listenForShortcuts, listShortcuts, showShortcut, useShortcut } from "./shortcuts.ts";

/** Listens for shortcuts, and shows all of them when someone presses "?". Render it once. */
export function Shortcuts() {
  const [open, setOpen] = useState(false);
  useEffect(listenForShortcuts, []);
  useShortcut("?", "Show shortcuts", () => setOpen(true), { group: "General" });

  const groups = new Map<string, Map<string, string[]>>();
  for (const { group, label, combo } of open ? listShortcuts() : []) {
    const rows = groups.get(group) ?? new Map<string, string[]>();
    const combos = rows.get(label) ?? [];
    if (!combos.includes(combo)) combos.push(combo);
    groups.set(group, rows.set(label, combos));
  }
  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts" width={720}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: so that the arrow keys can scroll the list */}
      <div tabIndex={0} className="gap-8 sm:columns-2">
        {[...groups].map(([group, rows]) => (
          <section key={group} className="mb-5 break-inside-avoid">
            <h3 className="mb-1 font-semibold text-sm text-text-2">{group}</h3>
            <dl>
              {[...rows].map(([label, combos]) => (
                <div key={label} className="flex min-h-6 items-center justify-between gap-4">
                  <dt>{label}</dt>
                  <dd className="flex gap-1">
                    {combos.map((combo) => (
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
