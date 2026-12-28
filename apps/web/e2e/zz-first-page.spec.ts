import { execSync } from "node:child_process";
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
const MS = 7 * 60_000;
const run = (command: string) => {
  try {
    return execSync(command, { encoding: "utf8", timeout: 40_000, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    return String((error as any).stdout ?? error);
  }
};
for (const n of [1, 2, 3])
  test(`first page ${n}`, async ({ browser, baseURL }, info) => {
    test.setTimeout(MS + 120_000);
    let url = baseURL!;
    if (process.env.PLAIN) {
      const server = createServer((_, answer) => answer.setHeader("content-type", "text/html").end("<h1>Hi</h1>"));
      await new Promise<void>((done) => server.listen(0, done));
      url = `http://localhost:${(server.address() as any).port}`;
    }
    const until = Date.now() + MS;
    let pages = 0;
    let stalls = 0;
    while (Date.now() < until && stalls < 3) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const from = Date.now();
      pages++;
      try {
        await page.goto(url, { timeout: 8000 });
      } catch (error) {
        stalls++;
        const port = new URL(url).port;
        const out = [
          `STALL worker ${info.parallelIndex} page ${pages} from ${from} to ${Date.now()} ${String(error).slice(0, 200)}`,
          run(`ss -tnpoi | grep -A1 ':${port}'`),
          run(`awk '$1>${from - 3000}' /tmp/server.log | head -400`),
          `again in the same page: ${await page.goto(url, { timeout: 5000 }).then(() => "loads", (e) => String(e).slice(0, 80))}`,
          run(`for p in $(pgrep -f 'WebKitNetworkProcess|WPENetworkProcess'); do echo "== $p $(ps -o etimes=,args= -p $p | cut -c1-200)"; sudo gdb -p $p -batch -ex 'thread apply all bt 25' 2>/dev/null | grep -E '^(Thread|#)' | cut -c1-200; done`),
        ].join("\n");
        appendFileSync(`/tmp/out/stall-${info.parallelIndex}-${stalls}.txt`, out);
        console.log(out.slice(0, 6000));
      }
      await context.close();
    }
    console.log(`RESULT worker ${info.parallelIndex}: ${stalls} stalls in ${pages} first pages`);
    expect(pages).toBeGreaterThan(0);
  });
