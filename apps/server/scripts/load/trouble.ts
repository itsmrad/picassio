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
