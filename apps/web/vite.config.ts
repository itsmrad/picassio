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
    proxy: { "/api": api, "/s/": api, "/mcp": api, "/docs": api },
  },
});

const APP = "/src/app.tsx";
/**
 * What an address opens, which is loaded beside the entry instead of after it. The first that fits
 * counts. `new` and `known` say whether somebody was signed in here: see lib/signed-in-here.ts.
 */
const PAGES = {
  "^new /$": ["/landing/landing-page.tsx"],
  "^known /$": [APP, "/pages/projects.tsx"],
  " /project/": [APP, "/pages/editor.tsx"],
  " /(forgot-password|new-password|confirm-email)$": ["/pages/account-email.tsx"],
  "": [APP],
};

function openPagesEarly(): Plugin {
  return {
    name: "open-pages-early",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, { bundle = {} }) {
        const chunks = Object.values(bundle).filter((file) => file.type === "chunk");
        /** The chunk and all it imports, without what `seen` has. */
        const needs = (name: string, seen: Set<string>): string[] => {
          const chunk = chunks.find((c) => c.fileName === name);
          if (!chunk || seen.has(name)) return [];
          seen.add(name);
          const css = [...(chunk.viteMetadata?.importedCss ?? [])];
          return [name, ...css, ...chunk.imports.flatMap((other) => needs(other, seen))];
        };
        const pages = Object.entries(PAGES).map(([address, sources]) => {
          const seen = new Set<string>();
          // The page itself names these.
          for (const { isEntry, fileName } of chunks) if (isEntry) needs(fileName, seen);
          const files = sources.flatMap((source) => {
            const page = chunks.find((chunk) => chunk.facadeModuleId?.endsWith(source));
            if (!page) throw new Error(`The build has no file of its own for ${source}.`);
            return needs(page.fileName, seen);
          });
          return [address, [...new Set(files)].map((name) => `/${name}`)];
        });
        const script = `const who = localStorage.getItem("picassio.signed-in") ? "known" : "new";
  const [, files] = ${JSON.stringify(pages)}.find(([address]) => RegExp(address).test(who + " " + location.pathname));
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
