import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzleLite } from "drizzle-orm/pglite";
import { migrate as migrateLite } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import * as schema from "./schema.ts";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface Database {
  db: Db;
  /** Sends a short message to every process connected to this database. */
  notify(channel: string, payload: string): Promise<void>;
  /** Messages sent while the connection was down are lost. `onReconnect` is the time to catch up. */
  listen(
    channel: string,
    onMessage: (payload: string) => void,
    onReconnect?: () => void,
  ): Promise<void>;
  close(): Promise<void>;
}

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** Opens the database and brings it up to date. No url: embedded Postgres, in memory without a dir. */
export async function openDatabase(options: {
  url?: string;
  /** Direct address for migrations and LISTEN, when `url` goes through a pooler. */
  directUrl?: string;
  dir?: string;
}): Promise<Database> {
  return options.url
    ? openServer(options.url, options.directUrl ?? options.url)
    : openEmbedded(options.dir);
}

async function openEmbedded(dir?: string): Promise<Database> {
  if (dir) mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create(dir ? join(dir, "postgres") : undefined);
  const db = drizzleLite(lite, { schema });
  await migrateLite(db, { migrationsFolder });
  return {
    db: db as unknown as Db,
    notify: async (channel, payload) => {
      await lite.query("select pg_notify($1, $2)", [channel, payload]);
    },
    listen: async (channel, onMessage) => {
      await lite.listen(channel, onMessage);
    },
    close: () => lite.close(),
  };
}

async function openServer(url: string, directUrl: string): Promise<Database> {
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    connectionTimeoutMillis: 10_000,
    // Counted here, because Neon's pooled address refuses a limit set on the server.
    query_timeout: 60_000,
  });
  // Without a handler, an idle connection dropped by the server would crash the process.
  pool.on("error", () => {});
  // So would one dropped in the middle of a transaction. The transaction's own query still fails.
  pool.on("connect", (client) => client.on("error", () => {}));
  const db = drizzlePg(pool, { schema });
  // Drizzle takes a connection and sends "begin" before it makes sure to give it back. One lost
  // right then would stay taken, and after ten of them nothing would work until a restart.
  db.transaction = async (work, config) => {
    const client = await pool.connect();
    let begun = false;
    try {
      return await drizzlePg(client).transaction((tx) => {
        begun = true;
        return work(tx as unknown as Parameters<typeof work>[0]);
      }, config);
    } finally {
      // One that may still be inside a transaction is closed, not given to the next request.
      client.release(!begun || client.getTransactionStatus() !== "I");
    }
  };
  // Two processes starting together must not both migrate.
  const direct = new pg.Client({ connectionString: directUrl });
  await direct.connect();
  try {
    await direct.query("select pg_advisory_lock(727001)");
    await migratePg(drizzlePg(direct), { migrationsFolder });
  } finally {
    await direct.end();
  }

  interface Handler {
    onMessage(payload: string): void;
    onReconnect?(): void;
  }
  const handlers = new Map<string, Set<Handler>>();
  let listener: pg.Client | null = null;
  let closed = false;
  const connect = async () => {
    const client = new pg.Client({ connectionString: directUrl, keepAlive: true });
    client.on("notification", (m) => {
      for (const handler of handlers.get(m.channel) ?? []) handler.onMessage(m.payload ?? "");
    });
    client.on("error", () => {});
    client.on("end", () => {
      // A failed attempt also ends. Its caller tries again, so only a working connection counts here.
      if (listener !== client) return;
      listener = null;
      if (!closed) reconnect();
    });
    try {
      await client.connect();
      for (const channel of handlers.keys()) await client.query(`listen "${channel}"`);
    } catch (error) {
      void client.end().catch(() => {});
      throw error;
    }
    listener = client;
  };

  const reconnect = () => {
    setTimeout(async () => {
      if (closed) return;
      try {
        await connect();
      } catch {
        return reconnect();
      }
      for (const known of handlers.values()) for (const h of known) h.onReconnect?.();
    }, 1000).unref();
  };

  return {
    db: db as unknown as Db,
    notify: async (channel, payload) => {
      await pool.query("select pg_notify($1, $2)", [channel, payload]);
    },
    listen: async (channel, onMessage, onReconnect) => {
      if (!/^[a-z_]+$/.test(channel)) throw new Error(`Bad channel name: ${channel}`);
      const known = handlers.get(channel);
      if (known) {
        known.add({ onMessage, onReconnect });
        return;
      }
      handlers.set(channel, new Set([{ onMessage, onReconnect }]));
      if (listener) await listener.query(`listen "${channel}"`);
      else await connect();
    },
    close: async () => {
      closed = true;
      await listener?.end();
      await pool.end();
    },
  };
}

/** One request of a person at a time from here to the end of the transaction, such as to keep a limit. */
export const lockOwner = (tx: Tx, ownerId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(727002, hashtext(${ownerId}))`);
