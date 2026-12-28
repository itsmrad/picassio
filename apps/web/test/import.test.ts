import { afterEach, expect, test, vi } from "vitest";
import type { Asset } from "../src/dock/assets.ts";
import { applyAsset } from "../src/dock/assets.ts";
import { prepareAgain } from "../src/dock/import.ts";
import { createQueries } from "../src/lib/queries.ts";

const KEY = ["assets", "film"];
const works = {
  ...{ id: "a", projectId: "film", source: "upload", kind: "video", status: "ready" },
  ...{ error: "It has no preview.", files: ["original"] },
} as unknown as Asset;

/** The server's answers, and what the page hears before the answer to the retry is there. */
function answer(retry: Response, meanwhile = () => {}) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    if (!String(input instanceof Request ? input.url : input).includes("/retry"))
      return Response.json([{ id: "job", canRetry: true }]);
    meanwhile();
    return retry;
  });
}
afterEach(() => vi.unstubAllGlobals());

test("news that comes before the answer to another try is kept", async () => {
  for (const news of [
    { ...works, error: null, files: ["original", "proxy"] },
    { ...works, error: "It failed again." },
  ] as Asset[]) {
    const queries = createQueries();
    queries.setQueryData(KEY, [works]);
    answer(Response.json({}), () => applyAsset(queries, news));
    await prepareAgain(queries, works);
    expect(queries.getQueryData(KEY)).toEqual([news]);
  }
});

test("another try shows at once, and is taken back when the server says no", async () => {
  const queries = createQueries();
  queries.setQueryData(KEY, [works]);
  let shown: unknown;
  const no = Response.json({ error: { message: "Not now." } }, { status: 409 });
  answer(no, () => (shown = queries.getQueryData(KEY)));
  await expect(prepareAgain(queries, works)).rejects.toThrow();
  expect(shown).toEqual([{ ...works, error: null }]);
  expect(queries.getQueryData(KEY)).toEqual([works]);
});
