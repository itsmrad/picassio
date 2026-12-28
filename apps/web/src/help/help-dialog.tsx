import { lazy, Suspense } from "react";
import { create } from "zustand";
import { Boundary } from "../ui/boundary.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { type Action, outOfFullScreen } from "../ui/shortcuts.ts";

const Help = lazy(() => import("./help.tsx"));
const useHelp = create(() => ({ open: false }));

export const helpAction: Action = {
  label: "Help",
  group: "General",
  also: "guides how to docs stuck",
  run: () => outOfFullScreen(() => useHelp.setState({ open: true })),
};

/** Render it once. */
export function HelpDialog() {
  const open = useHelp((s) => s.open);
  return (
    <Dialog open={open} onClose={() => useHelp.setState({ open: false })} title="Help" width={720}>
      <Boundary>
        <Suspense fallback={<p className="text-text-2">Loading the guides.</p>}>
          <Help />
        </Suspense>
      </Boundary>
    </Dialog>
  );
}
