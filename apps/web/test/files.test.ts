import { expect, test } from "vitest";
import { Shelf } from "../src/preview/files.ts";

type Name = "original" | "parts" | "proxy";

/** A shelf for files that only remember what happened to them. */
function shelfOf(made: () => Name) {
  const files: { name: string; busy: boolean; closed: boolean }[] = [];
  const shelf = new Shelf(
    {
      made,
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
  return { files, shelf };
}

test("a copy that opens while the original is read takes its place afterwards", async () => {
  let made: Name = "original";
  const { files, shelf } = shelfOf(() => made);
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

test("a copy takes over from its parts at once, even while they are read", async () => {
  let made: Name = "parts";
  const { files, shelf } = shelfOf(() => made);
  const parts = (await shelf.ready("a"))!;
  parts.busy = true;
  made = "proxy";
  shelf.leaveParts();
  await Promise.resolve();
  expect(shelf.get("a")).toMatchObject({ name: "proxy", closed: false });
  // Whoever still reads the parts may finish.
  expect(parts.closed).toBe(false);
  parts.busy = false;
  await shelf.ready("a");
  expect(parts.closed).toBe(true);
  expect(files.map((file) => file.name)).toEqual(["parts", "proxy"]);
  shelf.close();
});
