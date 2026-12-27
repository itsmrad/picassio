import { describe, expect, test } from "vitest";
import { z } from "zod";
import { MEDIA_MODELS, type MediaModel } from "../src/generate/catalog.ts";
import { falRequest, findFile } from "../src/generate/fal.ts";
import type { FinalRequest } from "../src/generate/request.ts";
import schemas from "./fixtures/fal-schemas.json" with { type: "json" };

const ENDPOINTS = schemas.endpoints as Record<string, { input: object; output: object }>;
const models = MEDIA_MODELS.filter((m) => m.provider === "fal");
const picture = (n: number) => `https://v3.fal.media/${n}.png`;

/** The edges of everything the catalogue says a model can do. */
function* requests(model: MediaModel): Generator<FinalRequest> {
  const { min = 0, max = 0 } = model.references?.image ?? {};
  const { durationMs: length } = model;
  const lengths = length ? [length.min, length.default, length.max] : [undefined];
  for (const images of new Set([min, 1, max].filter((n) => n >= min && n <= max))) {
    for (const aspect of [...(images ? [undefined] : []), ...(model.aspects ?? [undefined])]) {
      for (const resolution of model.resolutions ?? [undefined]) {
        for (const durationMs of lengths) {
          for (const params of [
            { seed: 7 },
            { sound: false },
            { sound: true },
            ...(images && model.endFrame ? [{ endFrameAssetId: "end" }] : []),
            ...(model.lyrics ? [{ lyrics: "[verse]\nLa la la, we sing along" }] : []),
          ]) {
            yield {
              kind: model.kind,
              model: model.id,
              prompt: "a red bicycle by the sea",
              referenceAssetIds: Array.from({ length: images }, (_, n) => String(n)),
              aspect,
              resolution,
              durationMs,
              params,
            };
          }
        }
      }
    }
  }
}

// These use fal's published schemas (see the date in the file). They do not call fal.
describe("NOT checked live: image, image edit, video, music, and sounds on fal", () => {
  test.each(models.map((m) => [m.id, m] as const))(
    "%s takes every request we offer, and we find its file",
    (_, model) => {
      const used = new Set<string>();
      for (const request of requests(model)) {
        const [endpoint, input] = falRequest(request, {
          images: request.referenceAssetIds.map((_, n) => picture(n)),
          ...(model.references?.video && { video: "https://v3.fal.media/clip.mp4" }),
          ...(request.params.endFrameAssetId && { endFrame: picture(99) }),
        });
        used.add(endpoint);
        expect(ENDPOINTS, endpoint).toHaveProperty([endpoint]);
        const schema = z.fromJSONSchema(ENDPOINTS[endpoint]!.input as never);
        const result = schema.safeParse(JSON.parse(JSON.stringify(input)));
        expect(result.error?.issues, `${endpoint} ${JSON.stringify(input)}`).toBeUndefined();
      }
      for (const endpoint of used) {
        const url = "https://v3.fal.media/result";
        const output = ENDPOINTS[endpoint]!.output as { properties: Record<string, object> };
        const [name] = Object.keys(output.properties);
        const answer = { [name!]: name === "images" ? [{ url, width: 1, height: 1 }] : { url } };
        expect(z.fromJSONSchema(output as never).safeParse(answer).error).toBeUndefined();
        expect(findFile(answer).url).toBe(url);
      }
    },
  );
});
