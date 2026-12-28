import type { Plan } from "@picassio/server/plan";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, test, vi } from "vitest";
import { draftOf } from "../src/runs/draft.ts";
import { moveScene } from "../src/runs/plan.ts";
import { toast } from "../src/ui/toast.tsx";

vi.mock("../src/ui/toast.tsx", () => ({ toast: vi.fn() }));

const scene = (id: string) => ({ id, chapter: 0, headline: `About ${id}`, narration: `Say ${id}` });
const first = {
  version: 1,
  title: "Rivers",
  chapters: [{ title: "Bends", goal: "Explain" }],
  scenes: ["s01", "s02", "s03", "s04"].map(scene),
} as Plan;

/** The database gives fields back in an order of its own. */
const reordered = (plan: Plan): Plan => ({
  ...plan,
  scenes: plan.scenes.map((s) => Object.fromEntries(Object.entries(s).reverse()) as typeof s),
});

/** A server with one script. "answer lost" saves the script, "not reached" does not. */
let stored: Plan;
let trouble: ("answer lost" | "not reached")[];
const json = (body: object, status = 200) => Response.json(body, { status });
async function answer(_url: string, init?: RequestInit) {
  if (init?.method !== "PUT") return json({ id: "run_1", plan: stored });
  const now = trouble.shift();
  if (now === "not reached") throw new TypeError("Failed to fetch");
  const plan = JSON.parse(init.body as string) as Plan;
  if (plan.version !== stored.version)
    return json({ error: { code: "changed_meanwhile", message: "Load it again." } }, 409);
  stored = reordered({ ...plan, version: plan.version + 1 });
  if (now === "answer lost") throw new TypeError("Failed to fetch");
  return json({ id: "run_1", plan: stored });
}

const order = (plan: Plan) => plan.scenes.map((s) => s.id).join(" ");
const open = () => draftOf(new QueryClient(), "run_1", first);
const moveFirstDown = (plan: Plan) => moveScene(plan, "s01", 1);

beforeEach(() => {
  stored = first;
  trouble = [];
  vi.mocked(toast).mockClear();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("fetch", answer);
});

test("a move whose answer got lost is not made twice", async () => {
  const draft = open();
  trouble = ["answer lost"];
  draft.edit(moveFirstDown);
  expect(await draft.save()).toBe(true);
  expect(order(stored)).toBe("s02 s01 s03 s04");
  expect(order(draft.store.getState().plan)).toBe("s02 s01 s03 s04");
  expect(draft.store.getState().unsaved).toBeNull();
  expect(draft.version()).toBe(stored.version);
  // No other window had a part in it.
  expect(toast).not.toHaveBeenCalled();
});

test("a change made after the lost answer is still saved, also when it did not arrive at first", async () => {
  const draft = open();
  trouble = ["answer lost", "not reached"];
  draft.edit(moveFirstDown);
  draft.edit(moveFirstDown);
  expect(await draft.save()).toBe(true);
  expect(order(stored)).toBe("s02 s03 s01 s04");
  expect(order(draft.store.getState().plan)).toBe("s02 s03 s01 s04");
  expect(toast).not.toHaveBeenCalled();
});

test("a script from another window gets the change made here, and is not approved unread", async () => {
  const draft = open();
  stored = { ...first, version: 2, title: "Written elsewhere" };
  // The button goes down, the other script comes, the button goes up.
  const seen = draft.replaced();
  draft.edit(moveFirstDown);
  await vi.waitFor(() => expect(stored.version).toBe(3));
  expect(await draft.save(seen)).toBe(false);
  expect(stored.title).toBe("Written elsewhere");
  expect(order(stored)).toBe("s02 s01 s03 s04");
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("Your change was added"));
  expect(await draft.save()).toBe(true);
});
