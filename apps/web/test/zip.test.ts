import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { openZip } from "../src/lib/zip.ts";

const dir = mkdtempSync(join(tmpdir(), "zip-"));
afterAll(() => rmSync(dir, { recursive: true }));
mkdirSync(join(dir, "media"));
const FILES = { "project.json": '{"name":"Trip"}'.repeat(500), "media/été.txt": "sea" };
for (const [path, text] of Object.entries(FILES)) writeFileSync(join(dir, path), text);

test.each([
  ["packed", []],
  ["stored", ["-0"]],
  ["with wide numbers", ["-fz"]],
])("reads a zip that is %s", async (name, options) => {
  execFileSync("zip", ["-qr", ...options, `${name}.zip`, ...Object.keys(FILES)], { cwd: dir });
  const zip = new Blob([readFileSync(join(dir, `${name}.zip`))]);
  const files = await openZip(zip);
  expect(files.size).toBe(2);
  expect(await (await files.get("project.json")!(8000)).text()).toBe(FILES["project.json"]);
  expect(await (await [...files.values()][1]!(3)).text()).toBe("sea");
});

test("stops unpacking soon after the most bytes that are wanted", async () => {
  writeFileSync(join(dir, "zeros"), new Uint8Array(20_000_000));
  execFileSync("zip", ["-q", "zeros.zip", "zeros"], { cwd: dir });
  const files = await openZip(new Blob([readFileSync(join(dir, "zeros.zip"))]));
  const { size } = await files.get("zeros")!(1000);
  expect(size).toBeGreaterThan(1000);
  expect(size).toBeLessThan(1_000_000);
});

test("says when a zip is damaged", async () => {
  execFileSync("zip", ["-q", "whole.zip", "project.json"], { cwd: dir });
  const whole = readFileSync(join(dir, "whole.zip"));
  const content = Buffer.from(whole);
  content.fill(0xff, 45, 80);
  const files = await openZip(new Blob([content]));
  await expect(files.get("project.json")!(8000)).rejects.toThrow("The zip is damaged.");
  // A name that is longer than the rest of the list.
  const list = Buffer.from(whole);
  list.writeUInt16LE(0xffff, list.lastIndexOf("PK\x01\x02", undefined, "latin1") + 28);
  await expect(openZip(new Blob([list]))).rejects.toThrow("The zip is damaged.");
});

test("says when it is not a whole zip", async () => {
  await expect(openZip(new Blob(["words"]))).rejects.toThrow("not a zip");
});
