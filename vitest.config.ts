import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    // Starting embedded Postgres takes long on a busy machine.
    hookTimeout: 60_000,
    testTimeout: 20_000,
  },
});
