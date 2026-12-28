import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MOST_LETTERS } from "../src/chat/drafts.ts";

type Tab = typeof import("../src/landing/kept-sentence.ts");
const storage = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  };
};
/** The app in a tab, or in the same one again after a reload. */
async function open(tab: ReturnType<typeof storage>): Promise<Tab> {
  vi.stubGlobal("sessionStorage", tab);
  vi.resetModules();
  return import("../src/landing/kept-sentence.ts");
}

beforeEach(() => vi.stubGlobal("localStorage", storage()));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const shown = (tab: Tab) => tab.useSentence.getState().text;

test("a sentence survives a reload, for a day, and no longer than the chat takes", async () => {
  vi.useFakeTimers();
  const tab = storage();
  (await open(tab)).keepSentence("x".repeat(MOST_LETTERS + 1));
  expect(shown(await open(tab))).toHaveLength(MOST_LETTERS);
  vi.advanceTimersByTime(24 * 3600_000 - 1);
  expect(shown(await open(tab))).toHaveLength(MOST_LETTERS);
  vi.advanceTimersByTime(1);
  const later = await open(tab);
  expect(shown(later)).toBe("");
  expect(later.hasSentence("ana@example.com")).toBe(false);
});

test("only spaces are nothing to keep", async () => {
  const page = await open(storage());
  page.keepSentence("A fox");
  page.keepSentence("  ");
  expect(page.hasSentence("ana@example.com")).toBe(false);
});

test("it is used once, also when it is asked for twice at the same time", async () => {
  const page = await open(storage());
  page.keepSentence("A fox");
  const use = vi.fn(async () => {});
  const both = [
    page.takeSentence("ana@example.com", use),
    page.takeSentence("ana@example.com", use),
  ];
  expect(await Promise.all(both)).toEqual([true, false]);
  expect(use.mock.calls).toEqual([["A fox"]]);
});

test("it stays when using it failed", async () => {
  const tab = storage();
  const page = await open(tab);
  page.keepSentence("A fox");
  const fail = page.takeSentence("ana@example.com", () => Promise.reject(new Error("offline")));
  await expect(fail).rejects.toThrow("offline");
  const use = vi.fn(async () => {});
  await (await open(tab)).takeSentence("ana@example.com", use);
  expect(use).toHaveBeenCalledWith("A fox");
});

test("another tab has it only for the address that signed up", async () => {
  const first = storage();
  const page = await open(first);
  page.keepSentence("A fox");
  expect((await open(storage())).hasSentence("ana@example.com")).toBe(false);
  await open(first);
  page.keepSentenceFor("Ana@example.com");
  const other = await open(storage());
  expect(shown(other)).toBe("");
  expect(other.hasSentence("bob@example.com")).toBe(false);
  expect(other.hasSentence("ana@example.com")).toBe(true);
});

test("the next person in the same tab does not find it", async () => {
  const tab = storage();
  const page = await open(tab);
  page.keepSentence("A fox");
  page.claimSentence("ana@example.com");
  expect(shown(page)).toBe("");
  const next = await open(tab);
  expect(shown(next)).toBe("");
  expect(next.hasSentence("bob@example.com")).toBe(false);
});
