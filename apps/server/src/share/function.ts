import { attachDatabasePool } from "@neon/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Db } from "../db/client.ts";
import { S3Storage } from "../storage.ts";
import { sharePages } from "./pages.ts";

// Neon Function `share`: public video pages that stay up when the app server is down.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
attachDatabasePool(pool);

export default sharePages(drizzle(pool) as unknown as Db, new S3Storage("uploads"));
