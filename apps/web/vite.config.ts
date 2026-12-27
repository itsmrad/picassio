import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env.API_URL ?? "http://localhost:8787";

export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    proxy: { "/api": api, "/s/": api, "/mcp": api, "/docs": api },
  },
});
