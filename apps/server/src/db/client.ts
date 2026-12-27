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
  listen(channel: string, onMessage: (payload: string) => void): Promise<void>;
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
  const db = drizzlePg(pool, { schema });
  // Two processes starting together must not both migrate.
  const direct = new pg.Client({ connectionString: directUrl });
  await direct.connect();
  try {
    await direct.query("select pg_advisory_lock(727001)");
    await migratePg(drizzlePg(direct), { migrationsFolder });
  } finally {
    await direct.end();
  }

  const handlers = new Map<string, Set<(payload: string) => void>>();
  let listener: pg.Client | null = null;
  let closed = false;
  const connect = async () => {
    const client = new pg.Client({ connectionString: directUrl, keepAlive: true });
    client.on("notification", (m) => {
      for (const handle of handlers.get(m.channel) ?? []) handle(m.payload ?? "");
    });
    client.on("error", () => {});
    client.on("end", () => {
      listener = null;
      if (!closed) reconnect();
    });
    await client.connect();
    listener = client;
    for (const channel of handlers.keys()) await client.query(`listen "${channel}"`);
  };

  const reconnect = () => setTimeout(() => connect().catch(reconnect), 1000).unref();

  return {
    db: db as unknown as Db,
    notify: async (channel, payload) => {
      await pool.query("select pg_notify($1, $2)", [channel, payload]);
    },
    listen: async (channel, onMessage) => {
      if (!/^[a-z_]+$/.test(channel)) throw new Error(`Bad channel name: ${channel}`);
      const known = handlers.get(channel);
      if (known) {
        known.add(onMessage);
        return;
      }
      handlers.set(channel, new Set([onMessage]));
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
