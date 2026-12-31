import type { z } from "zod";
import type { ChatOffer } from "../../db/schema.ts";
import { AppError } from "../../errors.ts";
import type { EditSession } from "../session.ts";
import { mainClipsSince, mainTrack } from "../view.ts";

export interface ToolResult {
  /** What changed, or what was asked for. Written for the model. */
  text: string;
  /** One line for people. Without it, they see the names of the edits that were made. */
  said?: string;
  /** For people, to be seen until the answer ends: how long it takes. */
  note?: string;
  images?: { mime: string; data: Buffer; caption: string }[];
  /** A price for the person to agree to. */
  offer?: ChatOffer;
  /** A picture or a clip that the person sees too. */
  file?: string;
}

/** One thing a helper can do. The chat, and programs connected from outside, use the same list. */
export interface AgentTool<Input extends z.ZodObject = z.ZodObject> {
  name: string;
  /** Shown to the person while it runs. */
  title: string;
  description: string;
  /** Said instead to programs connected from outside, which have no chat messages. */
  outside?: string;
  input: Input;
  /** What a key for a program must be allowed to do. "generate" costs the user money. */
  does: "read" | "edit" | "generate" | "export";
  /** What a key must be allowed to do, where that is more than what the tool `does` to the project. */
  needs?: AgentTool["does"];
  /** Only waits, so calls at the same moment wait together instead of one after the other. */
  waits?: boolean;
  /** Also makes projects: a key must be allowed to edit, and not be limited to one project. */
  makesProjects?: boolean;
  run(session: EditSession, input: z.output<Input>, signal?: AbortSignal): Promise<ToolResult>;
}

/** For programs, which have to name the revision an edit was planned on. */
export function withRevision(session: EditSession, tool: AgentTool, result: ToolResult) {
  const goOn = tool.does === "edit" || tool.name === "read_project";
  // Without a revision to go on with, the program has to read the project again.
  if (!goOn || session.isOutdated) return result;
  return { ...result, text: `${result.text}\nRevision: ${session.revision}` };
}

/** Before anything that costs money or leaves the project. */
export function refuseInReview({ options }: EditSession) {
  if (!options.propose) return;
  const text =
    "The user wants to review first, so nothing is made or exported now. Say what you suggest.";
  throw new AppError(409, "review_first", text);
}

/**
 * Keeps the input's type while writing a tool, then forgets it so tools fit in one list. An edit
 * that moves main clips also answers with where they are now.
 */
export function defineTool<Input extends z.ZodObject>(tool: AgentTool<Input>): AgentTool {
  const run: typeof tool.run = async (session, input, signal) => {
    if (tool.does === "generate" || tool.does === "export") refuseInReview(session);
    const before = mainTrack(session);
    const result = await tool.run(session, input, signal);
    if (tool.does !== "edit") return result;
    return { ...result, text: result.text + mainClipsSince(before, session) };
  };
  return { ...tool, run } as unknown as AgentTool;
}
