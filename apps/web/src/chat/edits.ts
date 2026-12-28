import { useMemo } from "react";
import { useHistory } from "../editor/history.ts";
import type { Edit } from "./types.ts";

// shortcut: the server gives the newest 200 edits, so older turns lose their list. Ask for the
// edits of a turn by its group once people work that long in one chat.
/** What each turn changed, oldest first, by the turn's group. Follows the project. */
export function useEdits(): Map<string, Edit[]> {
  const history = useHistory();
  return useMemo(() => {
    const byGroup = new Map<string, Edit[]>();
    for (const { groupId, kind, ...edit } of history.data ?? []) {
      if (!groupId || kind !== "edit") continue;
      byGroup.set(groupId, [edit, ...(byGroup.get(groupId) ?? [])]);
    }
    return byGroup;
  }, [history.data]);
}
