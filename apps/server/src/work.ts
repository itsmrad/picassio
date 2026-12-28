import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

/** A new folder for half-made files. Whoever asks removes it, and a crash leaves it behind. */
export async function newWork(dataDir: string, what: string, ownerId: string) {
  const work = join(dataDir, "work");
  await mkdir(work, { recursive: true });
  return mkdtemp(join(work, `${what}-${ownerId}-`));
}

/** What crashes left behind of one person. None of their jobs may be running. */
export async function removeWork(dataDir: string, ownerId: string) {
  const work = join(dataDir, "work");
  for (const name of await readdir(work).catch(() => []))
    if (name.includes(`-${ownerId}-`)) await rm(join(work, name), { recursive: true, force: true });
}
