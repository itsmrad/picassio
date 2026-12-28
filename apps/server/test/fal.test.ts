import { describe, expect, test } from "vitest";
import { z } from "zod";
import { MEDIA_MODELS, type MediaModel } from "../src/generate/catalog.ts";
import { falRequest, findFile } from "../src/generate/fal.ts";
import { type FinalRequest, fullPrompt, type GivenPicture } from "../src/generate/request.ts";
import schemas from "./fixtures/fal-schemas.json" with { type: "json" };

const ENDPOINTS = schemas.endpoints as Record<string, { input: object; output: object }>;
const models = MEDIA_MODELS.filter((m) => m.provider === "fal");
const picture = (n: number) => `https://v3.fal.media/${n}.png`;

/** The edges of everything the catalogue says a model can do. */
function* requests(model: MediaModel): Generator<FinalRequest> {
  const { min = 0, max = 0 } = model.references?.image ?? {};
  const { roles = 0, rolesWithoutFrames } = model.references ?? {};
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
            ...(model.ownSound ? [{ soundAssetId: "voice" }] : []),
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
  const isVideo = model.kind === "video";
  const withFrames = isVideo && !rolesWithoutFrames;
  const kept = Array.from({ length: roles }, (_, n) => given(n, n ? "character" : "place"));
  const casts: GivenPicture[][] = [
    ...(roles ? [kept, kept.slice(0, 1)] : []),
    ...(roles && withFrames ? [[...kept, given(90, "firstFrame")]] : []),
    ...(roles && withFrames && model.endFrame
      ? [
          [...kept, given(91, "lastFrame")],
          [...kept, given(90, "firstFrame"), given(91, "lastFrame")],
        ]
      : []),
    ...(roles && isVideo ? [[given(90, "firstFrame")]] : []),
  ];
  for (const references of casts) {
    for (const params of [{}, ...(model.ownSound ? [{ soundAssetId: "voice" }] : [])]) {
      yield {
        ...{ kind: model.kind, model: model.id, prompt: "Mira walks in" },
        ...{ referenceAssetIds: [], references, params },
        ...{ aspect: model.aspects?.[0], resolution: model.resolutions?.[0] },
        durationMs: length?.default,
      };
    }
  }
}
const given = (n: number, role: GivenPicture["role"]): GivenPicture => ({
  ...{ assetId: String(n), role, name: "Mira" },
});

/** What is uploaded for a request, sorted as the service does it. */
function linksOf(request: FinalRequest, model: MediaModel) {
  const { params, references = [], referenceAssetIds } = request;
  const plain = referenceAssetIds.map((id) => picture(Number(id)));
  const opens = model.kind === "video" && !model.references?.video;
  const frame = (role: string) => {
    const found = references.find((r) => r.role === role);
    return found && picture(Number(found.assetId));
  };
  const kept = references.filter((r) => !r.role.endsWith("Frame"));
  return {
    images: [...(opens ? [] : plain), ...kept.map((r) => picture(Number(r.assetId)))],
    firstFrame: frame("firstFrame") ?? (opens ? plain[0] : undefined),
    endFrame: frame("lastFrame") ?? (params.endFrameAssetId && picture(99)),
    sound: params.soundAssetId && "https://v3.fal.media/voice.mp3",
    ...(model.references?.video && { video: "https://v3.fal.media/clip.mp4" }),
  };
}

// These use fal's published schemas (see the date in the file). They do not call fal.
describe("NOT checked live: image, image edit, video, music, and sounds on fal", () => {
  test.each(models.map((m) => [m.id, m] as const))(
    "%s takes every request we offer, and we find its file",
    (_, model) => {
      const used = new Set<string>();
      for (const request of requests(model)) {
        const links = linksOf(request, model);
        const [endpoint, input] = falRequest(request, links);
        const sent = JSON.stringify(input);
        for (const url of [links.images, links.firstFrame, links.endFrame, links.sound].flat()) {
          if (url) expect(sent, endpoint).toContain(`"${url}"`);
        }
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

describe("pictures with a role", () => {
  const request = (model: string, more: Partial<FinalRequest> = {}): FinalRequest => ({
    ...{ kind: "video", model, prompt: "Mira opens the door.", referenceAssetIds: [], params: {} },
    ...{ durationMs: 5000, resolution: "768p", ...more },
  });
  const cast: GivenPicture[] = [
    { assetId: "f", role: "firstFrame" },
    { assetId: "a", role: "character", name: "Mira" },
    { assetId: "b", role: "place", name: "the bakery" },
    { assetId: "c", role: "style" },
  ];

  test("each model is told which picture is which, in its own way", () => {
    expect(fullPrompt(request("fal/h3-max", { references: cast }))).toBe(
      "Image 1 is Mira. Keep the same face, body, clothes, and colours.\n" +
        "Image 2 is the bakery. Keep this place the same.\n" +
        "Image 3 shows the style. Follow its look, not its content.\n\nMira opens the door.",
    );
    const muse = fullPrompt(
      request("fal/muse-video-2", { references: cast, params: { soundAssetId: "v" } }),
    );
    expect(muse).toContain("@Image1 is Mira.");
    expect(muse).toContain("The video opens on @Image4.");
    expect(muse).toMatch(/Copy the audio from @Audio1 exactly without any changes\.$/);
    // A picture to change comes first, wherever it was in the list.
    const base = { assetId: "x", role: "base" } as const;
    const change = request("fal/nano-banana-3", { kind: "image", references: [cast[1]!, base] });
    expect(fullPrompt(change)).toMatch(/^Image 1 is the picture to change.*\nImage 2 is Mira/);
    // As before, for requests from before there were roles.
    expect(fullPrompt(request("fal/h3-max", { referenceAssetIds: ["a"] }))).toBe(
      "Mira opens the door.",
    );
  });

  test("the price holds the pictures that H3 Max charges for, and the answer corrects it", () => {
    const h3 = MEDIA_MODELS.find((m) => m.id === "fal/h3-max")!;
    const faces = (n: number) =>
      request("fal/h3-max", {
        references: Array.from({ length: n }, () => ({ assetId: "a", role: "character" })),
      });
    expect(h3.cost(faces(0))).toBeCloseTo(0.4, 6);
    // The numbers of its price list, for pictures in 16:9.
    expect(h3.cost(faces(2))).toBeCloseTo(0.4, 6);
    expect(h3.cost(faces(3))).toBeCloseTo(0.42752, 6);
    expect(h3.cost(faces(9))).toBeCloseTo(0.6464, 6);
    expect(h3.mostCost!(faces(9))).toBeGreaterThan(h3.cost(faces(9)));
    // Known shapes give the exact sums of its price list: five square ones, and nine in 5:2.
    const wide = h3.cost(faces(9), new Map([["a", 2.5]]));
    expect(h3.cost(faces(5), new Map([["a", 1]]))).toBeCloseTo(0.42048, 6);
    expect(h3.cost(faces(5), new Map([["a", 4 / 3]]))).toBeCloseTo(0.45568, 6);
    expect(wide).toBeCloseTo(0.4 + (9 * 2560 - 4096) * 0.00002, 6);
    expect(h3.mostCost!(faces(9), new Map([["a", 2.5]]))).toBe(wide);
    expect(h3.realCost!(faces(5), { reference_tokens: 5120 })).toBeCloseTo(0.42048, 6);
    expect(h3.realCost!(faces(5), { reference_tokens: null })).toBeUndefined();
  });
});
