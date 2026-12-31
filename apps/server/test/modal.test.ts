import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PATIENCE } from "../src/generate/fal.ts";
import type { Making } from "../src/generate/maker.ts";
import { modalMaker } from "../src/generate/modal.ts";
import { PAINTING } from "./helpers.ts";

const DOOR = "https://ana--picassio-video.modal.run";
const KEY = "https://wk-1:ws-very-secret@ana--picassio-video.modal.run";
const CLIP = Buffer.from("a clip");

let calls: { method: string; url: string; headers: Headers; body: string }[];
let answers: Record<string, (() => Response)[]>;
const working = () => new Response(null, { status: 202 });
const done = () => new Response(CLIP, { headers: { "x-seconds": "60" } });

beforeEach(() => {
  PATIENCE.firstWaitMs = 1;
  calls = [];
  answers = {
    [`POST ${DOOR}/clips`]: [() => Response.json({ id: "fc-1" })],
    [`GET ${DOOR}/clips/fc-1`]: [working, done],
    [`DELETE ${DOOR}/clips/fc-1`]: [() => Response.json({})],
  };
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    calls.push({ method, url, headers: new Headers(init.headers), body: String(init.body) });
    const left = answers[`${method} ${url}`]!;
    return (left.length > 1 ? left.shift()! : left[0]!)();
  });
});
afterEach(() => vi.unstubAllGlobals());

function making(changes: Partial<Making> = {}) {
  const saved: Making["sent"][] = [];
  const request = {
    ...{ kind: "video", model: "modal/ltx-2.3", prompt: 'A fox says: "Hello."', aspect: "9:16" },
    ...{ durationMs: 5000, referenceAssetIds: [], params: {} },
  } as unknown as Making["request"];
  const given: Making = {
    ...{ key: KEY, request, seconds: 1, sent: null, signal: new AbortController().signal },
    ...{ references: async () => [], save: async (sent) => void saved.push(sent) },
    progress: () => {},
    ...changes,
  };
  return { given, saved };
}

test("a clip with voice is asked for once, waited for, and costs what its seconds cost", async () => {
  const { given, saved } = making();
  const made = await modalMaker.make(given);
  expect(Buffer.from(made.source as Uint8Array)).toEqual(CLIP);
  expect(made.costUsd).toBeCloseTo(0.108);
  expect(JSON.parse(calls[0]!.body)).toMatchObject({ seconds: 5, shape: "9:16", sound: true });
  expect(calls[0]!.headers.get("modal-key")).toBe("wk-1");
  expect(calls[0]!.headers.get("modal-secret")).toBe("ws-very-secret");
  expect(calls.map((call) => call.method)).toEqual(["POST", "GET", "GET"]);
  const at = expect.any(String);
  expect(saved).toEqual([{ at }, { at, id: "fc-1", status: "fc-1" }]);
});

test("a picture to start from goes along", async () => {
  const picture = { role: "firstFrame", path: PAINTING, mime: "image/jpeg" } as const;
  const references = async () => [picture];
  await modalMaker.make(making({ references }).given);
  expect(JSON.parse(calls[0]!.body).picture).toBe(await readFile(PAINTING, "base64"));
});

test("a second try looks for the clip that was asked for, and rides out a hiccup", async () => {
  answers[`GET ${DOOR}/clips/fc-1`]!.unshift(
    () => new Response("", { status: 404 }),
    () => new Response("", { status: 500 }),
  );
  await modalMaker.make(making({ sent: { at: "", id: "fc-1", status: "fc-1" } }).given);
  expect(new Set(calls.map((call) => call.method))).toEqual(new Set(["GET"]));
});

test("a clip that could not be made is counted, and is not looked for again", async () => {
  answers[`GET ${DOOR}/clips/fc-1`] = [
    () => Response.json({ detail: "The clip could not be made: ValueError." }, { status: 410 }),
  ];
  await expect(modalMaker.make(making().given)).rejects.toMatchObject({
    message: expect.stringContaining("The clip could not be made"),
    maybeCharged: true,
    costUsd: expect.any(Number),
  });
  expect(calls).toHaveLength(2);
});

test("cancelling stops the machine", async () => {
  const stop = new AbortController();
  answers[`GET ${DOOR}/clips/fc-1`] = [working];
  const made = modalMaker.make(making({ signal: stop.signal }).given);
  await vi.waitFor(() => expect(calls.length).toBeGreaterThan(1));
  stop.abort("cancelled");
  await expect(made).rejects.toBeDefined();
  expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: `${DOOR}/clips/fc-1` });
});

test("more clips than machines wait here, and one that is stopped there was never sent", async () => {
  answers[`GET ${DOOR}/clips/fc-1`] = [working];
  const stops = Array.from({ length: 5 }, () => new AbortController());
  const made = stops.map(({ signal }) => modalMaker.make(making({ signal }).given));
  const ended = Promise.allSettled(made);
  const sent = () => calls.filter((call) => call.method === "POST").length;
  await vi.waitFor(() => expect(sent()).toBe(3));
  stops[3]!.abort("cancelled");
  await expect(made[3]).rejects.toBeDefined();
  expect(sent()).toBe(3);
  // The last one gets the place of one that is finished.
  stops[0]!.abort("cancelled");
  await vi.waitFor(() => expect(sent()).toBe(4));
  for (const stop of stops) stop.abort("cancelled");
  await ended;
  expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(4);
});

test("the token is sent to Modal only, and is not in an error", async () => {
  for (const key of [
    "https://wk-1:ws-1@modal.run.example.com",
    "http://wk-1:ws-1@ana--picassio-video.modal.run",
    "https://ana--picassio-video.modal.run",
    "ws-1",
  ]) {
    await expect(modalMaker.make(making({ key }).given)).rejects.toMatchObject({
      reason: "bad_key",
      maybeCharged: false,
    });
  }
  expect(calls).toEqual([]);
  answers[`POST ${DOOR}/clips`] = [() => new Response("no ws-very-secret here", { status: 422 })];
  const error = await modalMaker.make(making().given).catch((e) => e);
  expect(error.message).toContain("no [key] here");
});
