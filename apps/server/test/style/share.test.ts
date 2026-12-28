import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { shares, styleExamples, styles, user } from "../../src/db/schema.ts";
import { FIELD_KEYS, isFreeText } from "../../src/style/fields.ts";
import { usable } from "../../src/style/service.ts";
import { testServer, until } from "../helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<Server["signUp"]>>;
let server: Server;
let ann: Person;
let bob: Person;

beforeAll(async () => {
  server = await testServer();
  ann = await server.signUp("ann");
  bob = await server.signUp("bob");
});
afterAll(() => server?.close());

/** Every place that can hold something private says "secret". */
async function privateStyle() {
  const { db } = server.services.database;
  const { id } = (await ann("POST", "/api/styles", { name: "Quick", preset: "vertical-short" }))
    .body;
  const from = (value: unknown, confidence: number) => ({
    ...{ value, confidence },
    evidence: [{ exampleId: "exm_secret", atMs: 1200, note: "secret" }],
  });
  const measured = {
    "pace.shotMs": from(1100, 0.9),
    "captions.y": from(0.3, 0.2),
    "color.palette": from(["#112233"], 0.8),
    "color.grain": from(0.2, 0.1),
    "story.beats": from(["secret"], 0.9),
    "story.tone": from("secret", 0.9),
    "look.characters": from("secret", 0.2),
  };
  const chosen = { "captions.wordsPerCue": 6, "story.writing": "secret" };
  await db
    .update(styles)
    .set({ measured, chosen } as never)
    .where(eq(styles.id, id));
  await db.insert(styleExamples).values({
    ...{ id: `exm_secret_${id}`, ownerId: ann.userId, styleId: id, name: "secret.mp4" },
    ...{ sourceUrl: "https://youtu.be/secret", keep: false, status: "ready" },
    analysis: { thumbnails: [{ atMs: 1200, jpeg: "secret" }], measures: measured } as never,
  });
  return id as string;
}
const linkTo = async (styleId: string) => (await ann("POST", "/api/shares", { styleId })).body;

test("whoever has the link sees the values and takes a copy, and nothing private goes along", async () => {
  const styleId = await privateStyle();
  const link = await linkTo(styleId);
  expect(link).toMatchObject({ styleId, assetId: null, title: "Quick" });
  expect(new URL(link.url).pathname).toBe(`/shared-style/${link.id}`);
  expect((await linkTo(styleId)).id).toBe(link.id);
  expect((await ann("GET", `/api/shares?styleId=${styleId}`)).body).toEqual(link);

  const seen = await server.anonymous("GET", `/api/shared-styles/${link.id}`);
  expect(seen.status).toBe(200);
  expect(seen.headers.get("cache-control")).toBe("no-store");
  expect(Object.keys(seen.body).sort()).toEqual(["fields", "guesses", "name", "values"]);
  expect(seen.body.values).toMatchObject({
    ...{ "pace.shotMs": 1100, "captions.y": 0.3, "captions.wordsPerCue": 6 },
    ...{ "color.palette": ["#112233"], "zoom.punchScale": 1.2 },
  });
  expect(seen.body.guesses).toEqual(["captions.y", "color.grain"]);

  expect((await server.anonymous("POST", `/api/shares/${link.id}/copy`)).status).toBe(401);
  const taken = await bob("POST", `/api/shares/${link.id}/copy`);
  expect(taken.status).toBe(201);
  const copy = (await bob("GET", `/api/styles/${taken.body.id}`)).body;
  expect(copy).toMatchObject({ name: "Quick", values: seen.body.values, examples: [] });
  const [row] = await server.services.database.db
    .select()
    .from(styles)
    .where(and(eq(styles.id, copy.id), eq(styles.ownerId, bob.userId)));
  for (const answer of [seen.body, taken.body, copy, row]) {
    const text = JSON.stringify(answer);
    for (const hidden of ["secret", ann.userId, styleId, link.id, "@example.com"]) {
      expect(text).not.toContain(hidden);
    }
  }
  // It edits a project just as the style itself does.
  const words = Object.fromEntries(FIELD_KEYS.filter(isFreeText).map((key) => [key, undefined]));
  const original = await server.services.styles.get(styleId, ann.userId);
  const { values, guesses } = usable(original);
  expect(usable(row!)).toEqual({
    values: { ...values, ...words },
    guesses: { ...guesses, ...words },
  });
});

test("ending the link works at once, and copies stay as they were taken", async () => {
  const styleId = await privateStyle();
  const link = await linkTo(styleId);
  const { id } = (await bob("POST", `/api/shares/${link.id}/copy`)).body;
  // The page follows the style. The copy does not.
  await ann("PATCH", `/api/styles/${styleId}`, { name: "New", chosen: { "pace.shotMs": 9000 } });
  const now = (await server.anonymous("GET", `/api/shared-styles/${link.id}`)).body;
  expect(now).toMatchObject({ name: "New", values: { "pace.shotMs": 9000 } });

  expect((await bob("DELETE", `/api/shares/${link.id}`)).status).toBe(404);
  expect((await ann("DELETE", `/api/shares/${link.id}`)).status).toBe(200);
  expect((await server.anonymous("GET", `/api/shared-styles/${link.id}`)).status).toBe(404);
  expect((await bob("POST", `/api/shares/${link.id}/copy`)).status).toBe(404);
  expect((await ann("GET", `/api/shares?styleId=${styleId}`)).body).toBeNull();
  // A new link is another one, so the old address stays dead. It ends with the style.
  const next = await linkTo(styleId);
  expect(next.id).not.toBe(link.id);
  await ann("DELETE", `/api/styles/${styleId}`);
  expect((await server.anonymous("GET", `/api/shared-styles/${next.id}`)).status).toBe(404);
  expect((await bob("GET", `/api/styles/${id}`)).body).toMatchObject({
    ...{ name: "Quick", values: { "pace.shotMs": 1100 } },
  });
});

test("a video added to a copy fills in what is missing, and replaces only guesses", async () => {
  const link = await linkTo(await privateStyle());
  const { id } = (await bob("POST", `/api/shares/${link.id}/copy`)).body;
  const { db } = server.services.database;
  const found = (value: unknown) => ({ value, confidence: 0.9, evidence: [] });
  const measures = {
    ...{ "pace.shotMs": found(5000), "captions.y": found(0.9), "music.bpm": found(99) },
    "voice.pauseMs": found(700),
  };
  const more = { ownerId: bob.userId, styleId: id, name: "b", keep: false } as const;
  await db.insert(styleExamples).values([
    { ...more, id: "exm_b1", status: "ready", analysis: { measures } as never },
    { ...more, id: "exm_b2", status: "failed" },
  ]);
  // Removing one makes the style learn again from the others.
  await bob("DELETE", `/api/styles/${id}/examples/exm_b2`);
  expect((await bob("GET", `/api/styles/${id}`)).body.values).toMatchObject({
    ...{ "pace.shotMs": 1100, "captions.y": 0.9, "voice.pauseMs": 700 },
  });
});

test("nobody shares another person's style, and a video's link does not open as one", async () => {
  const styleId = await privateStyle();
  expect((await bob("POST", "/api/shares", { styleId })).status).toBe(404);
  await linkTo(styleId);
  expect((await bob("GET", `/api/shares?styleId=${styleId}`)).body).toBeNull();
  for (const query of ["", `?styleId=${styleId}&assetId=ast_1`]) {
    expect((await ann("GET", `/api/shares${query}`)).status).toBe(400);
  }
  const video = await server.services.assets.create({
    ...{ ownerId: ann.userId, kind: "video", name: "v", mime: "video/mp4", status: "ready" },
    source: "export",
  });
  const watch = (await ann("POST", "/api/shares", { assetId: video.id, title: "V" })).body;
  expect((await server.anonymous("GET", `/api/shared-styles/${watch.id}`)).status).toBe(404);
  expect((await bob("POST", `/api/shares/${watch.id}/copy`)).status).toBe(404);
  const both = { id: "both", ownerId: ann.userId, assetId: video.id, styleId };
  await expect(server.services.database.db.insert(shares).values(both)).rejects.toThrow();
});

test("a copy stays when the account it came from is deleted", async () => {
  const eve = await server.signUp("eve");
  const styleId = (await eve("POST", "/api/styles", { name: "Eve's", preset: "vertical-short" }))
    .body.id;
  const { id: linkId } = (await eve("POST", "/api/shares", { styleId })).body;
  const { id } = (await bob("POST", `/api/shares/${linkId}/copy`)).body;
  const before = (await bob("GET", `/api/styles/${id}`)).body;

  const password = "correct horse battery";
  expect((await eve("POST", "/api/account/delete", { password })).status).toBe(200);
  await until(async () => {
    await server.services.accounts.finishAll();
    return !(await server.services.database.db.$count(user, eq(user.id, eve.userId)));
  });
  expect((await bob("GET", `/api/styles/${id}`)).body).toEqual(before);
});
