import { lazy, Suspense, useEffect, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Boundary } from "../ui/boundary.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { Progress } from "../ui/progress.tsx";
import { useActions } from "../ui/shortcuts.ts";
import { downloadActions } from "./project-downloads.ts";
import { isActive, useExportNews, useExports } from "./use-exports.ts";

const loadDialog = () => import("./export-dialog.tsx");
const ExportDialog = lazy(async () => ({ default: (await loadDialog()).ExportDialog }));

/** In the top bar: the button, the dialog it opens, and how far running exports are. */
export function ExportButton() {
  const projectId = useEditor((s) => s.projectId);
  const [open, setOpen] = useState(false);
  const { data: exports = [] } = useExports(projectId);
  useExportNews(projectId);
  const name = useEditor((s) => s.name);
  const status = useEditor((s) => s.status);
  useActions([
    { label: "Export the video", group: "Editor", run: () => setOpen(true) },
    ...downloadActions({ id: projectId, name }).map((action) => ({
      ...action,
      blocked: () => status !== "saved" && "Wait until your edits are saved.",
    })),
  ]);
  useEffect(() => void loadDialog().catch(() => {}), []);
  const running = exports.filter(isActive);
  const share = running.reduce((sum, e) => sum + e.progress, 0) / running.length;
  return (
    <>
      {running.length > 0 && (
        <Button look="quiet" onClick={() => setOpen(true)}>
          <span className="max-md:sr-only">Exporting</span> {Math.round(share * 100)}%
          <Progress value={share} label="Export" className="w-16 max-md:w-8 max-[359px]:hidden" />
        </Button>
      )}
      <Button
        look="primary"
        // On a phone it looks smaller than the bar but fills it for the finger. There is room for
        // one of the two buttons, and both open the same dialog.
        className={cx(
          "max-md:mr-2 max-[359px]:px-2 touch:rounded-[6px/10px] touch:border-transparent touch:border-y-4 touch:bg-clip-padding",
          running.length > 0 && "max-md:hidden",
        )}
        onClick={() => setOpen(true)}
      >
        Export
      </Button>
      {open && (
        <Boundary>
          <Suspense>
            <ExportDialog onClose={() => setOpen(false)} />
          </Suspense>
        </Boundary>
      )}
    </>
  );
}
