import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { test as base, expect } from "@playwright/test";

export * from "@playwright/test";

/** Fails a test when the page wanted something that its Content-Security-Policy does not allow. */
export const test = base.extend<{ policyHolds: undefined }>({
  policyHolds: [
    async ({ context }, use, info) => {
      const refused: string[] = [];
      context.on("console", (message) => {
        if (message.text().includes("Content Security Policy")) refused.push(message.text());
      });
      await use(undefined);
      if (info.status !== info.expectedStatus)
        try {
          const out = execSync(
            `pactl list sink-inputs; pactl list sinks | head -30; for p in $(pgrep -f firefox); do echo "== $p $(ps -o etimes=,args= -p $p | cut -c1-260)"; sudo gdb -p $p -batch -ex 'thread apply all bt 22' 2>/dev/null | grep -E '^(Thread|#)' | cut -c1-220; done`,
            { encoding: "utf8", timeout: 100_000, maxBuffer: 1e8, shell: "/bin/bash" },
          );
          writeFileSync(`/tmp/out/freeze-${info.testId}-${info.repeatEachIndex}.txt`, out);
        } catch (error) {
          console.log("no stacks", String(error).slice(0, 300));
        }
      expect(refused).toEqual([]);
    },
    { auto: true },
  ],
});
