import type { Plan } from "@picassio/server/plan";
import type { QueryClient } from "@tanstack/react-query";
import { createStore } from "zustand";
import type { ApiError } from "../lib/api.ts";
import { toast } from "../ui/toast.tsx";
import { getRun, isOutdated, runKey, savePlan } from "./server.ts";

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

  const take = (plan: Plan) => {
    onServer = plan;
    version = plan.version;
    store.setState({ plan, unsaved: null });
    guard();
  };
  /** Changed in another window, or already approved: shows what the server has. */
  const takeNewest = async () => {
    const newest = await getRun(runId);
    queries.setQueryData(runKey(runId), newest);
    if (newest.plan) take(newest.plan);
  };
  const saveLatest = async () => {
    if (isSaved()) return true;
    const { plan } = store.getState();
    try {
      const answer = await savePlan(runId, { ...plan, version });
      version = answer.plan!.version;
      onServer = plan;
      guard();
      queries.setQueryData(runKey(runId), answer);
      store.setState({ unsaved: null });
      return true;
    } catch (error) {
      const { message, code } = error as ApiError;
      try {
        if (!isOutdated(error)) throw error;
        await takeNewest();
        const changed =
          "The script was changed in another window. This is the newest one, without your last change.";
        toast(code === "changed_meanwhile" ? changed : message, { kind: "error" });
      } catch {
        store.setState({ unsaved: message });
      }
      return false;
    }
  };
  /** Resolves to false when the script on the screen is not the one on the server. */
  const save = () => {
    saving = saving.then(saveLatest);
    return saving;
  };
  return {
    store,
    version: () => version,
    takeNewest,
    save,
    edit(change: (plan: Plan) => Plan) {
      store.setState(({ plan }) => ({ plan: change(plan) }));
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
