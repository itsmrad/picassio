import type { z } from "zod";
import { AppError } from "../../errors.ts";
import type { EditSession } from "../session.ts";
import { mainClips } from "../view.ts";

export interface ToolResult {
  /** What changed, or what was asked for. Written for the model. */
  text: string;
  /** One line for people. Without it, they see the names of the edits that were made. */
  said?: string;
  images?: { mime: string; data: Buffer; caption: string }[];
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
  run(session: EditSession, input: z.output<Input>, signal?: AbortSignal): Promise<ToolResult>;
}

/** For programs, which have to name the revision an edit was planned on. */
export function withRevision(session: EditSession, tool: AgentTool, result: ToolResult) {
  const goOn = tool.does === "edit" || tool.name === "read_project";
  // Without a revision to go on with, the program has to read the project again.
  if (!goOn || session.isOutdated) return result;
  return { ...result, text: `${result.text}\nRevision: ${session.revision}` };
}

const mainTimes = ({ doc }: EditSession) =>
  doc.tracks
    .find((t) => t.role === "main")
    ?.clips.map((c) => `${c.id} ${c.startMs} ${c.durationMs}`)
    .join();

/**
 * Keeps the input's type while writing a tool, then forgets it so tools fit in one list. An edit
 * that moves main clips also answers with where they are now.
 */
export function defineTool<Input extends z.ZodObject>(tool: AgentTool<Input>): AgentTool {
  const run: typeof tool.run = async (session, input, signal) => {
    if (session.options.propose && (tool.does === "generate" || tool.does === "export")) {
      const text =
        "The user wants to review first, so nothing is made or exported now. Say what you suggest.";
      throw new AppError(409, "review_first", text);
    }
    const before = mainTimes(session);
    const result = await tool.run(session, input, signal);
    if (tool.does !== "edit" || mainTimes(session) === before) return result;
    return { ...result, text: result.text + mainClips(session) };
  };
  return { ...tool, run } as unknown as AgentTool;
}
