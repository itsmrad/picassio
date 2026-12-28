import { and, eq, inArray } from "drizzle-orm";
import { assets, shares } from "../db/schema.ts";
import type { Services } from "../services.ts";

/** Renames a project. The public pages of its videos follow, except those with a title of their own. */
export async function renameProject(
  { projects, database: { db } }: Pick<Services, "projects" | "database">,
  projectId: string,
  ownerId: string,
  name: string,
) {
  const before = await projects.get(projectId, ownerId);
  await projects.rename(projectId, ownerId, name);
  const videos = db
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.projectId, projectId), eq(assets.ownerId, ownerId)));
  await db
    .update(shares)
    .set({ title: name })
    .where(
      and(
        eq(shares.ownerId, ownerId),
        eq(shares.title, before.name),
        inArray(shares.assetId, videos),
      ),
    );
}
