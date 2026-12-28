import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fakeClaude } from "./fake-claude.ts";
import { testServer, until } from "./helpers.ts";

/** A story in the chat, with a model that we stand in for. A real browser draws what it looks at. */
vi.setConfig({ testTimeout: 110_000, hookTimeout: 60_000 });

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let claude: ReturnType<typeof fakeClaude>;

beforeAll(async () => {
  server = await testServer({
    SCENES_SANDBOX: process.env.SCENES_SANDBOX ?? "true",
    ...{ ANTHROPIC_API_KEY: "test", PLATFORM_LIMIT_USD: "1000" },
  });
  claude = fakeClaude();
  ana = await server.signUp("ana");
  // Only the chat works here: what it films waits in the queue.
  await server.services.jobs.start(1);
});
afterAll(() => server?.close());

const story = {
  title: "The hole",
  cast: { rex: { kind: "animal", animal: "fox" }, ivy: { kind: "person" } },
  places: {
    yard: {
      ground: "grass",
      people: { rex: { at: [-1.4, 0], facing: 0 }, ivy: { at: [1.4, 0], facing: 0 } },
    },
  },
  shots: [
    {
      ...{ id: "dig", place: "yard", only: ["rex"], camera: { on: "rex", size: "medium" } },
      does: [{ who: "rex", do: "shiver" }],
      says: [{ who: "narrator", text: "The fox digs up a golden bone." }],
    },
    {
      ...{ id: "end", place: "yard", only: ["ivy"], camera: { on: "ivy", size: "close" } },
      does: [{ who: "ivy", do: "wave" }],
      says: [{ who: "ivy", text: "That bone is mine!" }],
    },
  ],
  score: { parts: [{ shot: "dig", chords: "C F", tune: "E5 G5 C5 G5" }] },
};
const saw = (shot: string, tells: string, sees: string, fix?: string) => ({
  ...{ shot, sees, tells, fix },
});
const no = (sees: string) => saw("dig", "no", sees, "a hole that grows, and the bone in it");
const turn = (angle: number) => ({ shots: [{ id: "dig", camera: { angle } }] });
const call = (tool: string, input: object = {}) => [{ tool, input }];

test("a fox that only shakes is not filmed as one that digs, and at last the user hears of it", async () => {
  const { body: project } = await ana("POST", "/api/projects", { name: "Story" });
  const { body: chat } = await ana("POST", "/api/chats", { projectId: project.id });
  const good = saw("end", "yes", "a woman waves both arms and shouts");
  claude.will(
    call("scene", story),
    call("scene_look"),
    call("film_scene"),
    call("film_scene", { saw: [no("a fox trembles on the grass, nothing is dug"), good] }),
    call("scene", turn(10)),
    call("scene_look"),
    call("scene", { ...turn(30), saw: [no("the fox still trembles, seen from the side")] }),
    call("scene_look"),
    call("film_scene", { saw: [no("a trembling fox, no hole and no bone")] }),
    ["I filmed it, but the first shot does not show the fox digging."],
  );
  await ana("POST", `/api/chats/${chat.id}/messages`, { text: "A fox digs up a golden bone" });
  const answer = await until(async () => {
    const last = (await ana("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
    return last.role === "assistant" && !["queued", "running"].includes(last.status) && last;
  }, 100_000);
  expect(answer.status, answer.error).toBe("done");
  const steps = answer.parts.filter((p: { type: string }) => p.type === "tool");
  const told = steps.map((p: { summary: string }) => p.summary) as string[];
  expect(steps.map((p: { status: string }) => p.status)).toEqual([
    ...["done", "done", "failed", "failed", "done", "done", "done", "done", "done"],
  ]);
  expect(told[1]).toContain('dig: narrator: "The fox digs up a golden bone."');
  expect(told[2]).toContain("Say in saw what you see in these shots");
  expect(told[3]).toContain("You saw: a fox trembles on the grass");
  // After a repair only the shot that changed is drawn and sent again.
  expect(steps[5].said).toBe("Looked at 1 shots");
  expect(told[8]).toContain("Tell the user honestly that these shots still do not show");
  expect(told[8]).toContain("no hole and no bone");
  const pictures = JSON.stringify(claude.requests.at(-1)!.messages).split('"type":"image"').length;
  expect(pictures - 1).toBe(3);
  // Whoever waits sees each shot that was looked at, and then the film has them until it is made.
  const { body: turns } = await ana("GET", `/api/projects/${project.id}/jobs?type=chat.turn`);
  expect(turns[0]).toMatchObject({ message: "Working out the next step", leftMs: null });
  const { body: files } = await ana("GET", `/api/assets?projectId=${project.id}`);
  const film = files.find((file: { stills: unknown[] }) => file.stills.length);
  expect(film.stills.map(({ still }: { still: string }) => still.split("?")[0])).toEqual([
    "film/dig",
    "film/end",
  ]);
  expect(film.stills[0].atMs).toBe(0);
  const still = await ana("GET", `/api/projects/${project.id}/stills/${film.stills[1].still}`);
  expect(still.status).toBe(200);
  const [scene] = await server.services.scenes.list(ana.userId, project.id);
  expect(scene).toMatchObject({ assetId: expect.any(String), seen: { dig: { bad: 3 } } });
});
