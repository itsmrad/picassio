import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SettingRows } from "../export/setting-rows.tsx";
import {
  type Choice,
  FORMATS,
  lastChoice,
  PLACES,
  rememberChoice,
  requestOf,
} from "../export/settings.ts";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { Dialog } from "../ui/dialog.tsx";
import type { ClipProject } from "./clip-player.tsx";

/** A picture is of one moment, which clips do not share. */
const TOGETHER = FORMATS.filter((format) => format.value !== "png");
const started = () => {
  const choice = lastChoice();
  return choice.format === "png" ? PLACES[0]!.choice : choice;
};

/** Exports several clips with the same settings. */
export function ExportSeveral({ projects, onClose }: { projects: ClipProject[]; onClose(): void }) {
  const queries = useQueryClient();
  const [choice, setChoice] = useState<Choice>(started);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Started already, so that trying again after a problem does not export them twice. */
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const left = projects.filter((project) => !done.has(project.id));
  const change = (some: Partial<Choice>) => {
    setChoice({ ...choice, ...some });
    rememberChoice({ ...choice, ...some });
  };
  const start = async () => {
    setBusy(true);
    setProblem(null);
    const sent = new Set(done);
    try {
      for (const { id, doc } of left) {
        const json = requestOf(choice, doc.canvas);
        await read(api.projects[":id"].exports.$post({ param: { id }, json }));
        sent.add(id);
        void queries.invalidateQueries({ queryKey: ["exports", id] });
      }
      onClose();
    } catch (error) {
      setDone(sent);
      setProblem(
        `${sent.size} of ${projects.length} exports were started. ${(error as Error).message}`,
      );
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      width={480}
      title={projects.length === 1 ? "Export 1 clip" : `Export ${projects.length} clips`}
      description="Each clip becomes a file of its own. Its card shows when it is ready to download."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button look="primary" busy={busy} onClick={start}>
            Export
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <SettingRows
          choice={choice}
          canvas={projects[0]!.doc.canvas}
          formats={TOGETHER}
          onChange={change}
        />
        {choice.format !== "gif" && (
          <Checkbox
            label="Set the loudness that social apps play at"
            checked={choice.evenLoudness}
            onChange={(evenLoudness) => change({ evenLoudness })}
          />
        )}
        {problem && (
          <p role="alert" className="text-danger text-sm">
            {problem}
          </p>
        )}
      </div>
    </Dialog>
  );
}
