import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: false,
  preview: {
    realtime: { allowedOrigins: ["http://localhost:5173", "http://localhost:8787"] },
  },
  functions: {
    share: { name: "Shared video pages", source: "./apps/server/src/share/function.ts" },
  },
  buckets: { uploads: { access: "private" } },
  // New preview branches remove themselves after a week.
  branch: (branch) => (branch.isDefault || branch.exists ? {} : { ttl: "7d" }),
});
