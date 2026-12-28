import { expect, test } from "vitest";
import { filmStopped } from "../src/scenes/film.ts";
import type { Services } from "../src/services.ts";

test("a film that stopped after its draft stays a draft, so nothing small is taken from it", async () => {
  const asset: Record<string, unknown> = {
    ...{ id: "one", status: "ready", error: null },
    generation: { scene: { name: "film", draft: true, shots: [] } },
  };
  const assets = {
    forCleanUp: async () => asset,
    update: async (_: string, change: object) => Object.assign(asset, change),
  };
  const job = { payload: { assetId: "one" }, status: "cancelled" };
  await filmStopped({ assets } as unknown as Services, job as never);
  expect(asset.generation).toMatchObject({ scene: { draft: true } });
  expect(asset.error).toContain("Only the small draft is there");
});
