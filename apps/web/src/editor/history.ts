import { useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { api, read } from "../lib/api.ts";
import { useEditor } from "./store.ts";

export type Revision = InferResponseType<(typeof api.projects)[":id"]["history"]["$get"]>[number];

/** The newest revisions, newest first. Follows the project. */
export function useHistory() {
  const id = useEditor((s) => s.projectId);
  const revision = useEditor((s) => s.revision);
  return useQuery({
    queryKey: ["history", id, revision],
    queryFn: () => read(api.projects[":id"].history.$get({ param: { id }, query: {} })),
    placeholderData: (before) => before ?? (revision === 0 ? [] : undefined),
    gcTime: 0,
  });
}

/** The server sends this many at most. Older ones may follow. */
const PAGE = 200;

/** Whether undo and redo would find something of one's own. The same rules as on the server. */
export function possibleSteps(newest: Pick<Revision, "kind" | "undone" | "mine">[]) {
  const mayHaveOlder = newest.length >= PAGE;
  const undo = mayHaveOlder || newest.some((r) => r.mine && r.kind === "edit" && !r.undone);
  let redone = 0;
  for (const { kind, mine } of newest) {
    if (!mine) continue;
    if (kind === "edit") return { undo, redo: false };
    if (kind === "redo") redone++;
    else if (redone > 0) redone--;
    else return { undo, redo: true };
  }
  return { undo, redo: mayHaveOlder };
}

/** Both are possible until the history says otherwise. */
export function usePossibleSteps() {
  const { data, isPlaceholderData } = useHistory();
  const revision = useEditor((s) => s.revision);
  const justUndone = useEditor((s) => s.undoneAt === s.revision);
  const saved = useEditor((s) => s.status === "saved");
  if (!data) return { undo: true, redo: true };
  const { undo, redo } = possibleSteps(data);
  // An edit that is not in the history yet can be undone too.
  const behind = !saved || (isPlaceholderData && revision > 0);
  return { undo: undo || behind, redo: redo || (isPlaceholderData && saved && justUndone) };
}
