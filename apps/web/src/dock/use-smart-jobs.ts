import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import type { Job } from "./use-generated.ts";

export const isActive = (job: Job) => job.status === "queued" || job.status === "running";

/** Newest first. */
export const reframes = (projectId: string) =>
  queryOptions({
    queryKey: ["jobs", projectId, "smart.reframe"],
    queryFn: () =>
      read(
        api.projects[":id"].jobs.$get({
          param: { id: projectId },
          query: { type: "smart.reframe" },
        }),
      ),
  });

/** Follows smart edits for as long as the project is open, and says how they ended. */
export function useSmartNews(projectId: string) {
  const queries = useQueryClient();
  const editor = useEditorStore();
  useEffect(() => {
    const { queryKey } = reframes(projectId);
    const again = async () => {
      // One still on its way may be older than this news.
      await queries.cancelQueries({ queryKey });
      await queries.invalidateQueries({ queryKey });
    };
    return listen(
      projectId,
      {
        job: (event) => {
          // The kind of job takes the place of the kind of event.
          if (event.type !== "smart.reframe") return;
          const job = event as unknown as Job;
          const { say } = editor.getState();
          if (job.status === "succeeded") say((job.result as { summary: string }).summary);
          if (job.status === "failed") say(job.error ?? "Reframe did not work.", "error");
          const known = queries.getQueryData(queryKey);
          if (!known?.some((j) => j.id === job.id)) return void again();
          queries.setQueryData(
            queryKey,
            known.map((j) => (j.id === job.id ? { ...j, ...job } : j)),
          );
          // A list asked for earlier may still arrive, and it would say that the job goes on.
          if (!isActive(job)) void again();
        },
      },
      again,
    );
  }, [queries, editor, projectId]);
}
