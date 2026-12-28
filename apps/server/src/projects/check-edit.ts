import { isDeepStrictEqual } from "node:util";
import type { AssetRef, Op } from "@picassio/core";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";

/** What an edit from outside claims about the project and its files must be true. */
export async function checkEdit(
  { assets, projects }: Pick<Services, "assets" | "projects">,
  projectId: string,
  ownerId: string,
  { ops, baseRevision = 0 }: { ops: Op[]; baseRevision?: number },
) {
  for (const op of ops) {
    if (op.type !== "doc.restore") continue;
    const misnamed = Object.entries(op.doc.assets).find(([name, file]) => name !== file.id);
    if (misnamed) {
      const [name, { id }] = misnamed;
      throw new AppError(422, "wrong_file", `The file under ${name} has the id ${id}. Use one id.`);
    }
  }
  const added = ops.flatMap(filesIn);
  if (!added.length && !baseRevision) return;
  const { revision, doc } = await projects.get(projectId, ownerId, "edit");
  if (baseRevision > revision) {
    throw new AppError(
      400,
      "invalid",
      `baseRevision is ${baseRevision}, but the project is at revision ${revision}. Send the revision you read.`,
    );
  }
  const unknown = added.filter((file) => !isDeepStrictEqual(file, doc.assets[file.id]));
  const ids = [...new Set(unknown.map((file) => file.id))];
  const stored = new Map((await assets.getMany(ids, ownerId)).map((a) => [a.id, a]));
  for (const described of unknown) {
    const { id, kind, durationMs } = described;
    const file = stored.get(id);
    if (!file) throw new AppError(422, "wrong_file", `There is no file ${id}. Upload it first.`);
    if (file.source === "reference") {
      throw new AppError(422, "wrong_file", `"${file.name}" is only for learning a style.`);
    }
    const matches = file.kind === kind && file.durationMs === durationMs;
    // The length is corrected when the preview copy is made. A clip copied from a project that had the
    // file before says the old one.
    if (!matches && !(await projects.uses(ownerId, described))) {
      throw new AppError(
        422,
        "wrong_file",
        `"${file.name}" has kind ${file.kind} and durationMs ${file.durationMs}. Send them as they are.`,
      );
    }
  }
}

const filesIn = (op: Op): AssetRef[] => {
  if (op.type === "asset.add") return [op.asset];
  return op.type === "doc.restore" ? Object.values(op.doc.assets) : [];
};
