import { createHash } from "node:crypto";
import type { SpendContext } from "../ai/spending.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import type { GenerateRequest } from "./request.ts";
import type { Generation } from "./service.ts";

/** Starts making something. Sent again with the same key, a request gives the first asset. */
export async function generateOnce(
  { assets, generate }: Pick<Services, "assets" | "generate">,
  context: SpendContext,
  input: GenerateRequest,
  key?: string,
) {
  if (key === undefined) return generate.start(context, input);
  const { ownerId } = context;
  // The key decides the id, so the database refuses a second one.
  const hash = createHash("sha256").update(`generate/${ownerId}/${key}`).digest("hex");
  const id = `ast_${hash.slice(0, 24)}`;
  const made = async () => {
    const [asset] = await assets.getMany([id], ownerId);
    if (!asset) return undefined;
    const { request } = asset.generation as unknown as Generation;
    const same =
      asset.projectId === (input.projectId ?? null) &&
      request.kind === input.kind &&
      request.prompt === input.prompt;
    if (same) return asset;
    throw new AppError(409, "key_used", "This idempotency key belongs to another request.");
  };
  const earlier = await made();
  if (earlier) return earlier;
  try {
    return await generate.start(context, input, id);
  } catch (error) {
    // The same request may have been a moment faster.
    const faster = await made();
    if (faster) return faster;
    throw error;
  }
}
