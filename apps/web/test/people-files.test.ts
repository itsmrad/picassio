import { expect, test } from "vitest";
import { rightsTo } from "../src/dock/assets.ts";

const here = { me: "ana", projectId: "film" };

test("everyone does everything with their own files", () => {
  for (const projectId of ["film", "elsewhere"])
    expect(rightsTo({ ownerId: "ana", projectId }, { ...here, role: "editor" })).toEqual({
      isMine: true,
      mayChange: true,
      mayDelete: true,
    });
});

test("an editor renames the files of others here, and only the project's owner deletes them", () => {
  const theirs = { ownerId: "ben", projectId: "film" };
  expect(rightsTo(theirs, { ...here, role: "editor" })).toMatchObject({
    mayChange: true,
    mayDelete: false,
  });
  expect(rightsTo(theirs, { ...here, role: "owner" })).toMatchObject({
    mayChange: true,
    mayDelete: true,
  });
});

test("a file brought in from another project is left to whoever brought it", () => {
  const brought = { ownerId: "ben", projectId: "elsewhere" };
  expect(rightsTo(brought, { ...here, role: "owner" })).toEqual({
    isMine: false,
    mayChange: false,
    mayDelete: false,
  });
});
