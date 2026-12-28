import type { Plan } from "@picassio/server/plan";
import type { QueryClient } from "@tanstack/react-query";
import { createStore } from "zustand";
import type { ApiError } from "../lib/api.ts";
import { toast } from "../ui/toast.tsx";
import { isRewritten } from "./plan.ts";
import { getRun, isOutdated, runKey, savePlan } from "./server.ts";

type Change = (plan: Plan) => Plan;
export type Draft = ReturnType<typeof createDraft>;

/** Kept while the app is open: a change that is not saved must survive leaving the screen. */
const drafts = new WeakMap<QueryClient, Map<string, Draft>>();

/** The script of a run as the person changes it. `plan` is what the server had last. */
export function draftOf(queries: QueryClient, runId: string, plan: Plan): Draft {
  const mine = drafts.get(queries) ?? new Map<string, Draft>();
  drafts.set(queries, mine);
  const draft = mine.get(runId) ?? createDraft(queries, runId, plan);
  mine.set(runId, draft);
  draft.refresh(plan);
  return draft;
}

/** For a script that a new brief replaced: nothing leads back to it, so nothing warns about it. */
export function dropDraft(queries: QueryClient, runId: string) {
  drafts.get(queries)?.get(runId)?.drop();
  drafts.get(queries)?.delete(runId);
}

/** The browser asks before it closes or reloads the page, until the returned function is called. */
export function askBeforeLeaving() {
  const ask = (event: BeforeUnloadEvent) => event.preventDefault();
  window.addEventListener("beforeunload", ask);
  return () => window.removeEventListener("beforeunload", ask);
}

/** Saves after every change, one change at a time. */
function createDraft(queries: QueryClient, runId: string, first: Plan) {
  const store = createStore<{
    plan: Plan;
    /** Why the last change is not on the server. It stays on the screen, to be saved again. */
    unsaved: string | null;
  }>(() => ({ plan: first, unsaved: null }));
  let onServer = first;
  /** What the person did since `onServer`, to do again on a newer script. */
  let changes: Change[] = [];
  /** How often a script from somewhere else came on the screen. */
  let replaced = 0;
  let version = first.version;
  let saving = Promise.resolve(true);
  const isSaved = () => store.getState().plan === onServer;
  let dropped = false;
  let stopAsking: (() => void) | undefined;
  /** Closing or reloading the page would lose a change that is not on the server. */
  const guard = () => {
    stopAsking?.();
    stopAsking = dropped || isSaved() ? undefined : askBeforeLeaving();
  };

  /** Shows a script from the server, with these changes on it. Says whether all of them fit. */
  const take = (newest: Plan, mine: Change[] = []) => {
    onServer = newest;
    version = newest.version;
    replaced++;
    changes = [];
    let plan = newest;
    for (const change of mine) {
      const next = change(plan);
      if (JSON.stringify(next) === JSON.stringify(plan)) continue;
      changes.push(change);
      plan = next;
    }
    store.setState({ plan, unsaved: null });
    guard();
    return changes.length === mine.length;
  };
  /** Already approved, or changed in another window: shows what the server has. */
  const takeNewest = async () => {
    const newest = await getRun(runId);
    if (newest.plan) take(newest.plan);
    queries.setQueryData(runKey(runId), newest);
  };
  /** Changed in another window: puts the changes made here on that script. */
  const join = async () => {
    const newest = await getRun(runId);
    if (!newest.plan) return;
    const rewritten = isRewritten(onServer, newest.plan);
    const fit = take(newest.plan, rewritten ? [] : changes) && !rewritten;
    queries.setQueryData(runKey(runId), newest);
    const news = "The script was changed in another window.";
    if (fit) toast(`${news} Your change was added to it: read it again.`);
    else toast(`${news} This is the newest one, without your last change.`, { kind: "error" });
  };
  const saveLatest = async (): Promise<boolean> => {
    if (isSaved()) return true;
    const { plan } = store.getState();
    const sent = changes.length;
    try {
      const answer = await savePlan(runId, { ...plan, version });
      version = answer.plan!.version;
      onServer = plan;
      changes = changes.slice(sent);
      guard();
      queries.setQueryData(runKey(runId), answer);
      store.setState({ unsaved: null });
      return true;
    } catch (error) {
      const { message, code } = error as ApiError;
      try {
        if (!isOutdated(error)) throw error;
        if (code !== "changed_meanwhile") {
          await takeNewest();
          toast(message, { kind: "error" });
          return false;
        }
        await join();
      } catch {
        store.setState({ unsaved: message });
        return false;
      }
      return saveLatest();
    }
  };
  /**
   * Resolves to false when the script the person had on the screen is not the one on the server:
   * it could not be saved, or another one took its place.
   */
  const save = () => {
    const seen = replaced;
    saving = saving.then(saveLatest).then((saved) => saved && seen === replaced);
    return saving;
  };
  return {
    store,
    version: () => version,
    takeNewest,
    save,
    edit(change: Change) {
      const { plan } = store.getState();
      const next = change(plan);
      if (next === plan) return;
      changes.push(change);
      store.setState({ plan: next });
      guard();
      void save();
    },
    /** Takes a newer script, unless the person has a change that is not saved. */
    refresh(plan: Plan) {
      if (isSaved() && plan.version > version) take(plan);
    },
    drop() {
      dropped = true;
      guard();
    },
  };
}
