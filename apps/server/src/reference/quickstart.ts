// Edits one video file and downloads the result. Needs only Node 24. PICASSIO_URL chooses another server.
//   PICASSIO_KEY=pcs_live_... node quickstart.ts holiday.mp4
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";

const API = `${process.env.PICASSIO_URL ?? "http://localhost:8787"}/api/v1`;

async function send(method: string, path: string, body?: object | Uint8Array<ArrayBuffer>) {
  const raw = body instanceof Uint8Array;
  const response = await fetch(API + path, {
    method,
    headers: {
      authorization: `Bearer ${process.env.PICASSIO_KEY}`,
      "content-type": raw ? "application/octet-stream" : "application/json",
    },
    body: raw ? body : body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await response.text());
  return response;
}
const call = async (...request: Parameters<typeof send>) => (await send(...request)).json();

async function waitFor(path: string, status: string) {
  for (;;) {
    const answer = await call("GET", path);
    if (answer.status === status) return answer;
    if (["failed", "cancelled"].includes(answer.status)) {
      throw new Error(answer.error ?? answer.status);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

// 1. Create a project.
const project = await call("POST", "/projects", { name: "My first video" });

// 2. Upload the file in parts.
const path = process.argv[2]!;
const file = await readFile(path);
const { asset, partBytes } = await call("POST", "/assets", {
  name: basename(path),
  mime: "video/mp4",
  sizeBytes: file.length,
  projectId: project.id,
});
for (let offset = 0; offset < file.length; offset += partBytes) {
  const part = file.subarray(offset, offset + partBytes);
  await call("PUT", `/assets/${asset.id}/upload?offset=${offset}`, part);
}
await call("POST", `/assets/${asset.id}/upload/finish`);

// 3. Wait until it is ready.
const ready = await waitFor(`/assets/${asset.id}`, "ready");

// 4. Put it on the timeline with a title. All operations happen, or none.
const { id, kind, name, durationMs, width, height, hasAudio } = ready;
await call("POST", `/projects/${project.id}/commits`, {
  label: "First cut",
  ops: [
    { type: "asset.add", asset: { id, kind, name, durationMs, width, height, hasAudio } },
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: { type: "video", id: "clip_1", assetId: id, startMs: 0, durationMs },
    },
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: {
        ...{ type: "text", id: "clip_2", text: "Hello" },
        ...{ startMs: 0, durationMs: Math.min(2000, durationMs) },
      },
    },
  ],
});

// 5. Export it, and wait until that is done.
const job = await call("POST", `/projects/${project.id}/exports`, { format: "mp4" });
const { result } = await waitFor(`/jobs/${job.id}`, "succeeded");

// 6. Download the finished video.
const video = await send("GET", `/assets/${result.assetId}/download`);
await writeFile("my-first-video.mp4", await video.bytes());
console.log("Saved my-first-video.mp4");
