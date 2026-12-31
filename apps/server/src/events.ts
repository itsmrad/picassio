import { and, asc, eq, gt, inArray, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import { inFamily } from "./access/project.ts";
import type { Database, Db, Tx } from "./db/client.ts";
import { events, projects } from "./db/schema.ts";

/**
 * Tells browsers what changed. Stored events survive a reconnect. Live ones, such as text being
 * typed by an agent, are sent once and must be followed by a stored event with the final state.
 */
export interface AppEvent {
  /** Missing on live events. */
  id?: number;
  ownerId: string;
  projectId: string | null;
  type: string;
  data: Record<string, unknown>;
}

type Listener = (event: AppEvent) => void;
const CHANNEL = "picassio_events";
/** What everyone in a project hears of. The rest, such as chats and jobs, is for whoever started it. */
const FOR_ALL = ["project.revision", "project.renamed", "asset", "comments", "films"];
/** Postgres refuses notifications of 8000 bytes or more. */
const MAX_NOTIFY = 7500;
const PAGE = 1000;
/** Transactions can commit out of id order, so reading starts a little earlier than asked. */
const OVERLAP = 50;

export class Events {
  /** Each with what ends it. */
  private readonly listeners = new Map<Listener, () => void>();
  private readonly database: Database;
  /** Newest event this process has passed on. */
  private last = 0;
  private work = Promise.resolve();
  private behind = false;

  constructor(database: Database) {
    this.database = database;
  }

  async start() {
    this.last = await this.latestId();
    await this.database.listen(
      CHANNEL,
      (payload) => this.inOrder(() => this.receive(payload)),
      () => this.inOrder(() => this.catchUp()),
    );
  }

  /** One at a time: a quick read must not overtake a slow one, or "running" follows "done". */
  private inOrder(task: () => Promise<void>) {
    this.work = this.work.then(task).catch(() => {
      // The database is away. Read what was missed once it is back.
      if (this.behind) return;
      this.behind = true;
      setTimeout(() => {
        this.behind = false;
        this.inOrder(() => this.catchUp());
      }, 1000).unref();
    });
  }

  private async receive(payload: string) {
    const message = JSON.parse(payload) as { id: number } | AppEvent;
    let event: AppEvent | undefined;
    if ("type" in message) event = message;
    else [event] = await this.database.db.select().from(events).where(eq(events.id, message.id));
    if (event) this.deliver(event);
  }

  private deliver(event: AppEvent) {
    if (event.id) this.last = Math.max(this.last, event.id);
    for (const listener of this.listeners.keys()) listener(event);
  }

  private async catchUp() {
    for await (const event of this.stored(this.last)) this.deliver(event);
  }

  /** `end` is called when the server stops. */
  subscribe(listener: Listener, end = () => {}): () => void {
    this.listeners.set(listener, end);
    return () => this.listeners.delete(listener);
  }

  /** Ends every open stream. Browsers connect again, to a server that is running. */
  stop() {
    for (const end of this.listeners.values()) end();
  }

  /**
   * Stores and sends. Inside a transaction it is sent when the transaction commits. One statement,
   * and the event itself is in the message when it fits: every process hears of every event, and a
   * query for each would hold up everything else.
   */
  async publish(event: Omit<AppEvent, "id">, tx: Db | Tx = this.database.db) {
    const { ownerId, projectId, type, data } = event;
    const whole = sql`(jsonb_build_object('id', id) || ${JSON.stringify(event)}::jsonb)::text`;
    await tx.execute(sql`
      with stored as (
        insert into events (owner_id, project_id, type, data)
        values (${ownerId}, ${projectId}, ${type}, ${JSON.stringify(data)}::jsonb)
        returning id
      )
      select pg_notify(${CHANNEL}, case when octet_length(${whole}) < ${MAX_NOTIFY}::int
        then ${whole} else jsonb_build_object('id', id)::text end)
      from stored`);
  }

  /** Tells a person's open pages that their rights in a project and its episodes have changed. */
  async accessChanged(userId: string, projectId: string, tx: Db | Tx = this.database.db) {
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(inFamily(projects.id, projectId));
    const data = {
      id: projectId,
      episodes: rows.map(({ id }) => id).filter((id) => id !== projectId),
    };
    await this.publish({ ownerId: userId, projectId: null, type: "project.access", data }, tx);
  }

  /** Whether a `project.access` event is about this project. */
  static isAccessTo(event: AppEvent, projectId: string | undefined) {
    const { id, episodes = [] } = event.data as { id?: string; episodes?: string[] };
    return event.type === "project.access" && [id, ...episodes].includes(projectId);
  }

  /** Whether a page of this person hears of it, when it has a project open that they can see. */
  static isFor(event: AppEvent, userId: string, projectId: string | undefined) {
    if (event.projectId && event.projectId !== projectId) return false;
    return event.ownerId === userId || (!!event.projectId && FOR_ALL.includes(event.type));
  }

  async live(event: Omit<AppEvent, "id">) {
    const payload = JSON.stringify(event);
    if (Buffer.byteLength(payload) < MAX_NOTIFY) await this.database.notify(CHANNEL, payload);
  }

  /** What a browser missed: events of its project, if it has one open, and of the account. */
  replay(ownerId: string, projectId: string | null, afterId: number) {
    const account = isNull(events.projectId);
    return this.stored(
      afterId,
      or(
        and(eq(events.ownerId, ownerId), account),
        projectId
          ? and(
              eq(events.projectId, projectId),
              or(eq(events.ownerId, ownerId), inArray(events.type, FOR_ALL)),
            )
          : undefined,
      ),
    );
  }

  /** Stored events, oldest first. Events carry whole states, so seeing one twice does no harm. */
  private async *stored(afterId: number, where?: SQL): AsyncGenerator<AppEvent> {
    let from = afterId - OVERLAP;
    for (;;) {
      const page = await this.database.db
        .select()
        .from(events)
        .where(and(gt(events.id, from), where))
        .orderBy(asc(events.id))
        .limit(PAGE);
      yield* page;
      if (page.length < PAGE) return;
      from = page.at(-1)!.id;
    }
  }

  async latestId(ownerId?: string): Promise<number> {
    const [row] = await this.database.db
      .select({ id: sql<number>`coalesce(max(${events.id}), 0)`.mapWith(Number) })
      .from(events)
      .where(ownerId ? eq(events.ownerId, ownerId) : undefined);
    return row!.id;
  }

  async prune() {
    await this.database.db
      .delete(events)
      .where(lt(events.createdAt, new Date(Date.now() - 24 * 3600_000)));
  }
}
