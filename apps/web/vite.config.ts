import { writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, gzip } from "node:zlib";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const api = process.env.API_URL ?? "http://localhost:8787";

export default defineConfig({
  plugins: [react(), tailwind(), openPagesEarly(), compressOnce()],
  build: { manifest: true },
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    proxy: { "/api": api, "/s/": api, "/mcp": api, "/docs": api, "/film-files/": api },
    // As in the built app: a film that is played before it is filmed must not leave for another address.
    headers: { "content-security-policy": "frame-src 'self'" },
  },
});

/** The page that opens at an address, which is loaded beside the app instead of after it. */
const PAGES = {
  "^/$": "/pages/projects.tsx",
  "^/project/": "/pages/editor.tsx",
  "^/(forgot-password|new-password|confirm-email)$": "/pages/account-email.tsx",
};

function openPagesEarly(): Plugin {
  return {
    name: "open-pages-early",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, { bundle = {} }) {
        const chunks = Object.values(bundle).filter((file) => file.type === "chunk");
        const pages = Object.entries(PAGES).map(([address, source]) => {
          const page = chunks.find((chunk) => chunk.facadeModuleId?.endsWith(source));
          if (!page) throw new Error(`The build has no file of its own for ${source}.`);
          const files = [
            page.fileName,
            ...page.imports.filter((name) => !chunks.some((c) => c.isEntry && c.fileName === name)),
            ...(page.viteMetadata?.importedCss ?? []),
          ];
          return [address, files.map((name) => `/${name}`)];
        });
        const script = `for (const [address, files] of ${JSON.stringify(pages)})
  if (RegExp(address).test(location.pathname))
    for (const href of files) {
      const kind = href.endsWith(".css") ? { rel: "preload", as: "style" } : { rel: "modulepreload" };
      document.head.append(Object.assign(document.createElement("link"), { ...kind, crossOrigin: "", href }));
    }`;
        return [{ tag: "script", children: script, injectTo: "head" }];
      },
    },
  };
}

/** Writes a small copy of each text file, so that the server never compresses while someone waits. */
function compressOnce(): Plugin {
  const smaller = { br: promisify(brotliCompress), gz: promisify(gzip) };
  return {
    name: "compress-once",
    apply: "build",
    async writeBundle({ dir }, bundle) {
      const texts = Object.keys(bundle).filter((name) => /\.(js|css|html|svg)$/.test(name));
      await Promise.all(
        texts.map(async (name) => {
          const path = join(dir!, name);
          const text = await readFile(path);
          for (const [ending, compress] of Object.entries(smaller)) {
            writeFileSync(`${path}.${ending}`, await compress(text));
          }
        }),
      );
    },
  };
}
