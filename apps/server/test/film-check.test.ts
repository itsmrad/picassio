import { join } from "node:path";
import { AssetRef, CHOSEN_SOUNDS, type Clip, clipEnd, type Op } from "@picassio/core";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import { EditSession } from "../src/agent/session.ts";
import { sec } from "../src/agent/time.ts";
import { stillWrong } from "../src/agent/tools/film-check.ts";
import { agentTools, type ToolResult } from "../src/agent/tools/index.ts";
import { Assets } from "../src/assets/service.ts";
import { heardAs, textIn } from "../src/films/faults.ts";
import { registerFilmJobs } from "../src/films/job.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";

vi.setConfig({ testTimeout: 180_000 });

/** Films that are broken on purpose. Their videos are real, made by FFmpeg instead of by pages. */
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
/** What the model that listens hears, by the second in which it begins. */
let heard: [number, string][] = [];

beforeAll(async () => {
  server = await testServer({
    FILMS_DOCKER: join(import.meta.dirname, "fake-docker.mjs"),
    CLAUDE_PATH: join(import.meta.dirname, "fixtures/fake-program.mjs"),
    LOCAL_AGENTS: "true",
  });
  ana = await server.signUp("ana");
  registerMediaJobs(server.services);
  registerFilmJobs(server.services);
  server.services.speech.local = {
    ...{ model: "test", usdPerMinute: 0 },
    listen: async () => ({
      language: "en",
      words: heard.flatMap(([from, line]) =>
        line.split(" ").map((text, i) => ({
          ...{ text, startMs: from * 1000 + i * 100, endMs: from * 1000 + i * 100 + 90 },
        })),
      ),
    }),
  };
  await server.services.jobs.start(4);
}, 60_000);
afterAll(() => server.close());

const NEVER = new AbortController().signal;
const newProject = async () => (await server.services.projects.create(ana.userId, "Film")).id;

async function message(projectId: string, given = "") {
  const jobId = crypto.randomUUID();
  const session = await EditSession.open(server.services, {
    ...{ ownerId: ana.userId, projectId, groupId: crypto.randomUUID(), jobId },
  });
  session.given = given;
  const run = (name: string, input: object = {}): Promise<ToolResult> => {
    const use = () => {
      const tool = agentTools(server.services).find((t) => t.name === name)!;
      return tool.run(session, tool.input.parse(input), NEVER);
    };
    return actAs(undefined, use, true);
  };
  const film = async (shots: object[], shared = "") => {
    await run("film_write", { shots, shared: { page: shared } });
    await run("film_look");
    await run("film_render");
  };
  const on = (role: string) =>
    session.doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips);
  return { session, run, film, on };
}

/** Two seconds of a tone, as the voice of a line. */
async function sound(projectId: string, name: string, seconds = 2) {
  const { assets, ffmpeg, config } = server.services;
  const path = join(config.DATA_DIR, `${crypto.randomUUID()}.wav`);
  await ffmpeg.run(["-f", "lavfi", "-i", `sine=d=${seconds}`, path]);
  const asset = await assets.create({
    ...{ name, mime: "audio/wav", kind: "audio", ownerId: ana.userId, projectId },
    ...{ status: "uploading", source: "upload" },
  });
  await assets.ingest(asset, path);
  await until(async () => (await assets.get(asset.id, ana.userId)).status === "ready", 90_000);
  return asset.id;
}

const GOOD = "<!-- video:  -->";
const video = (filters: string) => `<!-- video: ,${filters} -->`;
const right = (shot: string, more = {}) => ({
  ...{ shot, reads: "", wrong: "", whole: true },
  ...{ shows_line: true, captions_clear: true, same_figures: true, ...more },
});
/** The lines of one list in an answer of film_check. */
const listIn = (text: string, title: string) =>
  text.split("\n\n").find((part) => part.startsWith(title)) ?? "";
const shotsIn = (list: string) => [...list.matchAll(/^- .*/gm)].map(([line]) => line);

test("each of eleven faults is found in its own shot, and nothing in the shots that are right", async () => {
  const projectId = await newProject();
  const given = "A 20 second ad for my Hemocyanin cream, price ₹499.";
  const LINES: Record<string, string> = {
    good: "This cream is as blue as the sea.",
    black: "It comes out of the deep water.",
    frozen: "A small jar holds a whole month.",
    price: "And it costs very little for that.",
    name: "Ask for it by its full name.",
    said: "Your skin feels soft again by tomorrow.",
    cut: "Nobody has to know how you did it.",
    quiet: "Tell only the friends you like most.",
    last: "Hemocyanin cream, for ₹499.",
  };
  const pages: Record<string, string> = {
    black: video("drawbox=t=fill:c=black:enable='between(t,0.7,1.4)'"),
    frozen: video("loop=loop=-1:size=1:start=6"),
    price: `${GOOD}<div id="price"><b>₹</b>449</div>`,
    name: `${GOOD}<script>pen.fillText("HEMOCYNAIN", 9, 9)</script>`,
    last: `${GOOD}<p>₹499</p>`,
  };
  const { film, run, on, session } = await message(projectId, given);
  const ids = Object.keys(LINES);
  const voices = await Promise.all(ids.map((id) => sound(projectId, `Voice ${id}`)));
  const music = (await server.services.assets.addSound(ana.userId, "easy-stroll", projectId)).id;
  await session.reloadFiles();
  await film(
    ids.map((id, i) => ({
      ...{ id, line: LINES[id], page: pages[id] ?? GOOD, voice: session.assets.of(voices[i]!) },
    })),
  );
  const shots = on("main");
  heard = ids.map((id, i) => [
    shots[i]!.startMs / 1000 + 0.2,
    id === "said" ? "Your skin turns green and stays so" : LINES[id]!,
  ]);
  const voice = (id: string) => on("voice").find((clip) => clip.name === id)!;
  const end = clipEnd(shots.at(-1)!);
  const file = session.library.find(({ id }) => id === music)!;
  const ops: Op[] = [
    { type: "clip.trim", clipId: voice("cut").id, edge: "end", toMs: voice("cut").startMs + 900 },
    { type: "clip.update", clipId: voice("quiet").id, patch: { gainDb: -20 } },
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(file)) },
  ].map((op) => ({ ripple: "none", ...op }) as Op);
  await session.edit("Break it", ops);
  const track = session.doc.tracks.find(({ role }) => role === "music")!;
  const clip = { type: "audio", id: "clip_music1", assetId: music, inMs: 0, gainDb: -30 };
  await session.edit("Music", [
    {
      ...{ type: "clip.add", trackId: track.id, ripple: "none" },
      clip: { ...clip, startMs: 0, durationMs: end + 2000 },
    } as unknown as Op,
  ]);

  const seen = await run("film_check");
  expect(seen.images).toHaveLength(1);
  const answers = ids.map((id) => right(id, id === "good" ? { reads: "₹599" } : {}));
  const other = { same_figures: false, wrong: "The jar is round here and square before." };
  answers[ids.indexOf("last")] = right("last", other);
  const { text } = await run("film_check", { shots: answers });
  const wrong = shotsIn(listIn(text, "Wrong:"));
  const about = (what: RegExp) => wrong.filter((line) => what.test(line));
  expect(about(/picture is empty.* shot black /)).toHaveLength(1);
  // After the last shot, the music goes on over nothing.
  expect(about(/picture is empty.*No shot is there/)).toHaveLength(1);
  expect(about(/go on for 2s after the last picture/)).toHaveLength(1);
  expect(about(/stands still/)).toHaveLength(1);
  expect(about(/Shot price says ₹449, and the user wrote ₹499/)).toHaveLength(1);
  expect(about(/Shot good says ₹599/)).toHaveLength(1);
  expect(about(/Shot name spells "HEMOCYNAIN".*"Hemocyanin"/i)).toHaveLength(1);
  expect(about(/line of shot said .*turns green/)).toHaveLength(1);
  expect(about(/voice of shot cut is cut off/)).toHaveLength(1);
  // What code can repair alone is not left to the model.
  expect(listIn(text, "The sound was repaired")).toMatch(/voice in shot quiet is \d+ dB quieter/);
  expect(about(/shot last, a figure looks different.*square before/)).toHaveLength(1);
  expect(wrong).toHaveLength(10);
});

const SILENT = [
  { id: "one", line: "An octopus has three hearts.", page: GOOD },
  { id: "two", line: "Two of them feed the gills all day.", page: GOOD },
  { id: "three", line: "The third one stops as soon as it swims.", page: GOOD },
  { id: "four", line: "So it would rather crawl than swim.", page: GOOD },
];

test("captions that are late or gone, an empty shot, and one that is still the old one are found", async () => {
  const { film, run, on, session } = await message(await newProject());
  await film(
    SILENT.map((shot) => (shot.id === "four" ? { ...shot, page: '<i class="navy"></i>' } : shot)),
  );
  const [one, two, three] = on("main") as [Clip, Clip, Clip];
  const captionsIn = (shot: Clip) =>
    on("captions").filter((c) => c.startMs >= shot.startMs && c.startMs < clipEnd(shot));
  const late = captionsIn(two).flatMap((clip) =>
    clip.type === "caption" ? [{ ...clip, words: clip.words }] : [],
  );
  const words = (clip: (typeof late)[number]) =>
    clip.words.map((w) => ({ ...w, startMs: w.startMs + 900, endMs: w.endMs + 900 }));
  await session.edit("Break it", [
    { type: "clip.remove", clipIds: captionsIn(one).map(({ id }) => id), ripple: "none" },
    ...late.map(
      (clip) => ({ type: "clip.update", clipId: clip.id, patch: { words: words(clip) } }) as Op,
    ),
  ]);
  await run("film_write", { shots: [{ id: "three", page: `${GOOD}<b></b>` }] });
  const { text } = await run("film_check");
  const wrong = shotsIn(listIn(text, "Measured, and wrong:"));
  expect(wrong).toEqual([
    expect.stringMatching(/captions of shot one leave out or change 5 of 5 words/),
    expect.stringMatching(/captions of shot two come 0\.\d+s too late/),
    expect.stringMatching(/Shot three was changed, and the film still has the old one/),
    expect.stringMatching(/picture is empty.* shot four /),
  ]);
  expect(wrong[2]).toContain(`${sec(three.startMs)}s`);
});

test("what fails goes back to its shot twice, and then the user is told", async () => {
  const { film, run, session } = await message(await newProject());
  await film(SILENT);
  await run("film_check");
  await expect(run("film_check")).rejects.toThrow("Missing: one, two, three, four");
  const bad = right("two", { captions_clear: false, wrong: "The captions lie on its eye" });
  const all = SILENT.map(({ id }) => (id === "two" ? bad : right(id)));
  const first = await run("film_check", { shots: all });
  expect(first.text).toContain("In shot two, the captions lie on something that has to be seen");
  expect(first.said).toBe("Watched the film: 1 thing to repair");
  expect(await stillWrong(session, NEVER)).toMatch(/^This film is not right yet\. At 0:0\d/);
  for (const round of [1, 2]) {
    await film([{ ...SILENT[1]!, page: `${GOOD}<b>${"!".repeat(round)}</b>` }]);
    const again = await run("film_check");
    // Only what is new needs an answer.
    expect(again.text).toContain("with your answer for: two.");
    const { text } = await run("film_check", { shots: [bad] });
    expect(text).toContain(round === 1 ? "there is no more repair" : "This was the last look");
  }
  await film([{ ...SILENT[1]!, page: `${GOOD}<b>?</b>` }]);
  await expect(run("film_check")).rejects.toThrow("watched 3 times, which is enough");
  expect(await stillWrong(session, NEVER)).toMatch(
    /lie on its eye\. To try once more, say: shot two again\.$/,
  );
});

const NOISY = ["rain", "night", "traffic"];
test("a film that only hums and rains is repaired without asking, and good music stays", async () => {
  const { film, run, on, session } = await message(await newProject());
  await film(SILENT);
  await run("library_sound", { sound: "open-question" });
  await run("library_sound", { sound: "rain", at: 3, seconds: 4 });
  const first = await run("film_check");
  const done = listIn(first.text, "The sound was repaired");
  expect(done).toMatch(/"Open question" is one long hum.* It is taken out/);
  expect(done).toMatch(
    /"Rain" is heard as noise, and there is nothing else to hear\. It is taken out/,
  );
  expect([...on("music"), ...on("sfx")]).toEqual([]);
  expect(first.text).toContain("The film has no sound at all.");
  const { text } = await run("film_check", { shots: SILENT.map(({ id }) => right(id)) });
  expect(text).toContain("It is taken out");

  await run("library_sound", { sound: "easy-stroll" });
  // With the volumes that the app gives them, short effects are never too loud.
  const short = CHOSEN_SOUNDS.filter(({ kind, id }) => kind === "effect" && !NOISY.includes(id));
  expect(short.length).toBeGreaterThan(8);
  for (const { id } of short) await run("library_sound", { sound: id, at: 2 });
  await run("library_sound", { sound: "rain", at: 3, seconds: 4 });
  const again = await run("film_check");
  const rain = on("sfx").find(({ name }) => name === "Rain")!;
  expect(listIn(again.text, "The sound was repaired")).toMatch(/"Rain" .*changed by -\d+ dB/);
  expect(rain).toMatchObject({ fadeInMs: 800, fadeOutMs: 800 });
  expect(again.text).not.toMatch(/Easy stroll|louder than|Wrong:/);
  expect(on("music")).not.toEqual([]);
  expect(await stillWrong(session, NEVER)).toBe("");
});

test("a film that is right passes, and the user hears nothing more", async () => {
  const { film, run, session } = await message(await newProject());
  await film(SILENT);
  await run("film_check");
  const { text } = await run("film_check", { shots: SILENT.map(({ id }) => right(id)) });
  expect(text).not.toContain("Wrong:");
  expect(text).toContain("you may say that the film is ready");
  expect(await stillWrong(session, NEVER)).toBe("");
});

test("an answer that calls a film ready before anybody watched it is not shown", async () => {
  const projectId = await newProject();
  const chat = (await ana("POST", "/api/chats", { projectId })).body;
  const plan = [
    { tool: "film_write", input: { shots: SILENT.slice(0, 2) } },
    ...[{ tool: "film_look" }, { tool: "film_render" }, { say: "Your film is ready!" }],
  ];
  await ana("POST", `/api/chats/${chat.id}/messages`, {
    text: `Do this: PLAN${JSON.stringify(plan)}`,
    model: "local/claude-code/opus",
  });
  const answer = await until(async () => {
    const last = (await ana("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
    return !["queued", "running"].includes(last.status) && last;
  }, 60_000);
  expect(answer).toMatchObject({ status: "done", error: null });
  const names = answer.parts.map((p: { name?: string }) => p.name).filter(Boolean);
  expect(names).toEqual(["film_write", "film_look", "film_render", "film_check"]);
  const said = answer.parts.map((p: { text?: string }) => p.text ?? "").join(" ");
  expect(said).not.toContain("ready!");
  // It watched and did not answer for the pictures, so nobody vouches for them.
  expect(said).toContain("I have not looked at the finished pictures of this film");
});

test("what is heard is compared by its words, not by how they are written", () => {
  const line = "It costs ₹499, and it lasts three weeks. You’re early!";
  expect(heardAs(line, "It cost 499 rupees and it lasts 3 weeks. You are early.").isWrong).toBe(
    false,
  );
  expect(heardAs(line, "It costs 499 rupees.").isWrong).toBe(true);
  expect(heardAs(line, "").isWrong).toBe(true);
  expect(heardAs("Its blood is blue.", "Its blood is blue. Is blue blood is blue.").isWrong).toBe(
    true,
  );
  expect(heardAs("They hide.", "They hide.").isWrong).toBe(false);
});

test("the text of a page is what stands in it, without its styles and names of things", () => {
  const page = `<style>.big{left:120px}</style><div class="big">Only <b>₹499</b></div>
<script>film.at("beats"); pen.fillText("Blue Blood", 1, 2); x = \`₹\${n}\`;</script>`;
  expect(textIn(page).replace(/\s+/g, " ")).toBe("Only ₹499 Blue Blood");
});
