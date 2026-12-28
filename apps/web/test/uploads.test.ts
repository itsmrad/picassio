import { beforeEach, expect, test, vi } from "vitest";
import { resumeUploads, useUploads } from "../src/dock/uploads.ts";

// This browser holds no files, as after an upload has finished or in another browser.
vi.mock("idb-keyval", () => ({
  createStore: () => null,
  keys: async () => [],
  del: async () => {},
}));
vi.hoisted(() => vi.stubGlobal("window", new EventTarget()));

/** The server's answers for one asset. */
const serve = (status: string) =>
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(url.endsWith("/upload") ? { received: 5, partBytes: 100 } : { status }),
  );
beforeEach(() => useUploads.setState({ uploads: {} }));

test("an upload whose file is gone asks for the file again", async () => {
  serve("uploading");
  await resumeUploads([{ id: "a", sizeBytes: 10 }]);
  expect(useUploads.getState().uploads).toEqual({
    a: { assetId: "a", sentBytes: 5, totalBytes: 10, state: "lost" },
  });
});

test("an upload that finished after the list was read is not lost", async () => {
  serve("ready");
  await resumeUploads([{ id: "a", sizeBytes: 10 }]);
  expect(useUploads.getState().uploads).toEqual({});
});
