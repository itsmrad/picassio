import { applyOps, OpError, type OpInput, type ProjectDoc, readOps } from "@picassio/core";
import { createContext, useContext } from "react";
import { createStore, useStore } from "zustand";
import { ApiError, api, auth, read, unreachable } from "../lib/api.ts";
import { type Role, VIEW_ONLY } from "../people/roles.ts";
import { toast } from "../ui/toast.tsx";
import { ProjectSync, type Remote, type SyncStatus } from "./sync.ts";

export interface EditorState {
  projectId: string;
  /** Whoever only views gets an answer from every edit, and nothing changes. */
  role: Role;
  name: string;
  /** The series that it is an episode of. */
  seriesId: string | null;
  /** What to draw: saved edits, edits on their way, and any drag in progress. */
  doc: ProjectDoc;
  /** The same without the drag in progress. Changes under a drag when someone else edits. */
  settled: ProjectDoc;
  revision: number;
  /** The revision that the last undo made. Redo is possible while it is the newest. */
  undoneAt: number | null;
  status: SyncStatus;
  /** Selected clips, in the order they were picked. */
  selection: string[];
  /** Shown once, then cleared with `dismiss`. */
  notice: { text: string; kind: "info" | "error" } | null;

  /** The last thing that happened, for screen readers. The count tells two equal ones apart. */
  told: { text: string; count: number };

  /** Edits the project. Returns false, and says why, when the edit is not possible. */
  commit(label: string, ops: OpInput[]): boolean;
  /**
   * Shows an edit without saving it, for every step of a drag. Always starts from the document as
   * it was before the drag. `null` ends the drag; call `commit` after it to keep the result.
   */
  preview(ops: OpInput[] | null): boolean;
  /** False, and says why, when it could not be undone. */
  undo(groupId?: string): Promise<boolean>;
  redo(): Promise<boolean>;
  select(ids: string[], mode?: "replace" | "toggle"): void;
  say(text: string, kind?: "info" | "error"): void;
  /** For what can be seen but not heard. */
  tell(text: string): void;
  dismiss(): void;
  setName(name: string): void;
  /** Call when an event says the project has a newer revision. */
  catchUp(revision?: number): Promise<void>;
  /** Saves waiting edits now, such as after signing in again. */
  retry(): void;
  close(): Promise<unknown>;
}

const GONE = "This clip or track was just deleted.";
/** A 404 is about the whole project. Its own message says so. */
const isGone = (error: Error & { code?: string; status?: number }) =>
  error.code === "not_found" && error.status !== 404;

/** Long enough for a slow connection. Every request is safe to send again. */
const LONGEST_REQUEST_MS = 30_000;
/**
 * shortcut: a save that needs more than this stays unsaved, and the top bar says so. 2 MB, a project
 * of two hours, fits from 9 KB a second. For more, raise the server's own limit of five minutes too.
 */
const LONGEST_PATIENCE_MS = 240_000;
/** Someone else has signed in since. */
const OTHER_PERSON = "other_person";

export function createEditor(
  project: {
    id: string;
    /** Who is editing. */
    userId: string;
    role?: Role;
    seriesId?: string | null;
    name: string;
    doc: ProjectDoc;
    revision: number;
  },
  remote: Remote = serverRemote(project),
) {
  return createStore<EditorState>()((set, get) => {
    let dragging = false;
    /** Set when an undo was refused, so that the next one passes over that edit. */
    let skip = false;
    let closed = false;
    const sync = new ProjectSync(project, remote, {
      onDoc(doc, revision) {
        const clips = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
        set((s) => ({
          revision,
          settled: doc,
          ...(!dragging && { doc }),
          selection: s.selection.every((id) => clips.has(id))
            ? s.selection
            : s.selection.filter((id) => clips.has(id)),
        }));
      },
      onStatus: (status) => set({ status }),
      onRefused(error, label, more) {
        const what = more ? `"${label}" and ${more} more were` : `"${label}" was`;
        const text = `${what} not saved. ${isGone(error) ? GONE : error.message}`;
        // The project's name and the edit are not for whoever is here now.
        if (closed && (error as { code?: string }).code === OTHER_PERSON) return;
        // After leaving, the editor that would show it is gone.
        if (closed) toast(`${get().name}: ${text}`, { kind: "error" });
        else get().say(text, "error");
      },
      onRemoved(clipIds) {
        // Whoever has a clip selected was working on it.
        const mine = get().selection.filter((id) => clipIds.includes(id)).length;
        if (mine) get().say(`${mine > 1 ? "Those clips were" : "That clip was"} just removed.`);
      },
    });

    const { role = "owner" } = project;
    const refuseViewer = () => {
      if (role === "viewer") get().say(VIEW_ONLY);
      return role === "viewer";
    };

    const step = async (done: string, run: () => Promise<{ kept?: number }>) => {
      if (refuseViewer()) return false;
      try {
        const { kept } = await run();
        if (kept) get().say("Undone. Parts you changed later were kept.");
        else get().tell(done);
        return true;
      } catch (error) {
        get().say((error as Error).message);
        return false;
      }
    };

    return {
      projectId: project.id,
      role,
      name: project.name,
      seriesId: project.seriesId ?? null,
      doc: project.doc,
      settled: project.doc,
      revision: project.revision,
      undoneAt: null,
      status: "saved",
      selection: [],
      notice: null,
      told: { text: "", count: 0 },
      commit(label, ops) {
        dragging = false;
        skip = false;
        if (refuseViewer()) return false;
        try {
          sync.commit(get().settled, label, ops);
          get().tell(label);
          return true;
        } catch (error) {
          set((s) => ({ doc: s.settled }));
          if (!(error instanceof OpError)) throw error;
          // Most likely someone else, or an agent, deleted it a moment ago.
          get().say(isGone(error) ? GONE : error.message, "error");
          return false;
        }
      },
      preview(ops) {
        // Said once, by the `commit` at the end of the drag.
        if (role === "viewer") return false;
        dragging = ops !== null;
        if (!ops) {
          set((s) => ({ doc: s.settled }));
          return true;
        }
        try {
          set({ doc: applyOps(get().settled, readOps(ops)) });
          return true;
        } catch (error) {
          // Not a valid place. The last valid one stays on screen.
          if (error instanceof OpError) return false;
          throw error;
        }
      },
      undo: (groupId) =>
        step("Undone.", async () => {
          try {
            const result = await sync.undo(groupId, !groupId && skip);
            set({ undoneAt: result.revision });
            return result;
          } catch (error) {
            const { code, message } = error as { code?: string; message: string };
            if (code !== "undo_blocked") throw error;
            if (groupId) throw new Error(`${message} Undo those first.`);
            skip = true;
            throw new Error(`${message} Undo again to skip it.`);
          }
        }),
      redo: () => step("Done again.", sync.redo),
      select: (ids, mode = "replace") =>
        set((s) => {
          if (mode === "replace") return { selection: ids };
          const kept = s.selection.filter((id) => !ids.includes(id));
          return { selection: [...kept, ...ids.filter((id) => !s.selection.includes(id))] };
        }),
      say: (text, kind = "info") => set({ notice: { text, kind } }),
      tell: (text) => set((s) => ({ told: { text, count: s.told.count + 1 } })),
      dismiss: () => set({ notice: null }),
      setName: (name) => set({ name }),
      catchUp: (revision) => sync.catchUp(revision),
      retry: sync.retry,
      async close() {
        closed = true;
        const done = sync.close();
        if (!sync.unsaved) return done;
        // The editor's own warning went away with its screen.
        const warn = (event: Event) => event.preventDefault();
        window.addEventListener("beforeunload", warn);
        window.addEventListener("online", sync.retry);
        await done;
        window.removeEventListener("beforeunload", warn);
        window.removeEventListener("online", sync.retry);
      },
    };
  });
}
export type Editor = ReturnType<typeof createEditor>;

export const EditorContext = createContext<Editor | null>(null);

export function useEditorStore(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("This component must be inside the editor.");
  return editor;
}
/** `const doc = useEditor((s) => s.doc)` */
export const useEditor = <T>(select: (state: EditorState) => T): T =>
  useStore(useEditorStore(), select);

/**
 * After a 404: false when another tab has signed in as someone else, who cannot see this project. The
 * page then asks to sign in again.
 */
export async function isStillHere(userId: string) {
  const session = await auth.getSession().catch(() => ({ data: null, error: true }));
  if (session.error) throw new ApiError(0, "offline", "The server did not answer.");
  if (session.data?.user.id === userId) return true;
  auth.$store.notify("$sessionSignal");
  return false;
}

function serverRemote({ id, userId }: { id: string; userId: string }): Remote {
  const project = api.projects[":id"];
  const param = { id };
  // Later edits wait for each request, so none may go unanswered for ever.
  const limited = (ms = LONGEST_REQUEST_MS) => ({ init: { signal: AbortSignal.timeout(ms) } });
  let patience = LONGEST_REQUEST_MS;
  /** Gives the next try longer when this one runs out of time, for much data on a slow connection. */
  const patiently = async <T>(ask: (options: ReturnType<typeof limited>) => Promise<T>) => {
    const options = limited(patience);
    try {
      const answer = await ask(options);
      patience = LONGEST_REQUEST_MS;
      return answer;
    } catch (error) {
      if (options.init.signal.aborted) patience = Math.min(patience * 2, LONGEST_PATIENCE_MS);
      throw error;
    }
  };
  return {
    commit: async (json) => {
      const send = () =>
        patiently((options) => read(project.commits.$post({ param, json }, options)));
      try {
        return await send();
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        // Our server always names a code, so something on the way answered in its place.
        if (error.code === "unknown" && [403, 408].includes(error.status)) throw unreachable();
        if (error.status !== 404) throw error;
        // They may have come back since the refusal, so only a second one counts.
        if (await isStillHere(userId)) return send();
        throw new ApiError(401, OTHER_PERSON, "Sign in again to save this.");
      }
    },
    undo: (json) => read(project.undo.$post({ param, json }, limited())),
    redo: (json) => read(project.redo.$post({ param, json }, limited())),
    changes: (after) =>
      patiently((options) =>
        read(project.changes.$get({ param, query: { after: String(after) } }, options)),
      ),
  };
}
