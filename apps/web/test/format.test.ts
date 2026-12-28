import { expect, it } from "vitest";
import { ago, length } from "../src/lib/format.ts";
import { timecode } from "../src/timeline/view.ts";

it("says how long ago something was", () => {
  const now = Date.UTC(2026, 11, 27, 12);
  const before = (seconds: number) => ago(new Date(now - seconds * 1000), now);
  expect(before(20)).toBe("just now");
  expect(before(119)).toBe("1 minute ago");
  expect(before(3600 * 5)).toBe("5 hours ago");
  expect(before(86_400)).toBe("yesterday");
  expect(before(-5)).toBe("just now");
});

it("writes lengths", () => {
  expect([0, 26_400, 61_000, 3_729_000].map(length)).toEqual(["0:00", "0:26", "1:01", "1:02:09"]);
});

it("puts a dot before the frames, so minutes never read as hours", () => {
  const written = [184_000, 14_200, 3_729_000].map((ms) => timecode(ms, 30));
  expect(written).toEqual(["3:04.00", "0:14.06", "1:02:09.00"]);
});
