import {
  applyEffects,
  applyOps,
  type Effect,
  type Op,
  type OpInput,
  type ProjectDoc,
  readOps,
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
  undo(input: {
    clientId: string;
    commitId: string;
    groupId?: string;
    skip?: boolean;
  }): Promise<CommitResult>;
  redo(input: { clientId: string; commitId: string }): Promise<CommitResult>;
  changes(after: number): Promise<Change[]>;
}

/** "offline" and "signed-out" mean that edits wait here, and are lost if the page closes. */
export type SyncStatus = "saved" | "saving" | "offline" | "signed-out";
interface Handlers {
  onDoc(doc: ProjectDoc, revision: number): void;
  onStatus(status: SyncStatus): void;
  /** An edit was refused, or given up with `more` after it. The document has already gone back. */
  onRefused(error: Error, label: string, more: number): void;
  /** Another window of this project removed clips. They are still in the document last given. */
  onRemoved(clipIds: string[]): void;
}

interface Edit {
  ops: Op[];
  label: string;
  commitId: string;
  /** It never reached the project. */
  lost?: boolean;
  /** An undo that waits behind it is about this one. */
  undoing?: boolean;
}

const statusOf = (error: unknown) => (error as { status?: number }).status;
/** A lost connection, a restarting server, or an ended session. */
const isTemporary = (error: unknown) => {
  const status = statusOf(error);
  return status === 0 || status === 401 || status === 429 || (status ?? 0) >= 500;
};
/** After leaving, waits that would be longer than this are given up: about 15 seconds of waiting. */
const LONGEST_WAIT_AFTER_LEAVING_MS = 8000;
/**
 * Undo changes nothing on the screen until it is answered, so it gives up after four tries: after
 * 3.5 seconds, or later when tries go unanswered.
 * shortcut: if the server did it and the answer stays lost for longer, pressing again undoes a
 * second edit, when that happens in practice read the changes before the next undo.
 */
const LONGEST_WAIT_OF_UNDO_MS = 2000;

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
  private readonly waiting: Edit[] = [];
  /** Saved edits whose revision could not be read yet. They show until it is. */
  private unread: { ops: Op[]; revision: number }[] = [];
  private readonly remote: Remote;
  private readonly handlers: Handlers;
  private work: Promise<unknown> = Promise.resolve();
  /** Why nothing can be saved now, or null. */
  private stuck: "offline" | "signed-out" | null = null;
  private closed = false;
  /** Someone chose to leave without the edits that wait. */
  private discarded = false;
  private wake = () => {};

  constructor(start: { doc: ProjectDoc; revision: number }, remote: Remote, handlers: Handlers) {
    this.confirmed = start.doc;
    this.revision = start.revision;
    this.remote = remote;
    this.handlers = handlers;
  }

  /** Throws OpError, and changes nothing, when the edit is not possible. */
  commit(shown: ProjectDoc, label: string, input: readonly OpInput[]) {
    const ops = readOps(input);
    const doc = applyOps(shown, ops);
    const commitId = crypto.randomUUID();
    const edit: Edit = { ops, label, commitId };
    this.waiting.push(edit);
    this.handlers.onDoc(doc, this.revision);
    this.handlers.onStatus(this.stuck ?? "saving");
    void this.inOrder(async () => {
      if (edit.lost) return;
      let refused: Error | undefined;
      const result = await this.retrying(() =>
        this.remote.commit({ ops, label, commitId, clientId: this.clientId }),
      ).catch((error) => {
        refused = error;
      });
      if (result) {
        await this.accept(result).catch(() => {
          this.unread.push({ ops, revision: result.revision });
        });
      }
      edit.lost = !!refused;
      this.waiting.shift();
      const more = this.closed && refused && isTemporary(refused) ? this.drop() : 0;
      this.show();
      if (refused && !this.discarded) this.handlers.onRefused(refused, label, more);
      this.handlers.onStatus(this.waiting.length ? "saving" : "saved");
    });
  }

  /** `skip` passes over edits that later ones are in the way of. */
  undo = (groupId?: string, skip?: boolean) => {
    const edit = groupId ? undefined : this.waiting.findLast((e) => !e.undoing);
    if (edit) edit.undoing = true;
    return this.inOrder<CommitResult>(async () => {
      // It is gone already. The server would undo the edit before it.
      if (edit?.lost) return { revision: this.revision, effects: [] };
      const { clientId } = this;
      const commitId = crypto.randomUUID();
      const result = await this.retrying(
        () => this.remote.undo({ clientId, commitId, groupId, skip }),
        LONGEST_WAIT_OF_UNDO_MS,
      );
      await this.accept(result);
      this.show();
      return result;
    });
  };

  redo = () =>
    this.inOrder(async () => {
      const { clientId } = this;
      const commitId = crypto.randomUUID();
      const result = await this.retrying(
        () => this.remote.redo({ clientId, commitId }),
        LONGEST_WAIT_OF_UNDO_MS,
      );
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

  /**
   * Resolves when the edits that were on their way have arrived or been given up. Those that were
   * stuck are dropped, because whoever leaves then has been told so.
   */
  close() {
    this.closed = true;
    if (this.stuck) {
      this.discarded = true;
      this.drop();
      this.wake();
    }
    return this.work;
  }

  private drop(): number {
    const dropped = this.waiting.splice(0);
    for (const edit of dropped) edit.lost = true;
    return dropped.length;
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

  /** Waits out temporary errors, up to a longest wait. Other errors are final. */
  private async retrying<T>(
    request: () => Promise<T>,
    longest = Number.POSITIVE_INFINITY,
  ): Promise<T> {
    for (let wait = 500; ; wait = Math.min(wait * 2, 10_000)) {
      try {
        const result = await request();
        this.stuck = null;
        return result;
      } catch (error) {
        const tooLong = wait > (this.closed ? LONGEST_WAIT_AFTER_LEAVING_MS : longest);
        if (!isTemporary(error) || tooLong || this.discarded) {
          this.stuck = null;
          throw error;
        }
        this.stuck = statusOf(error) === 401 ? "signed-out" : "offline";
        if (this.waiting.length) this.handlers.onStatus(this.stuck);
        await new Promise<void>((resolve) => {
          this.wake = resolve;
          setTimeout(resolve, wait);
        });
        if (this.discarded) throw error;
      }
    }
  }
}
