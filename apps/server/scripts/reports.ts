/**
 * Public links that somebody reported. Nobody can open one until you decide. In `apps/server`:
 *   npx tsx --env-file-if-exists=../../.env.local scripts/reports.ts               shows them
 *   npx tsx --env-file-if-exists=../../.env.local scripts/reports.ts keep LINK     shows the video again
 *   npx tsx --env-file-if-exists=../../.env.local scripts/reports.ts remove LINK   hides it for good
 * Without DATABASE_URL, stop the server first: its database takes one program at a time.
 */
import { join } from "node:path";
import { openDatabase } from "../src/db/client.ts";
import { loadConfig } from "../src/env.ts";
import { decide, oneLine, waitingReports } from "../src/share/reports.ts";
import { openStorage } from "../src/storage.ts";

const [what, link] = process.argv.slice(2);
const decision = what === "keep" ? "kept" : what === "remove" ? "removed" : undefined;
if (what && !(decision && link)) {
  console.error("Use: reports.ts, reports.ts keep LINK, or reports.ts remove LINK.");
  process.exit(1);
}

const config = loadConfig();
const database = await openDatabase({
  url: config.DATABASE_URL,
  directUrl: config.DATABASE_URL_UNPOOLED,
  dir: join(config.DATA_DIR, "db"),
});
try {
  if (decision) {
    // Also takes the whole address.
    const found = await decide(database.db, link!.split("/").at(-1)!, decision);
    console.log(found ? `Done: ${decision}.` : "No report names this link.");
  } else {
    const storage = openStorage(config);
    const waiting = await waitingReports(database.db);
    for (const { report, files } of waiting) {
      const key = files?.original;
      const video = key && ((await storage.signedUrl(key)) ?? `${key} in the folder of files`);
      console.log(`
link    ${report.shareId}
title   ${oneLine(report.title)}
since   ${report.createdAt.toISOString()}
person  ${report.ownerId}
video   ${video ?? "deleted"}
reason  ${oneLine(report.reason)}`);
    }
    console.log(waiting.length ? "" : "No report is waiting.");
  }
} finally {
  await database.close();
}
