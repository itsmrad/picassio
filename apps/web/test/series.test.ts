import { expect, test } from "vitest";
import { type Episode, moved, placeOf } from "../src/series/server.ts";

const episode = (id: string, season: number, episodeNo: number) =>
  ({ id, season, episodeNo, name: id }) as Episode;
const shown = (episodes: Episode[]) =>
  episodes.map((one) => `${one.season}.${one.episodeNo} ${one.id}`);

// Number 2 of season 1 is in the bin.
const all = [episode("a", 1, 1), episode("b", 1, 3), episode("c", 1, 4), episode("d", 2, 1)];

test("a moved episode is shown where it goes, and numbers in the bin stay free", () => {
  const [a, , c, d] = all as [Episode, Episode, Episode, Episode];
  expect(shown(moved(all, { episode: c, season: 1, before: "a" }))).toEqual([
    ...["1.1 c", "1.3 a", "1.4 b", "2.1 d"],
  ]);
  expect(shown(moved(all, { episode: a, season: 1, before: null }))).toEqual([
    ...["1.1 b", "1.3 c", "1.4 a", "2.1 d"],
  ]);
  expect(shown(moved(all, { episode: a, season: 2, before: "d" }))).toEqual([
    ...["1.1 b", "1.3 c", "2.1 a", "2.2 d"],
  ]);
  expect(shown(moved(all, { episode: d, season: 1, before: null }))).toEqual([
    ...["1.1 a", "1.3 b", "1.4 c", "1.5 d"],
  ]);
  expect(placeOf(d, all)).toBe("season 2, episode 1");
  expect(placeOf(a, all.slice(0, 3))).toBe("episode 1");
});
