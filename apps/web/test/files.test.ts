import { expect, test } from "vitest";
import { Shelf } from "../src/preview/files.ts";

test("a copy that opens while the original is read takes its place afterwards", async () => {
  let made: "original" | "proxy" = "original";
  const files: { name: string; busy: boolean; closed: boolean }[] = [];
  const shelf = new Shelf(
    {
      made: () => made,
      open: async (_, name) => {
        const file = { name, busy: false, closed: false };
        files.push(file);
        return file;
      },
      size: () => 1,
      most: 8,
      close: (file) => {
        file.closed = true;
      },
      busy: (file) => file.busy,
    },
    () => {},
  );
  const original = (await shelf.ready("a"))!;
  made = "proxy";
  shelf.ready("a");
  original.busy = true;
  await Promise.resolve();
  // Asking again while it is read changes nothing.
  expect(await shelf.ready("a")).toBe(original);
  expect(original.closed).toBe(false);

  original.busy = false;
  expect(await shelf.ready("a")).toMatchObject({ name: "proxy", closed: false });
  expect(original.closed).toBe(true);
  // Opened once each: the copy was kept.
  expect(files.map((file) => file.name)).toEqual(["original", "proxy"]);

  made = "original";
  shelf.ready("a");
  files[1]!.busy = true;
  await Promise.resolve();
  shelf.close();
  expect(files.every((file) => file.closed)).toBe(true);
});
