import type { z } from "zod";
import type { EditSession } from "../session.ts";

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
  input: Input;
  does: "read" | "edit";
  run(session: EditSession, input: z.output<Input>, signal?: AbortSignal): Promise<ToolResult>;
}

/** Keeps the input's type while writing a tool, then forgets it so tools fit in one list. */
export const defineTool = <Input extends z.ZodObject>(tool: AgentTool<Input>) =>
  tool as unknown as AgentTool;
