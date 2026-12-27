import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { analyse } from "../../src/style/analyse.ts";
import { distance } from "../../src/style/distance.ts";
import { effective } from "../../src/style/service.ts";
import { ffmpeg, plainFootage, prove } from "./proof.ts";
import { CALM, FAST, makeReference, spoken } from "./references.ts";

/** The whole way: learn from a video, edit other footage like it, film that, and measure again. */

const canvas = { width: 1080, height: 1920, fps: 30 as const };

test("the same footage comes close to the video it was edited like, and not to another", async () => {
  const dir = await mkdtemp(join(tmpdir(), "picassio-proof-"));
  try {
    const footage = await plainFootage(dir, canvas);
    const edited = [];
    for (const [name, plan] of Object.entries({ fast: FAST, calm: CALM })) {
      const said = spoken(plan);
      const reference = await makeReference(dir, name, plan);
      const transcribe = said.length ? async () => said : undefined;
      const { measures } = await analyse(reference, { ffmpeg, transcribe });
      const style = effective({ preset: null, chosen: {}, measured: measures });
      edited.push({ style, ...(await prove(dir, `${name}-result`, measures, footage)) });
    }
    const [fast, calm] = edited as [(typeof edited)[0], (typeof edited)[0]];
    for (const [one, other] of [
      [fast, calm],
      [calm, fast],
    ] as const) {
      expect(one.after.total).toBeLessThan(one.before.total * 0.75);
      expect(one.after.total).toBeLessThan(distance(other.style, one.afterValues).total * 0.75);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 300_000);
