import {
  applyOps,
  diffDocs,
  emptyProject,
  Op,
  type OpInput,
  type ProjectDoc,
} from "@picassio/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createEditor } from "../src/editor/store.ts";
import type { Change, Remote } from "../src/editor/sync.ts";
import { auth } from "../src/lib/api.ts";
import { toast } from "../src/ui/toast.tsx";

vi.mock("../src/ui/toast.tsx", () => ({ toast: vi.fn() }));
vi.mock("../src/lib/api.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/api.ts")>()),
  auth: { getSession: vi.fn(), $store: { notify: vi.fn() } },
}));
beforeEach(() => {
  vi.mocked(toast).mockClear();
  vi.stubGlobal("window", new EventTarget());
});
afterEach(() => vi.restoreAllMocks());

/** A server in memory, whose answers can be held back, lost, or refused. */
function fakeServer() {
  let doc = emptyProject();
  let revision = 0;
  const changes: Change[] = [];
  const save = (next: ProjectDoc, clientId: string | null) => {
    const effects = diffDocs(doc, next);
    changes.push({ revision: ++revision, clientId, effects });
    doc = next;
    return { revision, effects };
  };
  const failures: unknown[] = [];
  const lostAnswers: unknown[] = [];
  const seen = new Set<string>();
  const remote: Remote = {
    commit: async ({ ops, clientId, commitId }) => {
      await Promise.resolve();
      if (failures.length) throw failures.shift();
      if (seen.has(commitId)) return { revision, effects: [] };
      seen.add(commitId);
      const answer = save(applyOps(doc, ops), clientId);
      if (lostAnswers.length) throw lostAnswers.shift();
      return answer;
    },
    undo: async () => ({ revision, effects: [] }),
    redo: async () => ({ revision, effects: [] }),
    // The real server also answers with 500 at a time.
    changes: async (after) => {
      if (failures.length) throw failures.shift();
      if (server.refuseChanges) throw Object.assign(new Error("Not allowed."), { status: 403 });
      return changes.filter((c) => c.revision > after).slice(0, 500);
    },
  };
  const server = {
    refuseChanges: false,
    remote,
    failures,
    lostAnswers,
    start: { id: "prj", userId: "usr", name: "Test", doc, revision },
    agent: (ops: OpInput[], clientId: string | null = null) =>
      save(applyOps(doc, ops as never), clientId).revision,
    doc: () => doc,
  };
  return server;
}
const text = (id: string, startMs: number): OpInput => ({
  type: "clip.add",
  trackId: "trk_overlay",
  clip: { id, type: "text", startMs, durationMs: 1000, text: id },
});
const ids = (doc: ProjectDoc) => doc.tracks.flatMap((t) => t.clips.map((c) => c.id));
const saved = (editor: ReturnType<typeof createEditor>) =>
  vi.waitFor(() => expect(editor.getState().status).toBe("saved"), { timeout: 3000 });

test("edits show at once and are saved in order", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  editor.getState().commit("Add", [text("a", 0)]);
  editor.getState().commit("Add", [text("b", 2000)]);
  expect(ids(editor.getState().doc)).toEqual(["a", "b"]);
  expect(editor.getState().status).toBe("saving");
  await saved(editor);
  expect(server.doc()).toEqual(editor.getState().doc);
  expect(editor.getState().revision).toBe(2);
});

test("a refused edit goes away and says why, later ones stay", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(Object.assign(new Error("Track is locked."), { status: 422 }));
  editor.getState().commit("Add title", [text("a", 0)]);
  editor.getState().commit("Add", [text("b", 2000)]);
  await saved(editor);
  expect(ids(editor.getState().doc)).toEqual(["b"]);
  expect(editor.getState().notice?.text).toContain("Track is locked.");
});

test("an edit with too many clips is not made, and says why", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  const { commit, preview } = editor.getState();
  commit("Add", [text("a", 0)]);
  await saved(editor);
  const clipIds = Array.from({ length: 5001 }, (_, i) => `clip_${i}`);
  const remove: OpInput[] = [{ type: "clip.remove", clipIds }];

  expect(preview(remove)).toBe(false);
  expect(editor.getState().notice, "a drag says nothing at each step").toBeNull();
  expect(commit("Remove clips", remove)).toBe(false);
  expect(editor.getState().notice).toMatchObject({ kind: "error" });
  expect(editor.getState().notice?.text).toContain("One edit can hold 5000 parts");
  expect(editor.getState().status).toBe("saved");
  expect(ids(editor.getState().doc)).toEqual(["a"]);
});

test("a saved edit stays, and is not called refused, when what came before it cannot be read", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.agent([Op.parse(text("agent", 0))]);
  server.refuseChanges = true;
  editor.getState().commit("Add", [text("a", 2000)]);
  await saved(editor);
  expect(ids(server.doc())).toEqual(["agent", "a"]);
  expect(ids(editor.getState().doc)).toEqual(["a"]);
  expect(editor.getState().notice).toBeNull();
  editor.getState().commit("Add", [text("b", 4000)]);
  await saved(editor);
  expect(ids(editor.getState().doc)).toEqual(["a", "b"]);

  server.refuseChanges = false;
  await editor.getState().catchUp();
  expect(ids(editor.getState().doc)).toEqual(["agent", "a", "b"]);
  expect(editor.getState().doc).toEqual(server.doc());
});

test("keeps edits while offline and saves them later", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(Object.assign(new Error("Offline"), { status: 0 }));
  editor.getState().commit("Add", [text("a", 0)]);
  await vi.waitFor(() => expect(editor.getState().status).toBe("offline"));
  expect(ids(editor.getState().doc)).toEqual(["a"]);
  await saved(editor);
  expect(ids(server.doc())).toEqual(["a"]);
});

test("an edit whose answer got lost is not applied twice", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  editor.getState().commit("Add", [text("a", 0), text("b", 5000)]);
  await saved(editor);
  server.lostAnswers.push(Object.assign(new Error("Offline"), { status: 0 }));
  editor.getState().commit("Cut", [{ type: "range.delete", startMs: 1000, endMs: 2000 }]);
  await vi.waitFor(() => expect(editor.getState().status).toBe("offline"));
  await saved(editor);
  const clips = server.doc().tracks.flatMap((t) => t.clips.map((c) => c.startMs));
  expect(clips).toEqual([0, 4000]);
  expect(editor.getState().doc).toEqual(server.doc());
});

test("catches up from far behind, and is not offline afterwards", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  for (let i = 1; i <= 620; i++) {
    server.agent([Op.parse({ type: "project.update", masterGainDb: -(i % 50) })]);
  }
  server.failures.push(Object.assign(new Error("Offline"), { status: 0 }));
  await editor.getState().catchUp(620);
  expect(editor.getState()).toMatchObject({ revision: 620, status: "saved" });
  expect(editor.getState().doc).toEqual(server.doc());
});

test("keeps edits when the session ends, and saves them after signing in again", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(Object.assign(new Error("Please sign in."), { status: 401 }));
  editor.getState().commit("Add", [text("a", 0)]);
  await vi.waitFor(() => expect(editor.getState().status).toBe("signed-out"));
  expect(ids(editor.getState().doc)).toEqual(["a"]);
  await saved(editor);
  expect(ids(server.doc())).toEqual(["a"]);
});

test("saves at once when told that the reason for waiting is gone", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  const signedOut = () => Object.assign(new Error("Please sign in."), { status: 401 });
  // Four refusals in a row put the next try four seconds away.
  server.failures.push(signedOut(), signedOut(), signedOut(), signedOut());
  editor.getState().commit("Add", [text("a", 0)]);
  await vi.waitFor(() => {
    editor.getState().retry();
    expect(editor.getState().status).toBe("saved");
  }, 1000);
  expect(ids(server.doc())).toEqual(["a"]);
});

test("discarded edits are not sent after all", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(Object.assign(new Error("Please sign in."), { status: 401 }));
  editor.getState().commit("Add", [text("a", 0)]);
  editor.getState().commit("Add", [text("b", 2000)]);
  await vi.waitFor(() => expect(editor.getState().status).toBe("signed-out"));
  editor.getState().close();
  editor.getState().retry();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(ids(server.doc())).toEqual([]);
});

test("does not speak of unsaved edits when there are none", async () => {
  const server = fakeServer();
  const { changes } = server.remote;
  let answers = 0;
  server.remote.changes = async (after) => {
    if (!answers++) throw Object.assign(new Error("Offline"), { status: 0 });
    return changes(after);
  };
  const editor = createEditor(server.start, server.remote);
  const seen: string[] = [];
  editor.subscribe((s) => seen.push(s.status));
  await editor.getState().catchUp(server.agent([text("agent", 0)]));
  expect(ids(editor.getState().doc)).toEqual(["agent"]);
  expect(new Set(seen)).toEqual(new Set(["saved"]));
});

test("an agent's edit merges with edits on their way", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  const revision = server.agent([text("agent", 5000)]);
  editor.getState().commit("Add", [text("mine", 0)]);
  await editor.getState().catchUp(revision);
  await saved(editor);
  expect(ids(editor.getState().doc).sort()).toEqual(["agent", "mine"]);
  expect(server.doc()).toEqual(editor.getState().doc);
});

test("reads the changes only when someone else saved in between", async () => {
  const server = fakeServer();
  const changes = vi.spyOn(server.remote, "changes");
  const editor = createEditor(server.start, server.remote);
  editor.getState().commit("Add", [text("a", 0)]);
  await saved(editor);
  expect(changes).not.toHaveBeenCalled();
  // The news of these has not arrived yet.
  server.agent([text("agent", 5000)]);
  server.agent([Op.parse({ type: "project.update", masterGainDb: -3 })]);
  editor.getState().commit("Add", [text("b", 2000)]);
  await saved(editor);
  expect(changes).toHaveBeenCalledTimes(1);
  expect(editor.getState().revision).toBe(4);
  expect(editor.getState().doc).toEqual(server.doc());
});

test("a second undo passes over an edit that cannot be undone", async () => {
  const server = fakeServer();
  const asked: (boolean | undefined)[] = [];
  server.remote.undo = async ({ skip }) => {
    asked.push(skip);
    if (!skip) throw Object.assign(new Error("In the way."), { status: 409, code: "undo_blocked" });
    return { revision: 0, effects: [] };
  };
  const editor = createEditor(server.start, server.remote);
  await editor.getState().undo();
  expect(editor.getState().notice?.text).toBe("In the way. Undo again to skip it.");
  await editor.getState().undo();
  // A new edit starts over.
  editor.getState().commit("Add", [text("a", 0)]);
  await saved(editor);
  await editor.getState().undo();
  expect(asked).toEqual([false, true, false]);
});

test("redo is not offered for an undo that someone else has edited after", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  const undone = server.agent([text("agent", 0)]);
  server.remote.undo = async () => ({ revision: undone, effects: [] });
  await editor.getState().undo();
  expect(editor.getState()).toMatchObject({ undoneAt: undone, revision: undone });
  server.remote.undo = async () => {
    const revision = server.agent([text("second", 5000)]);
    server.agent([text("later", 9000)]);
    return { revision, effects: [] };
  };
  await editor.getState().undo();
  expect(editor.getState()).toMatchObject({ undoneAt: undone + 1, revision: undone + 2 });
});

test("a drag shows each step from where it began, and leaves nothing behind", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  editor.getState().commit("Add", [text("a", 0), text("b", 5000)]);
  await saved(editor);
  const { preview } = editor.getState();
  const move = (startMs: number): OpInput[] => [
    { type: "clip.move", moves: [{ clipId: "a", trackId: "trk_overlay", startMs }] },
  ];
  const start = () =>
    editor
      .getState()
      .doc.tracks.flatMap((t) => t.clips)
      .find((c) => c.id === "a")!.startMs;
  expect(preview(move(1000))).toBe(true);
  expect(preview(move(2000))).toBe(true);
  expect(start()).toBe(2000);
  preview(null);
  expect(start()).toBe(0);
  expect(server.doc()).toEqual(editor.getState().doc);
});

test("says so when another window removes the clip someone works on", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  const { commit, select, catchUp, dismiss } = editor.getState();
  commit(
    "Add",
    ["a", "b", "c", "d"].map((id, i) => text(id, i * 2000)),
  );
  await saved(editor);
  const remove = (id: string, by: string | null) =>
    catchUp(server.agent([{ type: "clip.remove", clipIds: [id] }], by));

  select(["a"]);
  await remove("b", "window:other");
  expect(editor.getState().notice, "nobody was working on that one").toBeNull();
  await remove("a", "window:other");
  expect(editor.getState().notice?.text).toBe("That clip was just removed.");
  expect(editor.getState().selection).toEqual([]);
  dismiss();
  select(["c"]);
  await remove("c", null);
  expect(editor.getState().notice, "an agent says itself what it did").toBeNull();

  // This edit left before the news of the removal came.
  server.agent([{ type: "clip.remove", clipIds: ["d"] }], "window:other");
  commit("Trim clip", [{ type: "clip.trim", clipId: "d", edge: "end", toMs: 9000 }]);
  await saved(editor);
  expect(editor.getState().notice?.text).toBe(
    '"Trim clip" was not saved. This clip or track was just deleted.',
  );
});

test("whoever may only view is told so, and nothing is changed or sent", async () => {
  const server = fakeServer();
  const editor = createEditor({ ...server.start, role: "viewer" }, server.remote);
  const before = editor.getState().doc;
  expect(editor.getState().preview([text("a", 0)])).toBe(false);
  expect(editor.getState().commit("Add title", [text("a", 0)])).toBe(false);
  expect(await editor.getState().undo()).toBe(false);
  expect(await editor.getState().redo()).toBe(false);
  expect(editor.getState().notice?.text).toContain("You can only view this");
  expect(editor.getState().doc).toBe(before);
  expect(editor.getState().status).toBe("saved");
});

const offline = () => Object.assign(new Error("Offline."), { status: 0 });

test("an edit made while others wait for the connection does not hide that they wait", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(offline());
  editor.getState().commit("Add", [text("a", 0)]);
  await vi.waitFor(() => expect(editor.getState().status).toBe("offline"));
  editor.getState().commit("Add", [text("b", 2000)]);
  expect(editor.getState().status).toBe("offline");
  await saved(editor);
  expect(ids(server.doc())).toEqual(["a", "b"]);
});

test("edits on their way are saved after leaving, also when the first try fails", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(offline());
  editor.getState().commit("Add", [text("a", 0)]);
  editor.getState().commit("Add", [text("b", 2000)]);
  await editor.getState().close();
  expect(ids(server.doc())).toEqual(["a", "b"]);
});

test("says which edits were lost when the server stays away after leaving", async () => {
  vi.useFakeTimers();
  try {
    const server = fakeServer();
    const editor = createEditor(server.start, server.remote);
    server.failures.push(...Array.from({ length: 50 }, offline));
    editor.getState().commit("Add", [text("a", 0)]);
    editor.getState().commit("Trim", [text("b", 2000)]);
    const closed = vi.fn();
    void editor.getState().close().then(closed);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(closed).toHaveBeenCalled();
    expect(ids(server.doc())).toEqual([]);
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      'Test: "Add" and 1 more were not saved. Offline.',
      { kind: "error" },
    );
  } finally {
    vi.useRealTimers();
  }
});

test("closing the tab after leaving warns until the edits are saved", async () => {
  const closingTabWarns = () =>
    !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(offline());
  editor.getState().commit("Add", [text("a", 0)]);
  const closed = editor.getState().close();
  expect(closingTabWarns()).toBe(true);
  await closed;
  expect(ids(server.doc())).toEqual(["a"]);
  expect(closingTabWarns()).toBe(false);
});

test("each edit refused after leaving is told", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  const locked = () => Object.assign(new Error("Track is locked."), { status: 422 });
  server.failures.push(locked(), locked());
  editor.getState().commit("Add", [text("a", 0)]);
  editor.getState().commit("Trim", [text("b", 2000)]);
  await editor.getState().close();
  expect(vi.mocked(toast).mock.calls.map(([told]) => told)).toEqual([
    'Test: "Add" was not saved. Track is locked.',
    'Test: "Trim" was not saved. Track is locked.',
  ]);
});

test("undo of an edit that is then refused leaves the edit before it alone", async () => {
  const server = fakeServer();
  const undo = vi.spyOn(server.remote, "undo");
  const editor = createEditor(server.start, server.remote);
  editor.getState().commit("Add", [text("a", 0)]);
  await saved(editor);
  server.failures.push(Object.assign(new Error("Track is locked."), { status: 422 }));
  editor.getState().commit("Add", [text("b", 2000)]);
  await editor.getState().undo();
  expect(undo).not.toHaveBeenCalled();
  expect(ids(editor.getState().doc)).toEqual(["a"]);
  // The next one is about the edit before.
  await editor.getState().undo();
  expect(undo).toHaveBeenCalledTimes(1);
});

test("undo of an edit that someone left behind does not reach an older one", async () => {
  const server = fakeServer();
  const undo = vi.spyOn(server.remote, "undo");
  const editor = createEditor(server.start, server.remote);
  server.failures.push(offline());
  editor.getState().commit("Add", [text("a", 0)]);
  void editor.getState().undo();
  await vi.waitFor(() => expect(editor.getState().status).toBe("offline"));
  await editor.getState().close();
  expect(undo).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

test("an undo whose answer got lost is asked for again as the same one", async () => {
  const server = fakeServer();
  const asked: string[] = [];
  server.remote.undo = async ({ commitId }) => {
    asked.push(commitId);
    if (asked.length === 1) throw offline();
    return { revision: 0, effects: [] };
  };
  const editor = createEditor(server.start, server.remote);
  expect(await editor.getState().undo()).toBe(true);
  expect(asked).toEqual([asked[0], asked[0]]);
  expect(editor.getState().notice).toBeNull();
  await editor.getState().undo();
  expect(asked[2]).not.toBe(asked[0]);
});

test("tries again at once after leaving when the connection returns", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  // Four failures in a row put the next try four seconds away.
  server.failures.push(offline(), offline(), offline(), offline());
  editor.getState().commit("Add", [text("a", 0)]);
  void editor.getState().close();
  await vi.waitFor(() => {
    window.dispatchEvent(new Event("online"));
    expect(ids(server.doc())).toEqual(["a"]);
  }, 1000);
});

test("says that the project is gone, not a clip, when it was deleted after leaving", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  const gone = { status: 404, code: "not_found" };
  server.failures.push(Object.assign(new Error("Project was not found."), gone));
  editor.getState().commit("Add", [text("a", 0)]);
  await editor.getState().close();
  expect(toast).toHaveBeenCalledExactlyOnceWith(
    'Test: "Add" was not saved. Project was not found.',
    { kind: "error" },
  );
});

/** The real way to the server, with these answers in turn. Returns the commit id of each request. */
function answering(...answers: ((init: RequestInit) => Response | Promise<Response>)[]) {
  const sent: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    sent.push(JSON.parse(String(init?.body)).commitId);
    return answers[Math.min(sent.length, answers.length) - 1]!(init!);
  });
  return sent;
}
const added = () => {
  const { doc } = fakeServer().start;
  const next = applyOps(doc, [Op.parse(text("a", 0))]);
  return Response.json({ revision: 1, effects: diffDocs(doc, next) });
};

test.each([403, 408])(
  "a %s page of something on the way does not drop the edit",
  async (status) => {
    const sent = answering(() => new Response("<html>Blocked</html>", { status }), added);
    const editor = createEditor(fakeServer().start);
    editor.getState().commit("Add", [text("a", 0)]);
    await saved(editor);
    expect(sent).toEqual([sent[0], sent[0]]);
    expect(ids(editor.getState().doc)).toEqual(["a"]);
    expect(editor.getState().notice).toBeNull();
  },
);

const never = ({ signal }: RequestInit) =>
  new Promise<Response>((_, reject) =>
    signal?.addEventListener("abort", () => reject(signal.reason)),
  );

test("a save that is never answered is sent again", async () => {
  const limit = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(limit.signal);
  const sent = answering(never, added);
  const editor = createEditor(fakeServer().start);
  editor.getState().commit("Add", [text("a", 0)]);
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  limit.abort();
  await vi.waitFor(() => expect(editor.getState().status).toBe("offline"));
  await saved(editor);
  expect(sent).toEqual([sent[0], sent[0]]);
});

test.each(["undo", "redo", "changes"] as const)(
  "an edit behind a request for %s that is never answered is still saved",
  async (path) => {
    const limit = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(limit.signal);
    const asked: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).endsWith("/commits")) return added();
      asked.push(init?.body);
      if (asked.length === 1) return never(init!);
      return Response.json(path === "changes" ? [] : { revision: 0, effects: [] });
    });
    const editor = createEditor(fakeServer().start);
    const { undo, redo, catchUp } = editor.getState();
    const done = { undo, redo, changes: () => catchUp(1) }[path]();
    editor.getState().commit("Add", [text("a", 0)]);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    limit.abort();
    await saved(editor);
    await done;
    expect(ids(editor.getState().doc)).toEqual(["a"]);
    // The same id again, so that it is done once.
    expect(asked).toEqual([asked[0], asked[0]]);
    expect(editor.getState().notice).toBeNull();
  },
);

test.each(["commits", "changes"])(
  "a slow connection gets longer on each try, until the %s are through",
  async (path) => {
    vi.useFakeTimers();
    try {
      const limits: number[] = [];
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const limit = new AbortController();
        setTimeout(() => limit.abort(), ms);
        limits.push(ms);
        return limit.signal;
      });
      vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
        const slow = new Promise<Response>((resolve) => {
          const answer = () => (String(url).includes("/commits") ? added() : Response.json([]));
          setTimeout(() => resolve(answer()), String(url).includes(path) ? 100_000 : 0);
        });
        return Promise.race([slow, never(init!)]);
      });
      const editor = createEditor(fakeServer().start);
      if (path === "changes") void editor.getState().catchUp(1);
      editor.getState().commit("Add", [text("a", 0)]);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(editor.getState().status).toBe("saved");
      expect(ids(editor.getState().doc)).toEqual(["a"]);
      // An answer in time ends the extra patience.
      editor.getState().commit("Add", [text("b", 2000)]);
      await vi.advanceTimersByTimeAsync(0);
      expect(limits).toEqual([
        30_000,
        60_000,
        120_000,
        30_000,
        ...(path === "changes" ? [30_000] : []),
      ]);
    } finally {
      vi.useRealTimers();
    }
  },
);

test("whoever signs in next is not told about the edits of the person before", async () => {
  vi.useFakeTimers();
  try {
    answering(() => Response.json({ error: { code: "not_found", message: "" } }, { status: 404 }));
    vi.mocked(auth.getSession).mockResolvedValue({ data: { user: { id: "other" } } } as never);
    const editor = createEditor(fakeServer().start);
    editor.getState().commit("Add", [text("a", 0)]);
    const closed = vi.fn();
    void editor.getState().close().then(closed);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(closed).toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("an undo whose answer got lost is asked for again as the same one", async () => {
  const server = fakeServer();
  const asked: string[] = [];
  server.remote.undo = async ({ commitId }) => {
    asked.push(commitId);
    if (asked.length === 1) throw offline();
    return { revision: 0, effects: [] };
  };
  const editor = createEditor(server.start, server.remote);
  expect(await editor.getState().undo()).toBe(true);
  expect(asked).toEqual([asked[0], asked[0]]);
  expect(editor.getState().notice).toBeNull();
  await editor.getState().undo();
  expect(asked[2]).not.toBe(asked[0]);
});
