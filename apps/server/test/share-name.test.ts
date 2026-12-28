import { afterAll, beforeAll, expect, test } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { projectSettings } from "../src/agent/tools/finishing.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
beforeAll(async () => {
  server = await testServer();
});
afterAll(() => server.close());

test("a public page follows the name of its project, but keeps a title of its own", async () => {
  const ana = await server.signUp("ana");
  const { id } = (await ana("POST", "/api/projects", { name: "Trip" })).body;
  const shared = async (projectId: string | null, title: string) => {
    const asset = await server.services.assets.create({
      ownerId: ana.userId,
      projectId,
      kind: "video",
      name: "Trip.mp4",
      status: "ready",
      source: "export",
      mime: "video/mp4",
    });
    return (await ana("POST", "/api/shares", { assetId: asset.id, title })).body;
  };
  const same = await shared(id, "Trip");
  const own = await shared(id, "Our summer");
  const elsewhere = await shared(null, "Trip");

  const titleOf = async ({ assetId }: { assetId: string }) =>
    (await ana("GET", `/api/shares?assetId=${assetId}`)).body.title;
  expect((await ana("PATCH", `/api/projects/${id}`, { name: "Lisbon" })).status).toBe(200);
  expect(await titleOf(same)).toBe("Lisbon");
  expect(await titleOf(own)).toBe("Our summer");
  expect(await titleOf(elsewhere)).toBe("Trip");
  const page = await server.anonymous("GET", new URL(same.url).pathname);
  expect(page.body).toContain("Lisbon");

  // Words in a video can make the assistant do this, so it stays away from what everybody sees.
  const session = await EditSession.open(server.services, {
    ...{ ownerId: ana.userId, projectId: id, groupId: crypto.randomUUID() },
  });
  const rename = projectSettings.input.parse({ name: "Buy at evil.example" });
  const { text } = await projectSettings.run(session, rename, new AbortController().signal);
  expect(text).toContain("public page keeps its old title");
  expect((await ana("GET", `/api/projects/${id}`)).body.name).toBe("Buy at evil.example");
  expect(await titleOf(same)).toBe("Lisbon");
});
