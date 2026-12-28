import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { DiskStorage } from "../src/storage.ts";

const dir = mkdtempSync(join(tmpdir(), "picassio-test-"));
afterAll(() => rmSync(dir, { recursive: true }));
const storage = new DiskStorage(join(dir, "files"));
const stored = join(dir, "files", "a", "proxy");

test("a finished file is stored without a second copy, and outlives the first", async () => {
  const file = join(dir, "finished");
  writeFileSync(file, "film");
  const put = () => storage.putFile("a/proxy", file, "video/mp4", { finished: true });
  await put();
  expect(statSync(stored).ino).toBe(statSync(file).ino);
  // Again, as after a crash in the middle: only the two names are left.
  await put();
  expect(statSync(stored).nlink).toBe(2);
  rmSync(file);
  expect(readFileSync(stored, "utf8")).toBe("film");
});

test("a file that is written again leaves what was stored alone", async () => {
  const file = join(dir, "again");
  writeFileSync(file, "first");
  await storage.putFile("a/proxy", file, "video/mp4");
  writeFileSync(file, "second");
  expect(readFileSync(stored, "utf8")).toBe("first");
});
