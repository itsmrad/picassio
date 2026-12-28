import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { openDatabase } from "../src/db/client.ts";

const dir = mkdtempSync(join(tmpdir(), "picassio-test-database-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("two servers never share an embedded database, and a restart waits for the one before it", async () => {
  // A server that was killed holds nothing up.
  const script = `const { openDatabase } = await import("./src/db/client.ts");
    await openDatabase({ dir: ${JSON.stringify(dir)} });
    process.kill(process.pid, "SIGKILL");`;
  const signal = await new Promise((resolve) => {
    const args = ["--import", "tsx", "--input-type=module", "-e", script];
    const cwd = fileURLToPath(new URL("..", import.meta.url));
    execFile(process.execPath, args, { cwd }, (error) => resolve(error?.signal));
  });
  expect(signal).toBe("SIGKILL");

  // Of two that start at once, one gets in.
  const both = await Promise.allSettled([openDatabase({ dir }), openDatabase({ dir })]);
  const opened = both.flatMap((one) => (one.status === "fulfilled" ? [one.value] : []));
  const refused = both.flatMap((one) => (one.status === "rejected" ? [String(one.reason)] : []));
  expect(opened).toHaveLength(1);
  expect(refused).toEqual([expect.stringContaining("Another server is using the database")]);
  const first = opened[0]!;
  await first.db.execute(sql`create table kept (n int)`);

  const next = openDatabase({ dir });
  await new Promise((resolve) => setTimeout(resolve, 500));
  await first.db.execute(sql`insert into kept values (1)`);
  await first.close();
  const second = await next;
  expect(await second.db.execute(sql`select n from kept`)).toMatchObject({ rows: [{ n: 1 }] });
  await second.close();
}, 90_000);
