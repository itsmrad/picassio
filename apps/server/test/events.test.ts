import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { type Database, openDatabase } from "../src/db/client.ts";
import { events as rows } from "../src/db/schema.ts";
import { Events } from "../src/events.ts";
import { testServer, until } from "./helpers.ts";

type Person = Awaited<ReturnType<typeof server.signUp>>;
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Person;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
});
afterAll(() => server.close());

async function listen(person: Person, lastEventId?: number) {
  const response = await server.app.request("/api/events", {
    headers: {
      cookie: person.cookie,
      ...(lastEventId !== undefined && { "last-event-id": String(lastEventId) }),
    },
  });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let seen = "";
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      seen += value;
    }
  })().catch(() => {});
  return { text: () => seen, stop: () => reader.cancel() };
}
const publish = (type: string, person = ana, projectId: string | null = null) =>
  server.services.events.publish({ ownerId: person.userId, projectId, type, data: {} });

test("a browser that missed thousands of events gets them all", async () => {
  const { events, database } = server.services;
  const last = await events.latestId(ana.userId);
  await database.db.insert(rows).values(
    Array.from({ length: 1500 }, (_, n) => ({
      ownerId: ana.userId,
      projectId: null,
      type: "many",
      data: { n },
    })),
  );
  const stream = await listen(ana, last);
  await until(async () => stream.text().includes('"n":1499,'));
  await stream.stop();
});

test("a new account misses nothing when its first connection is lost", async () => {
  const bob = await server.signUp("bob");
  const first = await listen(bob);
  await until(async () => first.text().includes("id: 0\n"));
  await first.stop();
  let sent = false;
  const stop = server.services.events.subscribe((event) => {
    if (event.type === "news") sent = true;
  });
  await publish("news", bob);
  await until(async () => sent);
  stop();
  const second = await listen(bob, 0);
  await until(async () => second.text().includes("event: news"));
  await second.stop();
});

test("a stream without a project repeats only account events", async () => {
  const last = await server.services.events.latestId(ana.userId);
  const { body } = await ana("POST", "/api/projects", { name: "Trip" });
  await publish("inside", ana, body.id);
  await publish("account");
  const stream = await listen(ana, last);
  await until(async () => stream.text().includes("event: account"));
  await stream.stop();
  expect(stream.text()).not.toContain("event: inside");
});

test("lets go of a browser that stopped reading, which then catches up", async () => {
  const { events, database } = server.services;
  const inside = events as unknown as {
    listeners: Set<unknown>;
    deliver(event: unknown): void;
  };
  const before = inside.listeners.size;
  const response = await server.app.request("/api/events", { headers: { cookie: ana.cookie } });
  await until(async () => inside.listeners.size === before + 1);
  const added = await database.db
    .insert(rows)
    .values(
      Array.from({ length: 3000 }, (_, n) => ({
        ownerId: ana.userId,
        projectId: null,
        type: "flood",
        data: { n },
      })),
    )
    .returning();
  for (const event of added) inside.deliver(event);
  expect(inside.listeners.size).toBe(before);
  // Reading again gives what was already on its way, and then the end.
  const text = await response.text();
  const last = Number(
    text
      .match(/id: (\d+)/g)!
      .at(-1)!
      .slice(4),
  );
  expect(last).toBeLessThan(added.at(-1)!.id);
  const again = await listen(ana, last);
  await until(async () => again.text().includes('"n":2999,'));
  await again.stop();
});

test("a stream that fails to start leaves no listener behind, and prints nothing past the log", async () => {
  const { events } = server.services;
  const { listeners } = events as unknown as { listeners: Set<unknown> };
  const before = listeners.size;
  // Not filtered like the log, and a failed query holds the person's session.
  const printed = vi.spyOn(console, "error");
  vi.spyOn(events, "latestId").mockImplementationOnce(async () => {
    expect(listeners.size).toBe(before + 1);
    throw new Error("The database is away.");
  });
  await listen(ana);
  await until(async () => listeners.size === before);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(printed).not.toHaveBeenCalled();
  printed.mockRestore();
});

test("passes events on in order, and survives a failed read", async () => {
  const { database } = server.services;
  let receive: (payload: string) => void = () => {};
  const read = vi.fn((run: () => unknown) => run());
  // The real database, with reads that can be slow or fail.
  const db = new Proxy(database.db, {
    get: (target, key) =>
      key === "select" ? () => read(() => target.select()) : Reflect.get(target, key),
  });
  const own: Database = {
    ...database,
    db,
    listen: async (_, onMessage) => {
      receive = onMessage;
    },
  };
  const events = new Events(own);
  events.latestId = (ownerId) => server.services.events.latestId(ownerId);
  await events.start();
  const got: string[] = [];
  events.subscribe((event) => got.push(event.type));
  const add = async (type: string) => {
    const values = { ownerId: ana.userId, projectId: null, type, data: {} };
    const [row] = await database.db.insert(rows).values(values).returning({ id: rows.id });
    return JSON.stringify({ id: row!.id });
  };

  const [slow, quick, lost] = [await add("slow"), await add("quick"), await add("lost")];
  const answers = [100, 0].map((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const where = (wait: Promise<unknown>, payload: string) => () => ({
    from: () => ({
      where: async () => {
        await wait;
        const { id } = JSON.parse(payload);
        return database.db.query.events.findMany({ where: (e, { eq }) => eq(e.id, id) });
      },
    }),
  });
  read.mockImplementationOnce(where(answers[0]!, slow));
  read.mockImplementationOnce(where(answers[1]!, quick));
  read.mockImplementationOnce(() => {
    throw new Error("The database is away.");
  });
  for (const payload of [slow, quick, lost]) receive(payload);
  await until(async () => got.length >= 2);
  expect(got.slice(0, 2)).toEqual(["slow", "quick"]);
  await until(async () => got.includes("lost"));
});

const url = process.env.TEST_DATABASE_URL;
test.runIf(url)(
  "reconnects calmly after an outage, and passes on what it missed",
  async () => {
    const target = new URL(url!);
    const sockets = new Set<Socket>();
    let up = true;
    let attempts = 0;
    const proxy = createServer((client) => {
      attempts++;
      if (!up) return client.destroy();
      const upstream = connect(Number(target.port), target.hostname);
      for (const [from, to] of [
        [client, upstream],
        [upstream, client],
      ] as const) {
        sockets.add(from);
        from.on("error", () => {});
        from.on("close", () => to.destroy());
        from.pipe(to);
      }
    });
    await new Promise<void>((resolve) => proxy.listen(0, resolve));
    const address = new URL(url!);
    address.host = `localhost:${(proxy.address() as AddressInfo).port}`;
    const database = await openDatabase({ url: address.href });
    const events = new Events(database);
    await events.start();
    const got: string[] = [];
    events.subscribe((event) => got.push(event.type));
    await publish("before");
    await until(async () => got.includes("before"));

    up = false;
    attempts = 0;
    for (const socket of sockets) socket.destroy();
    await publish("during");
    await new Promise((resolve) => setTimeout(resolve, 5500));
    expect(attempts).toBeLessThan(8);
    up = true;
    await until(async () => got.includes("during"));
    await publish("after");
    await until(async () => got.includes("after"));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(got.filter((type) => type === "after")).toHaveLength(1);
    await database.close();
    proxy.close();
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "a connection lost in the middle of a change fails that change, not the server",
  async () => {
    const { db } = server.services.database;
    const change = db.transaction(async (tx) => {
      const { rows } = (await tx.execute(sql`select pg_backend_pid() as pid`)) as unknown as {
        rows: { pid: number }[];
      };
      await db.execute(sql`select pg_terminate_backend(${rows[0]!.pid})`);
      await new Promise((resolve) => setTimeout(resolve, 200));
      await tx.execute(sql`select 1`);
    });
    await expect(change).rejects.toThrow();
    await db.execute(sql`select 1`);
  },
);

test.runIf(url)("connections lost just as a change begins do not use up the pool", async () => {
  const target = new URL(url!);
  let losing = false;
  let lost = 0;
  const proxy = createServer((client) => {
    const upstream = connect(Number(target.port), target.hostname);
    client.on("data", (data) => {
      if (!losing || !data.includes("begin")) return upstream.write(data);
      lost++;
      client.destroy();
    });
    upstream.pipe(client);
    for (const [one, other] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      one.on("error", () => {});
      one.on("close", () => other.destroy());
    }
  });
  await new Promise<void>((resolve) => proxy.listen(0, resolve));
  const address = new URL(url!);
  address.host = `localhost:${(proxy.address() as AddressInfo).port}`;
  const database = await openDatabase({ url: address.href });
  const change = () => database.db.transaction((tx) => tx.execute(sql`select 1`));

  losing = true;
  for (let n = 0; n < 12; n++) await expect(change()).rejects.toThrow();
  expect(lost).toBe(12);
  losing = false;
  await change();
  await database.close();
  proxy.close();
});
