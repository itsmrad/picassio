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
  expect(await (await files.get("project.json")!()).text()).toBe(FILES["project.json"]);
  expect(await (await [...files.values()][1]!()).text()).toBe("sea");
});

test("says when it is not a whole zip", async () => {
  await expect(openZip(new Blob(["words"]))).rejects.toThrow("not a zip");
});
