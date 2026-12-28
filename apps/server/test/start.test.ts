import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { openDatabase } from "../src/db/client.ts";
import { assets, user } from "../src/db/schema.ts";
import { until } from "./helpers.ts";
import { startProcess } from "./process.ts";

test("a server cleans up when it starts, because it may not run for an hour", async () => {
  const folder = mkdtempSync(join(tmpdir(), "picassio-test-start-"));
  try {
    // An upload that somebody gave up four days ago.
    const database = await openDatabase({ dir: join(folder, "db") });
    await database.db.insert(user).values({ id: "ana", name: "Ana", email: "ana@example.com" });
    await database.db.insert(assets).values({
      ...{ id: "ast_old", ownerId: "ana", name: "a.mp4", kind: "video", mime: "video/mp4" },
      ...{ status: "uploading", source: "upload" },
      createdAt: new Date(Date.now() - 4 * 24 * 3600_000),
    });
    await database.close();
    // A new file, so that only the row says that it is old. The worker looks at files.
    const upload = join(folder, "uploads", "ast_old");
    mkdirSync(join(folder, "uploads"));
    writeFileSync(upload, "half of it");

    const { close } = await startProcess({ DATA_DIR: folder });
    try {
      await until(async () => !existsSync(upload), 20_000);
    } finally {
      close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 150_000);
