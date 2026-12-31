import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const IMAGE = "apps/server/films/image";

async function nameNow() {
  const found = await readdir(join(ROOT, IMAGE), { recursive: true, withFileTypes: true });
  const files = found.flatMap((one) =>
    one.isFile() && !one.name.startsWith(".") ? [join(one.parentPath, one.name)] : [],
  );
  const hash = createHash("sha256");
  for (const path of [...files.sort(), join(ROOT, "scripts/install-ffmpeg")])
    hash.update(`${path.slice(ROOT.length)}\0`).update(await readFile(path));
  return `picassio-films:${hash.digest("hex").slice(0, 16)}`;
}

let name: Promise<string> | undefined;
/** Says what is inside, so that nobody films with the image of another version. `scripts/install-films` asks here too. */
export const imageName = () => {
  name ??= nameNow();
  return name;
};
