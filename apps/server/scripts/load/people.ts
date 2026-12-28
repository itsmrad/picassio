// How slow do answers get with more people? LOAD_DATABASE_URL=... node apps/server/scripts/load/people.ts 10 50
import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import {
  databaseSeconds,
  heading,
  type Lab,
  listen,
  machineLoad,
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

const steps = process.argv.slice(2).map(Number);
/** Web processes on the one database. People are spread over them, and hear of news from another. */
const WEBS = Number(process.env.LOAD_WEBS ?? 1);
const SECONDS = 20;
const SETTLE_MS = 3000;
const EDIT_EVERY_MS = 500;
/** What someone does now and then, and how long until the next time. */
const LOOK_EVERY_MS = 10_000;
const UPLOAD_EVERY_MS = 60_000;

type Action = "edit" | "open" | "media" | "start page" | "upload";
type Took = { action: Action; ms: number };

const picture = makePicture();
const lab = await openLab();
try {
  const webs = await Promise.all(Array.from({ length: WEBS }, (_, nth) => lab.start("web", nth)));
  const worker = await lab.start("worker");
  const people: { person: Person; projectId: string }[] = [];
  const most = Math.max(...steps);
  const first = await signUp(0);
  people.push({ person: first, projectId: await makeProject(first) });
  while (people.length < most) {
    const from = people.length;
    const some = Array.from({ length: Math.min(8, most - from) }, (_, i) => signUp(from + i));
    for (const person of await Promise.all(some)) people.push({ person, projectId: "" });
  }
  await fill(lab, people);
  // Only where Postgres was started with it.
  const counted = await lab.sql.query("create extension pg_stat_statements").then(
    () => lab.sql.query("select pg_stat_statements_reset()").then(() => true),
    () => false,
  );

  console.log(`\nWeb processes: ${WEBS}. Machine load before: ${machineLoad()}. Times in ms.\n`);
  heading([
    ...["People", "Requests/s", "p50", "p95", "p99", "Errors", "Edit p95", "Open p95"],
    ...["Media p95", "Start page p95", "Upload p95", "News p95"],
    ...["Web CPU", "Worker CPU", "Database CPU", "Web MB", "Worker MB", "Connections", "Load"],
  ]);
  for (const count of steps) {
    if (counted) await lab.sql.query("select pg_stat_statements_reset()");
    const result = await play(people.slice(0, count));
    const of = (action: Action) =>
      percentile(
        result.took.filter((t) => t.action === action).map((t) => t.ms),
        0.95,
      );
    const all = result.took.map((t) => t.ms);
    row([
      ...[count, (all.length / result.seconds).toFixed(0)],
      ...[percentile(all, 0.5), percentile(all, 0.95), percentile(all, 0.99)],
      [...result.errors].map(([what, times]) => `${times} × ${what}`).join(", ") || 0,
      ...[of("edit"), of("open"), of("media"), of("start page"), of("upload")],
      percentile(result.news, 0.95),
      ...result.cpu.map((share) => `${(share * 100).toFixed(0)}%`),
      ...[sum(webs.map((web) => usageOf(web.pid!).memoryMb)), usageOf(worker.pid!).memoryMb],
      ...[result.connections, machineLoad()],
    ]);
    if (result.lateMs > 50) console.log(`This script itself was up to ${result.lateMs} ms late.`);
  }
  if (counted) {
    const { rows } = await lab.sql.query(
      `select calls, round(mean_exec_time::numeric, 2) mean, round(max_exec_time::numeric) max,
              round(total_exec_time) total, left(regexp_replace(query, '\\s+', ' ', 'g'), 110) query
       from pg_stat_statements join pg_database d on d.oid = dbid
       where datname = current_database() order by total_exec_time desc limit 8`,
    );
    console.log(`\nSlowest queries with ${steps.at(-1)} people:\n`);
    heading(["Calls", "Mean ms", "Max ms", "Total ms", "Query"]);
    for (const q of rows) row([q.calls, q.mean, q.max, q.total, `\`${q.query}\``]);
  }

  async function play(crowd: typeof people) {
    const took: Took[] = [];
    const news: number[] = [];
    const errors = new Map<string, number>();
    const sent = new Map<string, number>();
    let measuring = false;
    const over = new AbortController();
    const { signal } = over;

    /** `since`: when the person acted. A wait behind their own earlier edit counts too. */
    const time = async <T>(action: Action, work: () => Promise<T>, since = performance.now()) => {
      try {
        const result = await work();
        if (measuring) took.push({ action, ms: performance.now() - since });
        return result;
      } catch (error) {
        const what = `${action} ${error instanceof Refused ? error.status : (error as Error).message}`;
        if (measuring) errors.set(what, (errors.get(what) ?? 0) + 1);
        return undefined;
      }
    };
    const every = async (ms: number, act: (due: number) => Promise<unknown>) => {
      // Spread out, because people do not act at the same moment.
      const begin = performance.now() + Math.random() * ms;
      for (let n = 0; ; n++) {
        const due = begin + n * ms;
        await sleep(Math.max(0, due - performance.now()), undefined, { signal }).catch(() => {});
        if (signal.aborted) return;
        await act(due);
      }
    };

    const streams: (() => void)[] = [];
    const work = crowd.map(async ({ person: { through }, projectId }, i) => {
      await sleep(Math.random() * 1500);
      const person = through(i % WEBS);
      const stream = await listen(through((i + 1) % WEBS), projectId, (type, data) => {
        if (type !== "project.revision") return;
        const { label } = JSON.parse(data) as { label: string };
        const at = sent.get(label);
        if (at && measuring) news.push(performance.now() - at);
        sent.delete(label);
      });
      streams.push(stream);
      await Promise.all([
        every(EDIT_EVERY_MS, (due) => {
          const edit = randomEdit();
          sent.set(edit.commitId, due);
          const body = { ...edit, label: edit.commitId };
          const path = `/api/projects/${projectId}/commits`;
          return time("edit", () => person.json("POST", path, body), due);
        }),
        every(LOOK_EVERY_MS, () =>
          time("open", () => person.json("GET", `/api/projects/${projectId}`)),
        ),
        every(LOOK_EVERY_MS, () =>
          time("media", () => person.json("GET", `/api/assets?projectId=${projectId}`)),
        ),
        every(LOOK_EVERY_MS, () => time("start page", () => person.json("GET", "/api/projects"))),
        every(UPLOAD_EVERY_MS, () =>
          time("upload", () => upload(person, picture, "Dot.png", "image/png")),
        ),
      ]);
    });

    await sleep(SETTLE_MS);
    const usage = () => [
      sum(webs.map((web) => usageOf(web.pid!).seconds)),
      usageOf(worker.pid!).seconds,
      databaseSeconds(lab.name),
    ];
    const delay = monitorEventLoopDelay();
    delay.enable();
    const before = usage();
    const begin = performance.now();
    measuring = true;
    await sleep((SECONDS * 1000) / 2);
    const { rows } = await lab.sql.query(
      "select count(*)::int n from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()",
    );
    await sleep((SECONDS * 1000) / 2);
    measuring = false;
    const seconds = (performance.now() - begin) / 1000;
    const cpu = usage().map((after, i) => (after - before[i]!) / seconds);
    const lateMs = Math.round(delay.percentile(99) / 1e6);
    over.abort();
    await Promise.all(work);
    for (const stop of streams) stop();
    return { took, news, errors, seconds, cpu, connections: rows[0].n, lateMs };
  }
} finally {
  await lab.close();
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

/** Everyone gets a copy of the same project, nine more on their start page, and 60 files. */
async function fill({ sql }: Lab, people: { person: Person; projectId: string }[]) {
  const source = people[0]!.projectId;
  for (const [i, one] of people.entries()) one.projectId ||= `prj_load${i}`;
  const owners = people.map((p) => p.person.id);
  const ids = people.map((p) => p.projectId);
  await sql.query(
    `insert into projects (id, owner_id, name, doc, revision, duration_ms)
     select case when n = 0 then mine.id else mine.id || '_' || n end, owner, 'Load ' || n, doc, 0, duration_ms
     from unnest($1::text[], $2::text[]) mine(id, owner), generate_series(0, 9) n, projects p
     where p.id = $3 and (n > 0 or mine.id <> $3)`,
    [ids, owners, source],
  );
  await sql.query(
    `insert into assets (id, owner_id, project_id, kind, name, status, source, mime, size_bytes, files)
     select 'ast_' || md5(mine.id || '_' || n), owner, mine.id, 'video', 'Clip ' || n || '.mp4', 'ready', 'upload',
            'video/mp4', 1000000, '{"original": "x", "proxy": "x", "thumb": "x", "strip": "x", "peaks": "x"}'
     from unnest($1::text[], $2::text[]) mine(id, owner), generate_series(1, 60) n`,
    [ids, owners],
  );
  await sql.query("analyze");
}
