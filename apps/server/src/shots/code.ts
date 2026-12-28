import { SourceMap } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, transform } from "esbuild";
import { PlainError } from "../errors.ts";

const SHOTS = dirname(fileURLToPath(import.meta.resolve("@picassio/shots/package.json")));

let ours: Promise<{ clock: string; page: string }> | undefined;
/** Our own part of the page: time, what draws, and the libraries. It is put together once. */
export function pageCode() {
  ours ??= (async () => {
    const [clock, page] = await Promise.all(
      (["clock.start.ts", "page.tsx"] as const).map(async (file) => {
        const { outputFiles } = await build({
          entryPoints: [join(SHOTS, "src", file)],
          ...{ bundle: true, write: false, minify: true, logLevel: "silent" },
          format: file === "page.tsx" ? "esm" : "iife",
          ...{ target: "es2023", jsx: "automatic" },
          define: { "process.env.NODE_ENV": '"production"' },
        });
        return outputFiles[0]!.text;
      }),
    );
    return { clock: clock!, page: page! };
  })();
  ours.catch(() => {
    ours = undefined;
  });
  return ours;
}

/** Names a shot may import. They are there already, so the lines are only for the reader. */
const IMPORTS = /^[ \t]*import\s[^;]*?from\s*["'](react|three|picassio)["'];?[ \t]*$/gm;

/**
 * Turns what a model wrote into what a browser reads. It only changes text: it runs nothing, loads no
 * other file, and has no plugins.
 */
export async function shotCode(id: string, code: string) {
  const other = code.replace(IMPORTS, "").match(/^\s*import\s.*$/m);
  if (other)
    throw new PlainError(
      `Shot ${id}: "${other[0].trim().slice(0, 80)}" is not there. React, THREE, and what the guide names can be used without an import.`,
    );
  const result = await transform(code.replace(IMPORTS, ""), {
    ...{ loader: "tsx", format: "esm", target: "es2023", logLevel: "silent" },
    ...{ jsx: "transform", jsxFactory: "React.createElement", jsxFragment: "React.Fragment" },
    ...{ sourcemap: "external", sourcefile: "shot", tsconfigRaw: "{}" },
  }).catch((error: { errors?: { text: string; location?: { line: number } }[] }) => {
    const [first] = error.errors ?? [];
    throw new PlainError(
      `Shot ${id} cannot be read${first?.location ? `, line ${first.location.line}` : ""}: ${first?.text ?? "unknown"}`,
    );
  });
  const map = new SourceMap(JSON.parse(result.map));
  return {
    text: result.code,
    /** Lines as they are in what the model wrote. */
    whereIn: (text: string) =>
      text.replace(
        /(?:at (\S+) \()?http:\/\/shots\.invalid\/shot\.js:(\d+):(\d+)\)?/g,
        (_, name, line, column) => {
          const found = map.findEntry(Number(line) - 1, Number(column) - 1);
          return "originalLine" in found ? `${name ?? ""} line ${found.originalLine + 1}` : "";
        },
      ),
  };
}
