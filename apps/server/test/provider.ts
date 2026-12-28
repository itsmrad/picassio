/** The same from a service that speaks the common chat format. */
export function streamedChat(content: string) {
  const parts = [
    { choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] },
    {
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 1000, completion_tokens: 500 },
    },
  ].map((part) => `data: ${JSON.stringify({ id: "c", model: "m", ...part })}\n\n`);
  return new Response(`${parts.join("")}data: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

/** What the provider sends back for an answer, piece by piece. */
export function streamed(
  text: string,
  { stop_reason = "end_turn", input_tokens = 1000, output_tokens = 500 } = {},
) {
  const message = {
    ...{ id: "msg_1", type: "message", role: "assistant", model: "m", content: [] },
    ...{ stop_reason: null, stop_sequence: null, usage: { input_tokens, output_tokens: 1 } },
  };
  const events = [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason, stop_sequence: null },
      usage: { output_tokens },
    },
    { type: "message_stop" },
  ];
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/**
 * Finds no real person in a request, which is asked before anything is made. Null for other calls.
 * What happens when it does find one is in `people.test.ts`.
 */
export function findsNobody(url: string, init?: RequestInit): Response | null {
  const isCheck =
    url.startsWith("https://api.anthropic.com/") &&
    String(init?.body).includes("You protect real people");
  return isCheck ? streamed('{"realPerson": false, "who": ""}') : null;
}
