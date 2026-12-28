import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { SMART } from "./smart.ts";
import type { Job } from "./use-generated.ts";

/** The smart edits that run on the server. */
const EDITS = ["reframe", "cleanVoice", "cutOut"] as const;
export type ServerEdit = (typeof EDITS)[number];

/** `note` says what the person should know about how it went. */
export const resultOf = (job: Job) => job.result as { summary: string; note?: string };

export const isActive = (job: Job) => job.status === "queued" || job.status === "running";

/** Newest first. */
export const smartJobs = (projectId: string, edit: ServerEdit) =>
  queryOptions({
    queryKey: ["jobs", projectId, `smart.${edit}`],
    queryFn: () =>
      read(
        api.projects[":id"].jobs.$get({
          param: { id: projectId },
          query: { type: `smart.${edit}` },
        }),
      ),
  });

/** Follows smart edits for as long as the project is open, and says how they ended. */
export function useSmartNews(projectId: string) {
  const queries = useQueryClient();
  const editor = useEditorStore();
  useEffect(() => {
    const again = async (edit: ServerEdit) => {
      const { queryKey } = smartJobs(projectId, edit);
      // One still on its way may be older than this news.
      await queries.cancelQueries({ queryKey });
      await queries.invalidateQueries({ queryKey });
    };
    return listen(
      projectId,
      {
        job: (event) => {
          // The kind of job takes the place of the kind of event.
          const edit = EDITS.find((e) => event.type === `smart.${e}`);
          if (!edit) return;
          const job = event as unknown as Job;
          const { say } = editor.getState();
          if (job.status === "succeeded") {
            const { summary, note } = resultOf(job);
            say(note ? `${summary} ${note}` : summary);
          }
          if (job.status === "failed")
            say(job.error ?? `${SMART[edit].title} did not work.`, "error");
          const { queryKey } = smartJobs(projectId, edit);
          const known = queries.getQueryData(queryKey);
          if (!known?.some((j) => j.id === job.id)) return void again(edit);
          queries.setQueryData(
            queryKey,
            known.map((j) => (j.id === job.id ? { ...j, ...job } : j)),
          );
          // A list asked for earlier may still arrive, and it would say that the job goes on.
          if (!isActive(job)) void again(edit);
        },
      },
      () => {
        for (const edit of EDITS) void again(edit);
      },
    );
  }, [queries, editor, projectId]);
}
