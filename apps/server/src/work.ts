import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { projects } from "./db/schema.ts";
import type { Services } from "./services.ts";

/**
 * A new folder for half-made files. Whoever asks removes it, and a crash leaves it behind. It goes
 * with the account of the project's owner, whose files are in it, whoever started the work.
 */
export async function newWork(
  { config, database }: Pick<Services, "config" | "database">,
  what: string,
  place: { ownerId: string; projectId?: string | null },
) {
  const [project] = place.projectId
    ? await database.db
        .select({ ownerId: projects.ownerId })
        .from(projects)
        .where(eq(projects.id, place.projectId))
    : [];
  const ownerId = project?.ownerId ?? place.ownerId;
  const work = join(config.DATA_DIR, "work");
  await mkdir(work, { recursive: true });
  return mkdtemp(join(work, `${what}-${ownerId}-`));
}

/** What crashes left behind of one person. No job of theirs or in their projects may be running. */
export async function removeWork(dataDir: string, ownerId: string) {
  const work = join(dataDir, "work");
  for (const name of await readdir(work).catch(() => []))
    if (name.includes(`-${ownerId}-`)) await rm(join(work, name), { recursive: true, force: true });
}
