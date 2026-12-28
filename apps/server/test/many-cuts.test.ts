import { MAX_OPS } from "@picassio/core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
beforeAll(async () => {
  server = await testServer();
});
afterAll(() => server.close());

test("the pauses of a talk of two hours are one edit, and too many get a plain answer", async () => {
  const ana = await server.signUp("ana");
  const { id } = (await ana("POST", "/api/projects", { name: "Talk" })).body;
  const commit = (ops: unknown[]) =>
    ana("POST", `/api/projects/${id}/commits`, { label: "Edit", ops });
  const count = 2421;
  const clip = {
    id: "clp_end",
    type: "text",
    startMs: count * 1000,
    durationMs: 1000,
    text: "End",
  };
  await commit([{ type: "clip.add", trackId: "trk_overlay", clip }]);
  /** The last part goes first, so the others stay in place. */
  const cuts = Array.from({ length: count }, (_, i) => {
    const startMs = (count - 1 - i) * 1000;
    return { type: "range.delete", startMs, endMs: startMs + 100 };
  });
  const { status, body } = await commit(cuts);
  expect([status, body.revision]).toEqual([200, 2]);
  const { doc } = (await ana("GET", `/api/projects/${id}`)).body;
  const clips = doc.tracks.flatMap((t: { clips: { startMs: number }[] }) => t.clips);
  expect(clips).toMatchObject([{ startMs: count * 900 }]);

  const refused = await commit(Array(MAX_OPS + 1).fill(cuts[0]));
  expect(refused.status).toBe(400);
  expect(refused.body.error.message).toContain("Do it in smaller parts.");
});
