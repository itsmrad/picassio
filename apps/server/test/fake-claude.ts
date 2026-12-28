import { vi } from "vitest";

type Block = string | { tool: string; input: unknown };
interface Request {
  model: string;
  tools: { name: string }[];
  system: unknown;
  messages: { role: string; content: { type: string; text?: string; content?: unknown }[] }[];
}
interface Reply {
  blocks: Block[];
  /** Runs before the answer is sent, for changes that happen while the model thinks. */
  before?: () => Promise<unknown>;
  /** Never finishes the answer, until the caller gives up. */
  hang?: boolean;
  status?: number;
  outputTokens?: number;
}

/** Answers calls to the Claude API with prepared replies, in its own streaming format. */
export function fakeClaude() {
  const replies: Reply[] = [];
  const requests: Request[] = [];
  /** The key that came with each request. */
  const keys: (string | null)[] = [];
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string | URL | globalThis.Request, init?: RequestInit) => {
    if (!String(url).startsWith("https://api.anthropic.com/")) return real(url, init);
    requests.push(JSON.parse(String(init?.body)));
    keys.push(new Headers(init?.headers).get("x-api-key"));
    const reply = replies.shift() ?? { blocks: ["No reply was prepared."] };
    await reply.before?.();
    if (reply.status) {
      const error = { type: "error", error: { type: "api_error", message: "secret detail" } };
      return Response.json(error, { status: reply.status });
    }
    return new Response(stream(reply, init?.signal ?? undefined), {
      headers: { "content-type": "text/event-stream" },
    });
  });
  return {
    requests,
    keys,
    will: (...next: (Reply | Block[])[]) => {
      replies.length = 0;
      requests.length = 0;
      keys.length = 0;
      replies.push(...next.map((r) => (Array.isArray(r) ? { blocks: r } : r)));
    },
    /** Everything the model was sent in its last request, as text. */
    lastRequest: () => JSON.stringify(requests.at(-1)?.messages),
  };
}

export function stream({ blocks, hang, outputTokens = 50 }: Reply, signal?: AbortSignal) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      const send = (type: string, data: object) =>
        controller.enqueue(
          encoder.encode(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`),
        );
      const usage = { input_tokens: 1000, output_tokens: 1 };
      send("message_start", {
        message: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "fake",
          content: [],
          usage,
        },
      });
      for (const [index, block] of blocks.entries()) {
        const text = typeof block === "string";
        const id = `toolu_${crypto.randomUUID()}`;
        send("content_block_start", {
          index,
          content_block: text
            ? { type: "text", text: "" }
            : { type: "tool_use", id, name: block.tool, input: {} },
        });
        for (const piece of (text ? block : JSON.stringify(block.input)).match(/[\s\S]{1,12}/g) ??
          []) {
          send("content_block_delta", {
            index,
            delta: text
              ? { type: "text_delta", text: piece }
              : { type: "input_json_delta", partial_json: piece },
          });
        }
        send("content_block_stop", { index });
      }
      if (hang) {
        signal?.addEventListener("abort", () => controller.error(signal.reason));
        return;
      }
      const tools = blocks.some((b) => typeof b !== "string");
      send("message_delta", {
        delta: { stop_reason: tools ? "tool_use" : "end_turn", stop_sequence: null },
        usage: { output_tokens: outputTokens },
      });
      send("message_stop", {});
      controller.close();
    },
  });
}
