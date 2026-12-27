// Edits one video file. Needs only Node 24. PICASSIO_URL chooses another server.
//   PICASSIO_KEY=pcs_live_... node quickstart.ts holiday.mp4
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

const API = `${process.env.PICASSIO_URL ?? "http://localhost:8787"}/api/v1`;

async function call(method: string, path: string, body?: object | Uint8Array<ArrayBuffer>) {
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
  return response.json();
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
let ready = asset;
while (ready.status !== "ready") {
  if (ready.status === "failed") throw new Error(ready.error);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  ready = await call("GET", `/assets/${asset.id}`);
}

// 4. Put it on the timeline with a title. All operations happen, or none.
const { id, kind, name, durationMs, width, height, hasAudio } = ready;
const { revision } = await call("POST", `/projects/${project.id}/commits`, {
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
console.log({ project: project.id, revision });
