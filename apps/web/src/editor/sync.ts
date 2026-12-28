import {
  applyEffects,
  applyOps,
  type Effect,
  Op,
  type OpInput,
  type ProjectDoc,
} from "@picassio/core";

export interface CommitResult {
  revision: number;
  /** What this one revision changed. */
  effects: Effect[];
  kept?: number;
}
export interface Change {
  revision: number;
  clientId: string | null;
  effects: Effect[];
}

/** What sync needs from the server. Tests replace it. */
export interface Remote {
  /** `commitId` stays the same when an edit is sent again, so that it is saved once. */
  commit(input: {
    ops: Op[];
    label: string;
    clientId: string;
    commitId: string;
  }): Promise<CommitResult>;
  undo(input: { clientId: string; groupId?: string; skip?: boolean }): Promise<CommitResult>;
  redo(input: { clientId: string }): Promise<CommitResult>;
  changes(after: number): Promise<Change[]>;
}

/** "offline" and "signed-out" mean that edits wait here, and are lost if the page closes. */
export type SyncStatus = "saved" | "saving" | "offline" | "signed-out";
interface Handlers {
  onDoc(doc: ProjectDoc, revision: number): void;
  onStatus(status: SyncStatus): void;
  /** An edit was refused. The document has already gone back. */
  onRefused(error: Error, label: string): void;
  /** Another window of this project removed clips. They are still in the document last given. */
  onRemoved(clipIds: string[]): void;
}

/** Tells windows from agents and programs, which also save edits. */
const WINDOW = "window:";

/**
 * Applies edits at once and saves them in order. The server's document is the truth; what the
 * screen shows is that document with the edits still on their way applied on top.
 */
export class ProjectSync {
  readonly clientId = `${WINDOW}${crypto.randomUUID()}`;
  private confirmed: ProjectDoc;
  private revision: number;
  private readonly waiting: { ops: Op[]; label: string; commitId: string }[] = [];
  /** Saved edits whose revision could not be read yet. They show until it is. */
  private unread: { ops: Op[]; revision: number }[] = [];
  private readonly remote: Remote;
  private readonly handlers: Handlers;
  private work: Promise<unknown> = Promise.resolve();
  private closed = false;
  private wake = () => {};

  constructor(start: { doc: ProjectDoc; revision: number }, remote: Remote, handlers: Handlers) {
    this.confirmed = start.doc;
    this.revision = start.revision;
    this.remote = remote;
    this.handlers = handlers;
  }

  /** Throws OpError, and changes nothing, when the edit is not possible. */
  commit(shown: ProjectDoc, label: string, input: readonly OpInput[]) {
    const ops = input.map((op) => Op.parse(op));
    const doc = applyOps(shown, ops);
    const edit = { ops, label, commitId: crypto.randomUUID() };
    this.waiting.push(edit);
    this.handlers.onDoc(doc, this.revision);
    this.handlers.onStatus("saving");
    void this.inOrder(async () => {
      if (!this.waiting.includes(edit)) return;
      let refused: Error | undefined;
      const result = await this.retrying(() =>
        this.remote.commit({ ...edit, clientId: this.clientId }),
      ).catch((error) => {
        refused = error;
      });
      if (result) {
        await this.accept(result).catch(() => {
          this.unread.push({ ops, revision: result.revision });
        });
      }
      this.waiting.shift();
      this.show();
      if (refused) this.handlers.onRefused(refused, label);
      if (!this.waiting.length) this.handlers.onStatus("saved");
    });
  }

  /** `skip` passes over edits that later ones are in the way of. */
  undo = (groupId?: string, skip?: boolean) =>
    this.inOrder(async () => {
      const result = await this.remote.undo({ clientId: this.clientId, groupId, skip });
      await this.accept(result);
      this.show();
      return result;
    });

  redo = () =>
    this.inOrder(async () => {
      const result = await this.remote.redo({ clientId: this.clientId });
      await this.accept(result);
      this.show();
      return result;
    });

  /** Someone else, such as an agent, saved a revision. Also call this after a reconnect. */
  catchUp = (revision = Number.POSITIVE_INFINITY) =>
    this.inOrder(async () => {
      if (revision <= this.revision) return;
      await this.pull(revision);
      this.show();
    });

  private async pull(revision: number) {
    // They come in pages. An empty one is the end.
    while (this.revision < revision) {
      const changes = await this.retrying(() => this.remote.changes(this.revision));
      if (!changes.length) break;
      for (const change of changes) {
        const { clientId, effects } = change;
        if (clientId?.startsWith(WINDOW) && clientId !== this.clientId) {
          const removed = effects.filter((e) => e.target.startsWith("clip:") && e.after === null);
          this.handlers.onRemoved(removed.map((e) => e.target.slice("clip:".length)));
        }
        this.apply(change);
      }
    }
  }

  private apply({ revision, effects }: { revision: number; effects: Effect[] }) {
    this.confirmed = applyEffects(this.confirmed, effects);
    this.revision = revision;
  }

  /** Tries a waiting edit again now, for when the reason it waited is gone. */
  retry = () => this.wake();

  /** Resolves when the edits that were on their way have arrived or been given up. */
  close() {
    this.closed = true;
    return this.work;
  }

  get unsaved() {
    return this.waiting.length > 0;
  }

  /** The answer holds one revision. Anything saved between ours and that one is read first. */
  private async accept(result: CommitResult) {
    if (result.revision === this.revision + 1 && result.effects.length) this.apply(result);
    else await this.pull(result.revision);
  }

  private show() {
    let doc = this.confirmed;
    this.unread = this.unread.filter(({ revision }) => revision > this.revision);
    for (const { ops } of [...this.unread, ...this.waiting]) {
      try {
        doc = applyOps(doc, ops);
      } catch {
        // It no longer fits. The server will refuse it too, and that answer reaches the user.
      }
    }
    this.handlers.onDoc(doc, this.revision);
  }

  private inOrder<T>(task: () => Promise<T>): Promise<T> {
    const next = this.work.then(task);
    this.work = next.catch(() => {});
    return next;
  }

  /** Waits out a lost connection, a restarting server, or an ended session. Other errors are final. */
  private async retrying<T>(request: () => Promise<T>): Promise<T> {
    for (let wait = 500; ; wait = Math.min(wait * 2, 10_000)) {
      try {
        const result = await request();
        return result;
      } catch (error) {
        const status = (error as { status?: number }).status;
        const signedOut = status === 401;
        const temporary = signedOut || status === 0 || status === 429 || (status ?? 0) >= 500;
        if (!temporary || this.closed) throw error;
        if (this.waiting.length) this.handlers.onStatus(signedOut ? "signed-out" : "offline");
        await new Promise<void>((resolve) => {
          this.wake = resolve;
          setTimeout(resolve, wait);
        });
        // Someone chose to leave without these edits.
        if (this.closed) {
          this.waiting.length = 0;
          throw error;
        }
      }
    }
  }
}
