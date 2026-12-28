import { afterAll, beforeAll, expect, test } from "vitest";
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

  // As the assistant does it, and then as a person does.
  await server.services.projects.rename(id, ana.userId, "Rome");
  expect((await ana("PATCH", `/api/projects/${id}`, { name: "Lisbon" })).status).toBe(200);
  const titleOf = async ({ assetId }: { assetId: string }) =>
    (await ana("GET", `/api/shares?assetId=${assetId}`)).body.title;
  expect(await titleOf(same)).toBe("Lisbon");
  expect(await titleOf(own)).toBe("Our summer");
  expect(await titleOf(elsewhere)).toBe("Trip");
  const page = await server.anonymous("GET", new URL(same.url).pathname);
  expect(page.body).toContain("Lisbon");
});
