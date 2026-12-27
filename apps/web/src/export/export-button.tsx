import { lazy, Suspense, useEffect, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Boundary } from "../ui/boundary.tsx";
import { Button } from "../ui/button.tsx";
import { Progress } from "../ui/progress.tsx";
import { isActive, useExportNews, useExports } from "./use-exports.ts";

const loadDialog = () => import("./export-dialog.tsx");
const ExportDialog = lazy(async () => ({ default: (await loadDialog()).ExportDialog }));

/** In the top bar: the button, the dialog it opens, and how far running exports are. */
export function ExportButton() {
  const projectId = useEditor((s) => s.projectId);
  const [open, setOpen] = useState(false);
  const { data: exports = [] } = useExports(projectId);
  useExportNews(projectId);
  useEffect(() => void loadDialog().catch(() => {}), []);
  const running = exports.filter(isActive);
  const share = running.reduce((sum, e) => sum + e.progress, 0) / running.length;
  return (
    <>
      {running.length > 0 && (
        <Button look="quiet" onClick={() => setOpen(true)}>
          <span className="max-md:sr-only">Exporting</span> {Math.round(share * 100)}%
          <Progress value={share} label="Export" className="w-16 max-md:w-8" />
        </Button>
      )}
      <Button
        look="primary"
        // On a phone there is room for one. Both open the same dialog.
        className={running.length > 0 ? "max-md:hidden" : undefined}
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
