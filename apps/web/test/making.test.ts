import { expect, test } from "vitest";
import {
  answerOf,
  endsWait,
  howFar,
  leftOf,
  linesOf,
  type Making,
  mainOf,
  shotOf,
  stepOf,
  stillAt,
  withNews,
} from "../src/making/making.ts";
import { isDue, wordsOf } from "../src/making/news.ts";

const job = (change: Partial<Making>): Making => ({
  ...{ id: "a", type: "scene.film", status: "running", progress: 0.4, message: "Filming" },
  ...{ error: null, result: null, leftMs: null, assetId: null },
  ...change,
});

test("the time that is left is rounded up, and not said when nobody knows", () => {
  expect(leftOf(null)).toBe(null);
  expect(leftOf(20_000)).toBe("less than a minute left");
  expect(leftOf(181_000)).toBe("about 4 minutes left");
  expect(leftOf(61 * 60_000)).toBe("about 1 hour left");
  expect(howFar(job({ leftMs: 181_000 }))).toBe("40%, about 4 minutes left");
  expect(howFar(job({}))).toBe("40%");
});

test("work without a measure has no per cent", () => {
  expect(howFar(job({ type: "chat.turn", leftMs: 5000 }))).toBe("less than a minute left");
  expect(howFar(job({ type: "generate" }))).toBe("");
  expect(howFar(job({ type: "generate.server" }))).toBe("40%");
  expect(stepOf(job({ status: "queued", message: null }))).toBe("Waiting for its turn");
});

test("news change only what they name, and new work comes first", () => {
  const known = [job({ result: { stills: ["film/dig"] } })];
  const news = { id: "a", type: "scene.film", status: "running", progress: 0.5, leftMs: 1 };
  expect(withNews(known, news as Making)[0]).toMatchObject({
    ...{ progress: 0.5, message: "Filming", result: { stills: ["film/dig"] } },
  });
  expect(withNews(known, job({ id: "b" })).map(({ id }) => id)).toEqual(["b", "a"]);
});

test("the film comes first, and short imports have no line", () => {
  const all = [
    job({ id: "chat", type: "chat.turn" }),
    job({ id: "voice", type: "generate" }),
    job({ id: "short", type: "asset.ingest" }),
    job({ id: "long", type: "asset.ingest", leftMs: 100_000 }),
    job({ id: "film" }),
    job({ id: "over", status: "succeeded" }),
  ];
  expect(linesOf(all).map(({ id }) => id)).toEqual(["film", "voice", "long"]);
  expect(mainOf(all)?.id).toBe("film");
  expect(mainOf(all.slice(0, 1))?.id).toBe("chat");
  expect(mainOf([])).toBe(undefined);
});

test("each moment of a film has the picture of its shot", () => {
  const stills = [{ atMs: 0 }, { atMs: 2000 }, { atMs: 5000 }];
  expect(stillAt(stills, 1999)?.atMs).toBe(0);
  expect(stillAt(stills, 2000)?.atMs).toBe(2000);
  expect(stillAt(stills, 90_000)?.atMs).toBe(5000);
  expect(stillAt([], 0)).toBe(undefined);
});

test("beside a film is the shot that is drawn, however little of the work is done", () => {
  const stills = Array.from({ length: 12 }, (_, i) => ({ atMs: i * 3000 }));
  const shown = stills.map(({ atMs }, i) =>
    stillAt(stills, shotOf(job({ progress: (i / 12) * 0.2, result: { atMs } }))),
  );
  expect(shown).toEqual(stills);
  expect(stillAt(stills, shotOf(job({ status: "queued" })))).toBe(stills[0]);
});

test("each chat has the step of its own answer", () => {
  const all = [job({ id: "b", type: "chat.turn" }), job({ id: "a", type: "chat.turn" })];
  expect(answerOf(all, { jobId: "a" })?.id).toBe("a");
  expect(answerOf(all, { jobId: "b" })?.id).toBe("b");
  expect(answerOf(all, { jobId: null })).toBe(undefined);
  expect(answerOf([job({ id: "a", status: "succeeded" })], { jobId: "a" })).toBe(undefined);
});

test("the tab is not ready while the film is still being made", () => {
  const answer = job({ id: "chat", type: "chat.turn", status: "succeeded" });
  const film = job({ id: "film" });
  expect(endsWait(answer, [film, answer])).toBe(false);
  expect(endsWait(answer, [answer])).toBe(true);
  const other = job({ id: "other", type: "chat.turn" });
  expect(endsWait(job({ status: "succeeded" }), [other])).toBe(true);
});

test("a screen reader hears of a new step, and else once a minute", () => {
  const at = (n: number) => wordsOf(job({ message: `Looking at shot ${n} of 36` }));
  expect(at(3)).toBe(at(4));
  const last = { words: at(3), at: 0 };
  expect(isDue(at(4), last, 30_000)).toBe(false);
  expect(isDue(at(4), last, 60_000)).toBe(true);
  expect(isDue(wordsOf(job({})), last, 5000)).toBe(true);
});
