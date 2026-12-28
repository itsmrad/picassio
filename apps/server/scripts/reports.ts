/**
 * Public links that somebody reported. Nobody can open one until you decide. In `apps/server`:
 *   npx tsx --env-file-if-exists=../../.env.local scripts/reports.ts                 shows them
 *   npx tsx --env-file-if-exists=../../.env.local scripts/reports.ts keep REPORT     shows the video again
 *   npx tsx --env-file-if-exists=../../.env.local scripts/reports.ts remove REPORT   hides it for good
 * Without DATABASE_URL, stop the server first: its database takes one program at a time.
 */
import { join } from "node:path";
import { openDatabase } from "../src/db/client.ts";
import { loadConfig } from "../src/env.ts";
import { decide, oneLine, waitingReports } from "../src/share/reports.ts";
import { openStorage } from "../src/storage.ts";

const [what, reportId] = process.argv.slice(2);
const decision = what === "keep" ? "kept" : what === "remove" ? "removed" : undefined;
if (what && !(decision && reportId)) {
  console.error("Use: reports.ts, reports.ts keep REPORT, or reports.ts remove REPORT.");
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
    const found = await decide(database.db, reportId!, decision);
    console.log(found ? `Done: ${decision}.` : "There is no such report.");
  } else {
    const storage = openStorage(config);
    const waiting = await waitingReports(database.db);
    for (const { report, files, removed } of waiting) {
      const key = files?.original;
      const video = key && ((await storage.signedUrl(key)) ?? `${key} in the folder of files`);
      console.log(`
report  ${report.id}
link    ${report.shareId}
title   ${oneLine(report.title)}
since   ${report.createdAt.toISOString()}
person  ${report.ownerId}
video   ${video ?? "deleted"}${removed ? "\nbefore  you removed this video, and keep would show it again" : ""}
reason  ${oneLine(report.reason)}`);
    }
    console.log(waiting.length ? "" : "No report is waiting.");
  }
} finally {
  await database.close();
}
