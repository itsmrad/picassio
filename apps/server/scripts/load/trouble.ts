// What happens when something breaks? LOAD_DATABASE_URL=... node apps/server/scripts/load/trouble.ts outage
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  heading,
  heapOf,
  type Lab,
  listen,
  machineLoad,
  makeMedia,
  makePicture,
  makeProject,
  openLab,
  type Person,
  percentile,
  Refused,
  randomEdit,
  row,
  signUp,
  upload,
  usageOf,
} from "./server.ts";

const seconds = (since: number) => ((performance.now() - since) / 1000).toFixed(1);

/** Repeats a request the way the editor does, until the server takes it. */
async function insist<T>(work: () => Promise<T>, answers: string[] = []) {
  for (let wait = 500; ; wait = Math.min(wait * 2, 10_000)) {
    try {
      return await work();
    } catch (error) {
      const status = error instanceof Refused ? error.status : 0;
      if (status && status < 429) throw error;
      answers.push(status ? `${status}` : "no answer");
      await sleep(wait);
    }
  }
}

async function until<T>(check: () => Promise<T>, what: string, ms: number) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const found = await check();
    if (found) return found;
    await sleep(100);
  }
  throw new Error(`Waited too long until ${what}.`);
}

const ready = (person: Person, assetId: string, ms: number) =>
  until(
    async () => {
      const asset = await person.json("GET", `/api/assets/${assetId}`);
      if (asset.status === "failed") throw new Error(asset.error);
      return asset.status === "ready" && asset;
    },
    `${assetId} is ready`,
    ms,
  );

const count = (list: string[]) =>
  [...new Set(list)].map((one) => `${list.filter((o) => o === one).length} × ${one}`).join(", ");

const scenes = {
  /**
   * A day of editing in minutes. Memory that is still held after cleaning up must not grow.
   * Small projects, because what could leak is there for each edit, not for each clip.
   */
  async leak(lab: Lab, edits = "100000") {
    const [web, worker] = [await lab.start("web"), await lab.start("worker")];
    const people = await Promise.all(Array.from({ length: 16 }, (_, i) => signUp(i)));
    const crowd = await Promise.all(
      people.map(async (person) => ({ person, projectId: await makeProject(person, 30) })),
    );
    for (const { person, projectId } of crowd) await listen(person, projectId, () => {});
    const total = Number(edits);
    const begin = performance.now();
    let done = 0;
    let shown = 0;
    heading([
      "Edits",
      "Minutes",
      "Web in use MB",
      "Web MB",
      "Worker in use MB",
      "Worker MB",
      "Load",
    ]);
    const show = async () => {
      const [webHeap, workerHeap] = [await heapOf(web), await heapOf(worker)];
      const minutes = ((performance.now() - begin) / 60_000).toFixed(1);
      row([
        ...[done, minutes, webHeap, usageOf(web.pid!).memoryMb],
        ...[workerHeap, usageOf(worker.pid!).memoryMb, machineLoad()],
      ]);
    };
    await show();
    await Promise.all(
      crowd.map(async ({ person, projectId }) => {
        while (done < total) {
          await person.json("POST", `/api/projects/${projectId}/commits`, randomEdit(30));
          done++;
          if (done >= shown + total / 10) {
            shown += total / 10;
            await show();
          }
        }
      }),
    );
  },

  /** The database goes away for 30 seconds while five people edit. */
  async outage(lab: Lab) {
    const [web, worker] = [await lab.start("web"), await lab.start("worker")];
    const people = await Promise.all(Array.from({ length: 5 }, (_, i) => signUp(i)));
    const answers: string[] = [];
    const waits: number[] = [];
    /** The same one may come twice. */
    const news = new Set<string>();
    let over = false;
    let made = 0;
    let away = 0;
    let back = 0;
    let firstSaved = 0;
    const projects = await Promise.all(people.map((person) => makeProject(person)));
    let dropped = 0;
    const streams = await Promise.all(
      people.map((person, i) =>
        listen(
          person,
          projects[i]!,
          (type, data) => {
            if (type !== "project.revision") return;
            const { label, revision } = JSON.parse(data);
            if (label === "Move clip") news.add(`${i} ${revision}`);
          },
          () => dropped++,
        ),
      ),
    );
    const work = people.map(async (person, i) => {
      while (!over) {
        const edit = randomEdit();
        const since = performance.now();
        await insist(async () => {
          const asked = performance.now();
          try {
            await person.json("POST", `/api/projects/${projects[i]}/commits`, edit);
          } finally {
            if (away) waits.push(performance.now() - asked);
          }
        }, answers);
        made++;
        if (back && since < back) firstSaved ||= performance.now();
        await sleep(500);
      }
    });
    await sleep(3000);
    lab.wire!.cut();
    away = performance.now();
    await sleep(5000);
    const uploads = insist(() => upload(people[0]!, makePicture(), "Dot.png", "image/png"), []);
    const readyDuring = (await fetch(`${people[0]!.origin}/api/ready`)).status;
    await sleep(30_000 - (performance.now() - away));
    lab.wire!.mend();
    back = performance.now();
    const picture = await uploads;
    await ready(people[0]!, picture, 60_000);
    console.log(`A picture sent during the outage was ready ${seconds(back)} s after it.`);
    over = true;
    await Promise.all(work);
    // Someone whose stream ended waits 3 seconds before connecting again.
    await sleep(5000);
    const { rows } = await lab.sql.query(
      "select count(*)::int n, count(distinct commit_id)::int once from revisions where label = 'Move clip'",
    );
    console.log(
      `Edits made ${made}, saved ${rows[0].n}, saved once ${rows[0].once}, told ${news.size}.`,
    );
    console.log(`Refused attempts: ${count(answers)}. Slowest answer ${percentile(waits, 1)} ms.`);
    console.log(`First edit saved ${((firstSaved - back) / 1000).toFixed(1)} s after the return.`);
    console.log(
      `/api/ready answered ${readyDuring} during it. Times an event stream had to connect again: ${dropped}.`,
    );
    for (const stop of streams) stop();
    console.log(`Still running: web ${web.exitCode === null}, worker ${worker.exitCode === null}.`);
  },

  /**
   * Three web processes and one worker on one database. Everyone has their project open in two tabs
   * at two processes and edits in both, listens at a third, and sends a picture whose parts go to
   * all of them. In the middle one process is killed, and it starts again 10 seconds later.
   */
  async several(lab: Lab, size = "50") {
    const starting = performance.now();
    const [, killed] = await Promise.all([
      ...[0, 1, 2].map((nth) => lab.start("web", nth)),
      lab.start("worker"),
    ]);
    console.log(`All four started together in ${seconds(starting)} s.`);
    const crowd: { person: Person; projectId: string }[] = [];
    while (crowd.length < Number(size)) {
      const some = Array.from(
        { length: Math.min(10, Number(size) - crowd.length) },
        async (_, i) => {
          const person = await signUp(crowd.length + i);
          return { person, projectId: await makeProject(person) };
        },
      );
      crowd.push(...(await Promise.all(some)));
    }

    type Edit = ReturnType<typeof randomEdit>;
    const made = new Map<string, Edit>();
    /** When it was made, how long until it was saved, and until the third process told of it. */
    const saves: { due: number; ms: number }[] = [];
    const news: { due: number; ms: number }[] = [];
    const dueOf = new Map<string, number>();
    const told = new Set<string>();
    const readyTold = new Set<string>();
    const pictures: string[] = [];
    const answers: string[] = [];
    let dropped = 0;
    let over = false;
    const picture = makePicture();

    /** Goes on to the next process when one gives no answer, as something that spreads the load does. */
    const spread = (person: Person, first: number, everyTime = false) => {
      let nth = first;
      const call: Person["call"] = async (...request) => {
        if (everyTime) nth++;
        try {
          return await person.through(nth % 3).call(...request);
        } catch (error) {
          if (!(error instanceof Refused)) nth++;
          throw error;
        }
      };
      const json: Person["json"] = async (...request) => (await call(...request)).json();
      return { call, json };
    };

    const streams = await Promise.all(
      crowd.map(({ person, projectId }, i) =>
        listen(
          spread(person, i + 2),
          projectId,
          (type, data) => {
            const event = JSON.parse(data);
            if (type === "asset" && event.status === "ready") readyTold.add(event.id);
            const due = dueOf.get(event.label);
            if (type !== "project.revision" || !due || told.has(event.label)) return;
            told.add(event.label);
            news.push({ due, ms: performance.now() - due });
          },
          () => dropped++,
        ),
      ),
    );

    const begin = performance.now();
    const tab = async (person: Person, projectId: string, first: number) => {
      const line = spread(person, first);
      const start = begin + Math.random() * 1000;
      for (let n = 0; ; n++) {
        const due = start + n * 1000;
        await sleep(Math.max(0, due - performance.now()));
        if (over) return;
        const edit = randomEdit();
        edit.label = edit.commitId;
        dueOf.set(edit.commitId, due);
        const path = `/api/projects/${projectId}/commits`;
        await insist(() => line.json("POST", path, edit), answers);
        saves.push({ due, ms: performance.now() - due });
        made.set(edit.commitId, edit);
      }
    };
    const work = crowd.flatMap(({ person, projectId }, i) => [
      tab(person, projectId, i),
      tab(person, projectId, i + 1),
      sleep(Math.random() * 25_000).then(async () => {
        const line = spread(person, i, true);
        pictures.push(await insist(() => upload(line, picture, "Dot.png", "image/png"), answers));
      }),
    ]);

    await sleep(15_000);
    killed!.kill("SIGKILL");
    const at = performance.now();
    await sleep(10_000);
    await lab.start("web", 1);
    const back = performance.now();
    await sleep(15_000);
    over = true;
    await Promise.all(work);
    // Someone whose stream ended waits 3 seconds before connecting again, maybe twice.
    await sleep(8000);

    heading(["When", "Edits", "Edit p50", "Edit p95", "Slowest", "News p95", "Slowest news"]);
    for (const [when, from, to] of [
      ["Before", 0, at - 1000],
      ["Killed", at - 1000, back],
      ["Back again", back, Number.POSITIVE_INFINITY],
    ] as const) {
      const within = (list: typeof saves) =>
        list.filter(({ due }) => due >= from && due < to).map(({ ms }) => ms);
      const [save, tell] = [within(saves), within(news)];
      row([
        ...[when, save.length, percentile(save, 0.5), percentile(save, 0.95), percentile(save, 1)],
        ...[percentile(tell, 0.95), percentile(tell, 1)],
      ]);
    }
    console.log(
      `\nAttempts without success: ${count(answers) || "none"}. Streams that dropped: ${dropped}.`,
    );

    const { rows: saved } = await lab.sql.query<{ project_id: string; commit_id: string }>(
      "select project_id, commit_id from revisions where label = commit_id order by project_id, revision",
    );
    const ids = new Set(saved.map((one) => one.commit_id));
    const missing = [...made.keys()].filter((id) => !ids.has(id)).length;
    const untold = saved.filter((one) => !told.has(one.commit_id)).length;
    console.log(
      `Edits made ${made.size}, saved ${saved.length}, saved once ${ids.size}, lost ${missing}, never told ${untold}.`,
    );

    // The last edit of each clip must be what every process shows, also the one that came back.
    let wrong = 0;
    let different = 0;
    for (const { person, projectId } of crowd) {
      const path = `/api/projects/${projectId}`;
      const [first, ...others] = await Promise.all(
        [0, 1, 2].map((nth) => person.through(nth).json("GET", path)),
      );
      const text = JSON.stringify([first.revision, first.doc]);
      different += others.filter((o) => JSON.stringify([o.revision, o.doc]) !== text).length;
      const last = new Map<string, object>();
      for (const one of saved) {
        if (one.project_id !== projectId) continue;
        const { clipId, patch } = made.get(one.commit_id)!.ops[0]!;
        last.set(clipId, patch.transform);
      }
      type Clip = { id: string; transform: Record<string, unknown> };
      const clips = first.doc.tracks.flatMap((track: { clips: Clip[] }) => track.clips) as Clip[];
      for (const { id, transform } of clips) {
        const wanted = Object.entries(last.get(id) ?? {});
        if (wanted.some(([key, value]) => transform[key] !== value)) wrong++;
      }
    }
    console.log(
      `Projects ${crowd.length}, shown differently by a process ${different}, clips without their last edit ${wrong}.`,
    );

    const { rows: jobs } = await lab.sql.query(
      "select status, attempts, count(*)::int n from jobs group by 1, 2 order by 1, 2",
    );
    const states = await Promise.all(
      pictures.map(async (id) => {
        const { rows } = await lab.sql.query("select status from assets where id = $1", [id]);
        return `${rows[0].status}${readyTold.has(id) ? "" : ", never told"}`;
      }),
    );
    console.log(`Pictures: ${count(states)}.`);
    console.log(
      `Jobs: ${jobs.map((j) => `${j.n} ${j.status} at attempt ${j.attempts}`).join(", ")}.`,
    );
    const { rows: open } = await lab.sql.query(
      "select count(*)::int n from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()",
    );
    console.log(`Database connections: ${open[0].n}.`);
    for (const stop of streams) stop();
  },

  /** The worker is killed while it imports a video, and another one starts. */
  async killed(lab: Lab) {
    // Before the server starts, because this script answers nothing meanwhile.
    const video = makeMedia("testsrc2=s=1920x1080:r=30:d=60", [
      ...["-c:v", "libx264", "-preset", "ultrafast", "-f", "mp4", "-movflags", "+faststart"],
    ]);
    await lab.start("web");
    const worker = await lab.start("worker");
    const person = await signUp(0);
    const assetId = await upload(person, video, "Minute.mp4", "video/mp4");
    const running = async () =>
      (await lab.sql.query("select 1 from jobs where status = 'running'")).rowCount;
    await until(running, "the import has begun", 20_000);
    await sleep(1500);
    worker.kill("SIGKILL");
    const killed = performance.now();
    console.log(`Killed with ${(await running()) ? "the import under way" : "nothing under way"}.`);
    await sleep(1000);
    await lab.start("worker");
    await until(
      async () => (await lab.sql.query("select 1 from jobs where attempts > 1")).rowCount,
      "the new worker takes over",
      90_000,
    );
    console.log(`Taken over after ${seconds(killed)} s.`);
    await until(
      async () => (await lab.sql.query("select 1 from jobs where status = 'succeeded'")).rowCount,
      "the import has finished",
      120_000,
    );
    const asset = await person.json("GET", `/api/assets/${assetId}`);
    console.log(`Finished after ${seconds(killed)} s: ${asset.status}, ${asset.files.join(", ")}.`);
  },

  /** The disk is full. Needs LOAD_DATA_DIR on a disk of 64 MB made for this. */
  async disk(lab: Lab) {
    await lab.start("web");
    await lab.start("worker");
    const person = await signUp(0);
    const projectId = await makeProject(person);
    const filler = join(lab.dataDir, "filler");
    const noise = makePicture();
    const { asset } = await person.json("POST", "/api/assets", {
      ...{ name: "Dot.png", mime: "image/png", sizeBytes: noise.length },
    });
    const fill = () => {
      try {
        writeFileSync(filler, new Uint8Array(100 * 1024 ** 2));
      } catch (error) {
        console.log(`The disk is full: ${(error as NodeJS.ErrnoException).code}.`);
      }
    };
    fill();
    const put = `/api/assets/${asset.id}/upload?offset=0`;
    const refused = await person.json("PUT", put, noise).catch((error) => error);
    console.log(`Upload: ${refused.status} ${refused.message ?? JSON.stringify(refused)}`);
    await person.json("POST", `/api/projects/${projectId}/commits`, randomEdit());
    console.log("An edit is still saved.");
    rmSync(filler);
    const { received } = await person.json("GET", `/api/assets/${asset.id}/upload`);
    const rest = noise.subarray(received);
    await person.json("PUT", `/api/assets/${asset.id}/upload?offset=${received}`, rest);
    await person.json("POST", `/api/assets/${asset.id}/upload/finish`);
    await ready(person, asset.id, 30_000);
    console.log(`With room again, it went on from byte ${received} and is ready.`);
  },

  /** 500 files of one person, then one of another. */
  async queue(lab: Lab, files = "500") {
    await lab.start("web");
    const [busy, other] = [await signUp(0), await signUp(1)];
    const picture = makePicture();
    for (let sent = 0; sent < Number(files); sent += 20) {
      await Promise.all(
        Array.from({ length: 20 }, () => upload(busy, picture, "Dot.png", "image/png")),
      );
    }
    const assetId = await upload(other, picture, "Mine.png", "image/png");
    const begin = performance.now();
    await lab.start("worker");
    await ready(other, assetId, 580_000);
    const { rows } = await lab.sql.query(
      "select count(*)::int n from jobs where owner_id = $1 and status = 'succeeded'",
      [busy.id],
    );
    console.log(
      `The other person waited ${seconds(begin)} s, behind ${rows[0].n} of ${files} files.`,
    );
  },
};

const [name = "", ...rest] = process.argv.slice(2);
const scene = scenes[name as keyof typeof scenes];
if (!scene) throw new Error(`Choose one of: ${Object.keys(scenes).join(", ")}.`);
const dataDir = name === "disk" ? process.env.LOAD_DATA_DIR : undefined;
if (name === "disk" && !dataDir) throw new Error("Set LOAD_DATA_DIR to a small disk.");
const lab = await openLab({ proxy: name === "outage", dataDir });
try {
  console.log(`\n${name}. Machine load ${machineLoad()}.\n`);
  await scene(lab, ...(rest as [string]));
  console.log(`\nMachine load ${machineLoad()}.`);
} finally {
  await lab.close();
}
