// Builds what pages load: world.js, and one file for each figure. Run it with bun: world/build.js [folder].
// A figure exports `make<Name>`, and `ready`, a promise, if it has a model file to read.
import { readdir, readFile } from "node:fs/promises";

const here = import.meta.dir;
const to = process.argv[2] ?? `${here}/..`;
const names = (await readdir(`${here}/figures`))
  .filter((name) => name.endsWith(".js"))
  .map((name) => name.slice(0, -3));
const common = { minify: true, format: "iife", throw: true };

await Bun.build({
  ...common,
  entrypoints: [`${here}/index.js`],
  outdir: to,
  naming: "world.js",
  define: { FIGURES: JSON.stringify(names) },
});

/** Figures use the three.js of world.js, and carry their model file (.glb) inside them. */
const parts = {
  name: "figures",
  setup(build) {
    build.onResolve({ filter: /^figure:/ }, ({ path }) => ({
      path: path.slice(7),
      namespace: "f",
    }));
    build.onLoad({ filter: /./, namespace: "f" }, ({ path: name }) => {
      const make = `make-${name}`.replace(/-(.)/g, (_, letter) => letter.toUpperCase());
      const file = JSON.stringify(`${here}/figures/${name}.js`);
      const contents = `import * as made from ${file};
film.figures[${JSON.stringify(name)}] = { make: made.${make}, ready: made.ready };`;
      return { contents, loader: "js" };
    });
    build.onResolve({ filter: /^three$/ }, () => ({ path: "three", namespace: "page" }));
    build.onLoad({ filter: /./, namespace: "page" }, () => ({
      contents: "module.exports = window.THREE",
      loader: "js",
    }));
    build.onLoad({ filter: /\.glb$/ }, async ({ path }) => ({
      contents: `export default Uint8Array.fromBase64("${await readFile(path, "base64")}").buffer`,
      loader: "js",
    }));
  },
};
await Promise.all(
  names.map((name) =>
    Bun.build({
      ...common,
      entrypoints: [`figure:${name}`],
      outdir: `${to}/figures`,
      naming: `${name}.js`,
      plugins: [parts],
    }),
  ),
);
