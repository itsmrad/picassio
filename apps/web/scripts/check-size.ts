/**
 * Fails when a page of the built app loads more than a tenth over its size in `sizes.json`.
 * After a growth you want: `npm run size --workspace @picassio/web -- --write`.
 */
import { readFileSync, statSync, writeFileSync } from "node:fs";

interface Chunk {
  file: string;
  css?: string[];
  imports?: string[];
  dynamicImports?: string[];
}
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const manifest: Record<string, Chunk> = read("../dist/.vite/manifest.json");
const agreed = new URL("sizes.json", import.meta.url);

/** These chunks and all they import. */
function needs(names: string[], found = new Set<string>()): Set<string> {
  for (const name of names) {
    if (found.has(name)) continue;
    found.add(name);
    needs(manifest[name]!.imports ?? [], found);
  }
  return found;
}
/** Compressed, as the browser gets them. */
function bytes(names: Set<string>): number {
  const files = new Set(
    [...names].flatMap((name) => [manifest[name]!.file, ...(manifest[name]!.css ?? [])]),
  );
  return [...files].reduce(
    (sum, file) => sum + statSync(new URL(`../dist/${file}.br`, import.meta.url)).size,
    0,
  );
}

const app = ["index.html", "src/app.tsx"];
const EDITOR = "src/pages/editor.tsx";
const editor = needs([...app, EDITOR]);
const sizes: Record<string, number> = {
  "landing page": bytes(needs(["index.html", "src/landing/landing-page.tsx"])),
  "sign-in and start": bytes(needs([...app, "src/pages/projects.tsx"])),
  editor: bytes(editor),
  "editor with every panel": bytes(needs([...editor, ...manifest[EDITOR]!.dynamicImports!])),
};

if (process.argv.includes("--write")) {
  writeFileSync(agreed, `${JSON.stringify(sizes, null, 2)}\n`);
} else {
  const limits: Record<string, number> = read("sizes.json");
  for (const [page, size] of Object.entries(sizes)) {
    const limit = limits[page]! * 1.1;
    const kb = (n: number) => `${(n / 1000).toFixed(1)} kB`;
    console.log(`${page}: ${kb(size)}, limit ${kb(limit)}`);
    if (size <= limit) continue;
    console.error("  Too big. Load the new part when it opens, or run this with --write.");
    process.exitCode = 1;
  }
}
