import { useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { Progress } from "../ui/progress.tsx";
import { ExportDialog } from "./export-dialog.tsx";
import { isActive, useExportNews, useExports } from "./use-exports.ts";

/** In the top bar: the button, the dialog it opens, and how far running exports are. */
export function ExportButton() {
  const projectId = useEditor((s) => s.projectId);
  const [open, setOpen] = useState(false);
  const { data: exports = [] } = useExports(projectId);
  useExportNews(projectId);
  const running = exports.filter(isActive);
  const share = running.reduce((sum, e) => sum + e.progress, 0) / running.length;
  return (
    <>
      {running.length > 0 && (
        <Button look="quiet" onClick={() => setOpen(true)}>
          Exporting {Math.round(share * 100)}%
          <Progress value={share} label="Export" className="w-16" />
        </Button>
      )}
      <Button look="primary" onClick={() => setOpen(true)}>
        Export
      </Button>
      {open && <ExportDialog onClose={() => setOpen(false)} />}
    </>
  );
}
