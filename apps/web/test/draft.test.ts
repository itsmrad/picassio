import { expect, test } from "vitest";
import {
  type Draft,
  dollars,
  draftFrom,
  leftOut,
  type MediaModel,
  modelOf,
  offered,
  requestOf,
} from "../src/dock/draft.ts";

const base = { provider: "fal", note: "", maxPrompt: 100, price: "", seconds: 5, available: true };
const model = (part: Partial<MediaModel>) => ({ ...base, ...part }) as MediaModel;
const words = model({ id: "fal/words", kind: "image", aspects: ["16:9", "9:16"] });
const editor = model({
  id: "fal/editor",
  kind: "image",
  references: { image: { min: 0, max: 2 } },
});
const clip = model({
  id: "fal/clip",
  kind: "video",
  durationMs: { min: 3000, max: 10_000, default: 5000 },
  references: { image: { min: 0, max: 1 } },
  endFrame: true,
  sound: true,
});
const change = model({ id: "fal/change", kind: "video", references: { video: true } });
const locked = model({ id: "sarvam/sound", kind: "sfx", provider: "sarvam", available: false });
const open = model({ id: "fal/sound", kind: "sfx" });
const models = [words, editor, clip, change, locked, open];

const picture = { id: "ast_1", kind: "image" as const, name: "Cup" };
const video = { id: "ast_2", kind: "video" as const, name: "Pour" };
const draft = (part: Partial<Draft>): Draft => ({
  kind: "image",
  prompt: " a cup ",
  models: {},
  references: [],
  endFrame: null,
  startMs: 0,
  speed: 1,
  sound: true,
  loop: false,
  lyrics: "",
  versions: 1,
  place: false,
  ...part,
});

test("the model fits the files it starts from, and has a key", () => {
  const chosen = (part: Partial<Draft>) => modelOf(models, draft(part))?.id;
  expect(chosen({})).toBe("fal/words");
  expect(chosen({ references: [picture] })).toBe("fal/editor");
  expect(chosen({ kind: "video", references: [picture] })).toBe("fal/clip");
  expect(chosen({ kind: "video", references: [video] })).toBe("fal/change");
  expect(chosen({ kind: "sfx", references: [picture] })).toBe("fal/sound");
  expect(chosen({ references: [picture], models: { image: "fal/words" } })).toBe("fal/words");
});

test("a model that was replaced is only there while it is chosen", () => {
  const old = model({ id: "fal/old", kind: "image", old: true });
  const names = (part: Partial<Draft>) => offered([old, words], draft(part)).map((m) => m.id);
  expect(names({})).toEqual(["fal/words"]);
  expect(names({ models: { image: "fal/old" } })).toEqual(["fal/old", "fal/words"]);
  expect(modelOf([old, words], draft({}))?.id).toBe("fal/words");
});

test("a request holds only what its model can do", () => {
  const all = draft({
    aspect: "1:1",
    durationMs: 60_000,
    sound: false,
    lyrics: "la",
    loop: true,
    references: [picture],
    endFrame: { ...picture, id: "ast_3" },
  });
  expect(requestOf({ ...all, kind: "video" }, clip, "prj_1")).toMatchObject({
    prompt: "a cup",
    durationMs: 10_000,
    referenceAssetIds: ["ast_1"],
    params: { sound: false, endFrameAssetId: "ast_3" },
  });
  const sound = requestOf({ ...all, kind: "sfx" }, open, "prj_1");
  expect(sound).toMatchObject({ referenceAssetIds: [], params: {} });
  expect(sound.aspect).toBeUndefined();
});

test("settings used before fill the form again", () => {
  const before = draft({ kind: "video", references: [picture], sound: false, durationMs: 4000 });
  const again = { ...draft({}), ...draftFrom(requestOf(before, clip, "prj_1"), [picture]) };
  expect(requestOf(again, clip, "prj_1")).toEqual(requestOf(before, clip, "prj_1"));
});

test("a character never becomes the first frame, and what the form cannot show is named", () => {
  const made = {
    ...{ kind: "video" as const, prompt: "Mira sighs.", params: { soundAssetId: "ast_9" } },
    references: [
      { assetId: "ast_1", role: "character" as const, name: "Mira" },
      { assetId: "ast_4", role: "style" as const },
      { assetId: "ast_5", role: "lastFrame" as const },
    ],
  };
  expect(draftFrom(made, [picture]).references).toEqual([]);
  expect(leftOut(made)).toBe("Mira, a style, the last picture, the voice");
  const frames = [{ assetId: "ast_1", role: "firstFrame" as const }, made.references[2]!];
  const shown = { ...made, params: {}, references: frames };
  expect(draftFrom(shown, [picture])).toMatchObject({
    ...{ references: [picture], endFrame: { id: "ast_5" } },
  });
  expect(leftOut(shown)).toBe("");
});

test("small prices are not shown as nothing", () => {
  expect([0, 0.006, 0.4].map(dollars)).toEqual(["free", "under $0.01", "$0.40"]);
});
