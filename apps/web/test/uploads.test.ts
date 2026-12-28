import { beforeEach, expect, test, vi } from "vitest";
import { addFiles, resumeUploads, useUploads } from "../src/dock/uploads.ts";

// This browser holds no files, as after an upload has finished or in another browser.
vi.mock("idb-keyval", () => ({
  createStore: () => null,
  keys: async () => [],
  del: async () => {},
  set: async () => {},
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

test("a file that can no longer be read is asked for again, and does not wait for a connection", async () => {
  const post = { asset: { id: "a" }, partBytes: 100 };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    Response.json(
      init?.method === "POST"
        ? post
        : url.endsWith("/upload")
          ? { received: 5, partBytes: 100 }
          : { status: "uploading" },
    ),
  );
  const file = new File(["0123456789"], "talk.mp4");
  // The browser cannot send the bytes of a file that was changed or is gone.
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      upload = {};
      onerror = () => {};
      open() {}
      send() {
        file.slice = () => ({ arrayBuffer: () => Promise.reject(new Error()) }) as unknown as Blob;
        this.onerror();
      }
    },
  );
  await addFiles([file], null);
  await vi.waitFor(() => expect(useUploads.getState().uploads.a?.state).toBe("lost"));
});
