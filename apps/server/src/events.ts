import { and, asc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import type { Database, Db, Tx } from "./db/client.ts";
import { events } from "./db/schema.ts";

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
/** Postgres refuses notifications of 8000 bytes or more. */
const MAX_NOTIFY = 7500;

export class Events {
  private readonly listeners = new Set<Listener>();
  private readonly database: Database;

  constructor(database: Database) {
    this.database = database;
  }

  async start() {
    await this.database.listen(CHANNEL, (payload) => {
      void this.receive(payload);
    });
  }

  private async receive(payload: string) {
    const message = JSON.parse(payload) as { id: number } | AppEvent;
    let event: AppEvent | undefined;
    if ("type" in message) event = message;
    else [event] = await this.database.db.select().from(events).where(eq(events.id, message.id));
    if (event) for (const listener of this.listeners) listener(event);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Stores and sends. Inside a transaction it is sent when the transaction commits. */
  async publish(event: Omit<AppEvent, "id">, tx: Db | Tx = this.database.db) {
    const [row] = await tx.insert(events).values(event).returning({ id: events.id });
    await tx.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify({ id: row!.id })})`);
  }

  async live(event: Omit<AppEvent, "id">) {
    const payload = JSON.stringify(event);
    if (Buffer.byteLength(payload) < MAX_NOTIFY) await this.database.notify(CHANNEL, payload);
  }

  /**
   * Stored events after `afterId`, oldest first. Starts a little earlier, because transactions can
   * commit out of id order. Events carry whole states, so seeing one twice does no harm.
   */
  replay(ownerId: string, projectId: string | null, afterId: number, limit = 1000) {
    return this.database.db
      .select()
      .from(events)
      .where(
        and(
          eq(events.ownerId, ownerId),
          gt(events.id, afterId - 50),
          projectId ? or(eq(events.projectId, projectId), isNull(events.projectId)) : undefined,
        ),
      )
      .orderBy(asc(events.id))
      .limit(limit);
  }

  async latestId(ownerId: string): Promise<number> {
    const [row] = await this.database.db
      .select({ id: sql<number>`coalesce(max(${events.id}), 0)`.mapWith(Number) })
      .from(events)
      .where(eq(events.ownerId, ownerId));
    return row!.id;
  }

  async prune() {
    await this.database.db
      .delete(events)
      .where(lt(events.createdAt, new Date(Date.now() - 24 * 3600_000)));
  }
}
