import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Progress } from "../ui/progress.tsx";
import { openProject, type Step } from "./open-project.ts";

interface Props {
  files: File[];
  onChooseAgain(): void;
  onClose(): void;
}

/** Shows how far it is, then opens the project. Closing it stops everything. */
export function OpenProjectDialog({ files, onChooseAgain, onClose }: Props) {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const [step, setStep] = useState<Step | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    const { signal } = stop;
    setProblem(null);
    openProject(files, setStep, signal).then(
      (id) => {
        void queries.invalidateQueries({ queryKey: ["projects"] });
        if (!signal.aborted) go(`/project/${id}`);
      },
      (error: Error) => {
        if (!signal.aborted) setProblem(error.message);
      },
    );
    return () => stop.abort();
  }, [files, go, queries]);
  return (
    <Dialog
      open
      onClose={onClose}
      title="Open a project file"
      description={
        files.length > 1 ? `${files[0]!.name} and ${files.length - 1} more` : files[0]?.name
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {problem && (
            <Button look="primary" onClick={onChooseAgain}>
              Choose again
            </Button>
          )}
        </>
      }
    >
      {problem ? (
        <p role="alert" className="text-danger">
          {problem}
        </p>
      ) : (
        <div role="status" className="flex flex-col gap-2">
          <p className="text-text-2">{step?.label}</p>
          <Progress value={step?.share ?? 0} label="Opening the project" />
        </div>
      )}
    </Dialog>
  );
}
