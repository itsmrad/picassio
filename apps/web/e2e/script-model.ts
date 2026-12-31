import { findsNobody, streamed } from "../../server/test/provider.ts";
import { answerForStudio, HEARD } from "./script-studio.ts";

type Block = string | { tool: string; input: unknown };
interface Message {
  role: string;
  content: string | Array<{ type: string; text?: string }>;
}

/** What the scripted model does, chosen by words in the request. One entry per step. */
const SCRIPT: Array<{ when: RegExp; status?: number; pauseMs?: number; steps: Block[][] }> = [
  { when: /broken key/, status: 401, steps: [] },
  {
    when: /slowly/,
    pauseMs: 250,
    steps: [["One moment. ".repeat(40)]],
  },
  {
    when: /quieter/,
    pauseMs: 5,
    steps: [
      [{ tool: "read_project", input: {} }],
      [
        { tool: "cut", input: { ranges: [{ from: 0, to: 0.5 }] } },
        { tool: "markers", input: { markers: [{ at: 5.5, name: "The answer" }] } },
        { tool: "change_clips", input: { clips: ["track:music"], volume_change_db: -6 } },
      ],
      [
        "The video starts half a second sooner, and the music is 6 dB quieter.\n\n- **The answer** is marked at 0:05\n- Your captions moved along with the cut",
      ],
    ],
  },
  { when: /briefly/, pauseMs: 100, steps: [["A short answer. ".repeat(15)]] },
  {
    when: /first two seconds/,
    pauseMs: 20,
    steps: [
      ["I will trim the start.", { tool: "cut", input: { ranges: [{ from: 0, to: 2 }] } }],
      ["The video now starts at **the kitchen**, two seconds later than before."],
    ],
  },
  {
    when: /youtube\.com/,
    steps: [
      [
        "Your video is on its way.",
        {
          tool: "video_from_link",
          input: { link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
        },
      ],
      [{ tool: "progress", input: { files: ["YouTube video"] } }],
      [{ tool: "add_media", input: { file: "Talk from a link", how: "end" } }],
      ["The video from your link now plays at the end, from 0:24."],
    ],
  },
  {
    when: /polish/,
    pauseMs: 20,
    steps: [
      [{ tool: "read_transcript", input: {} }],
      [
        { tool: "cut", input: { ranges: [{ from: 0, to: 0.5 }] } },
        { tool: "markers", input: { markers: [{ at: 1, name: "Kitchen" }] } },
        { tool: "change_clips", input: { clips: ["track:main"], volume_change_db: 3 } },
      ],
      [
        "The opening is tighter, and both clips are 3 dB louder.\n\n- The kitchen is marked at 0:01\n- Listen to the join at 0:11.5, the room sounds different there",
      ],
    ],
  },
];
const MAKE = { kind: "video", prompt: "a toy car", name: "Toy car" };
SCRIPT.push({
  when: /toy car/,
  pauseMs: 20,
  steps: [
    [{ tool: "generate_media", input: MAKE }],
    ["To make this clip, add a key for fal in [Settings](/settings/your-keys#fal)."],
  ],
});
SCRIPT.push(
  {
    when: /octopus/,
    steps: [[{ tool: "film_guide", input: {} }], ["Films have to be set up first."]],
  },
  { when: /^Go on/, steps: [[{ tool: "film_guide", input: {} }], ["Now I write the shots."]] },
);
const PLAN = {
  lines: [
    { label: "First line", text: "My wheel left without me." },
    { label: "Story", text: "A toy car looks for its wheel and finds a friend." },
    { label: "Look", text: "Blocky 3D, warm and bright" },
    { label: "Length", text: "20 seconds, 6 shots" },
  ],
  make: [
    { kind: "voice", count: 4, seconds: 60 },
    { kind: "video", count: 6, seconds: 5 },
  ],
};
SCRIPT.push(
  {
    when: /whole video/,
    pauseMs: 10,
    steps: [[{ tool: "show_plan", input: PLAN }], ["Here is the plan. Press the button to start."]],
  },
  { when: /^Yes, make it/, pauseMs: 10, steps: [["I start with the first shot."]] },
);
const PUBLISH = {
  titles: ["Our new kitchen", "What we changed", "Counter tops, one year on"],
  description: "A walk through the kitchen.\n\nSee what we changed, and why.",
  tags: ["kitchen", "counter tops", "home"],
  chapters: [
    { line: 0, title: "The door" },
    { line: 1, title: "The sink" },
    { line: 2, title: "The oven" },
  ],
};
const OTHER = { steps: [["Tell me what to change, for example the length or the sound."]] };

const textOf = (content: Message["content"]) =>
  typeof content === "string" ? content : content.map((part) => part.text ?? "").join("");

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Answers for the service that writes down what is said. Every key is a good one. */
export function scriptListening() {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://api.elevenlabs.io/")) return real(url, init);
    if (String(url).endsWith("/user/subscription"))
      return Response.json({ tier: "free", character_count: 0, character_limit: 10_000 });
    await wait(1500);
    return Response.json({ language_code: "en", words: HEARD });
  };
}

export function scriptModel() {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://api.fal.ai/v1/models/pricing")) return Response.json({});
    if (!String(url).startsWith("https://api.anthropic.com/")) return real(url, init);
    const checked = findsNobody(String(url), init);
    if (checked) return checked;
    const { messages, system } = JSON.parse(String(init?.body)) as {
      messages: Message[];
      system?: Message["content"];
    };
    if (textOf(system ?? "").startsWith("You write the text a person needs to publish")) {
      return streamed(JSON.stringify(PUBLISH));
    }
    const forStudio = await answerForStudio(textOf(system ?? ""), textOf(messages.at(-1)!.content));
    if (forStudio) return forStudio;
    // The request is the last thing in the last message a person wrote; tool results follow it.
    const asked = messages.findLastIndex(
      (m) => m.role === "user" && (typeof m.content === "string" || m.content.some((c) => c.text)),
    );
    const content = messages[asked]!.content;
    const words = typeof content === "string" ? content : (content.at(-1)?.text ?? "");
    const found = SCRIPT.find((s) => s.when.test(words.split("\n\n").at(-1)!));
    const script: (typeof SCRIPT)[number] = found ?? { when: /./, ...OTHER };
    if (script.status) {
      const error = { type: "error", error: { type: "authentication_error", message: "no" } };
      return Response.json(error, { status: script.status });
    }
    const step = messages.slice(asked).filter((m) => m.role === "assistant").length;
    const blocks = script.steps[step] ?? ["Done."];
    return new Response(stream(blocks, script.pauseMs ?? 10, init?.signal ?? undefined), {
      headers: { "content-type": "text/event-stream" },
    });
  };
}

/** The provider's streaming format, a few characters at a time. */
function stream(blocks: Block[], pauseMs: number, signal?: AbortSignal) {
  const encoder = new TextEncoder();
  const events = async function* () {
    const usage = { input_tokens: 4000, output_tokens: 1 };
    const message = { id: "msg_1", type: "message", role: "assistant", model: "scripted" };
    yield { type: "message_start", message: { ...message, content: [], usage } };
    for (const [index, block] of blocks.entries()) {
      const text = typeof block === "string";
      const id = `toolu_${crypto.randomUUID()}`;
      yield {
        type: "content_block_start",
        index,
        content_block: text
          ? { type: "text", text: "" }
          : { type: "tool_use", id, name: block.tool, input: {} },
      };
      for (const piece of (text ? block : JSON.stringify(block.input)).match(/[\s\S]{1,12}/g)!) {
        await wait(pauseMs);
        yield {
          type: "content_block_delta",
          index,
          delta: text
            ? { type: "text_delta", text: piece }
            : { type: "input_json_delta", partial_json: piece },
        };
      }
      yield { type: "content_block_stop", index };
    }
    yield {
      type: "message_delta",
      delta: { stop_reason: typeof blocks.at(-1) === "string" ? "end_turn" : "tool_use" },
      usage: { output_tokens: 300 },
    };
    yield { type: "message_stop" };
  };
  return new ReadableStream({
    async start(controller) {
      for await (const event of events()) {
        if (signal?.aborted) return controller.error(signal.reason);
        controller.enqueue(
          encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
        );
      }
      controller.close();
    },
  });
}
