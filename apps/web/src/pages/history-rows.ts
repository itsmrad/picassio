import type { InferResponseType } from "hono/client";
import type { api } from "../lib/api.ts";

export type Revision = InferResponseType<(typeof api.projects)[":id"]["history"]["$get"]>[number];

export interface HistoryRow {
  /** The newest revision in the row. */
  key: number;
  /** For an agent turn, what it did first. */
  label: string;
  /** How many edits the row stands for. */
  count: number;
  byAgent: boolean;
  /** Set when it was somebody else. */
  person: string | null;
  undone: boolean;
  /** Set when the row can be undone by itself. */
  groupId: string | null;
  createdAt: string;
}

const MINUTE = 60_000;

/** One row per agent turn, and one for the same edit made again within a minute. Newest first. */
export function historyRows(revisions: Revision[]): HistoryRow[] {
  const rows: HistoryRow[] = [];
  for (const edit of revisions) {
    if (edit.kind !== "edit") continue;
    const last = rows.at(-1);
    const person = edit.mine ? null : edit.person;
    const sameGroup = !!edit.groupId && edit.groupId === last?.groupId;
    const again =
      !edit.groupId &&
      !last?.groupId &&
      last?.label === edit.label &&
      last.person === person &&
      last.undone === edit.undone &&
      Date.parse(last.createdAt) - Date.parse(edit.createdAt) < MINUTE;
    if (last && (sameGroup || again)) {
      last.count++;
      last.label = edit.label;
      // A turn counts as undone only when nothing of it is left.
      last.undone &&= edit.undone;
      continue;
    }
    rows.push({
      key: edit.revision,
      label: edit.label,
      count: 1,
      byAgent: edit.author === "agent",
      person,
      undone: edit.undone,
      groupId: edit.groupId,
      createdAt: edit.createdAt,
    });
  }
  return rows;
}
