import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG } from "./ffmpeg.ts";

/**
 * Loaded into the test server before it starts. Answers in place of fal, which costs money. All
 * the rest is real: the queue, the prices, the download, and the checks of the file.
 * The models that run on this machine are free, so they are really downloaded. Every other address
 * is refused, so that no test can spend money.
 * A prompt with "slow" never gets its turn, and one with "forbidden" is refused the first time.
 */
const QUEUE = "https://queue.fal.run";
const FILES = "https://v3.fal.media";
const prompts: string[] = [];
const refused = new Set<string>();

const SOURCES = { png: "testsrc2=s=640x360", mp4: "testsrc2=s=640x360:d=2", wav: "sine=330:d=2" };
type Ending = keyof typeof SOURCES;
function madeFile(ending: Ending): Buffer<ArrayBuffer> {
  const path = join(mkdtempSync(join(tmpdir(), "picassio-made-")), `file.${ending}`);
  const one = ending === "png" ? ["-frames:v", "1"] : [];
  execFileSync(FFMPEG, ["-loglevel", "error", "-f", "lavfi", "-i", SOURCES[ending], ...one, path]);
  return readFileSync(path);
}

const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "localhost") return real(input, init);
  if (url.hostname === "github.com" && url.pathname.endsWith(".onnx")) return real(input, init);
  if (url.pathname.startsWith("/storage/upload/initiate"))
    return Response.json({ upload_url: `${FILES}/put`, file_url: `${FILES}/given.png` });
  if (url.href === `${FILES}/put`) return new Response();
  if (url.origin === FILES) {
    const ending = url.pathname.split(".").at(-1) as Ending;
    const type = { png: "image/png", mp4: "video/mp4", wav: "audio/wav" }[ending];
    return new Response(madeFile(ending), { headers: { "content-type": type } });
  }
  // Checking a key. One with "wrong" in it is refused.
  if (url.pathname === "/v1/user/subscription") {
    const key = new Headers(init?.headers).get("xi-api-key")!;
    if (key.includes("wrong"))
      return Response.json({ detail: { status: "invalid_api_key" } }, { status: 401 });
    return Response.json({ tier: "creator", character_count: 1000, character_limit: 100_000 });
  }
  if (url.origin !== QUEUE) throw new Error(`The test server may not call ${url.origin}.`);

  const [, place, id, what] = url.pathname.split("/");
  if (place !== "ticket") {
    const number = prompts.push(JSON.parse(String(init?.body)).prompt) - 1;
    const ticket = `${QUEUE}/ticket/${number}-${url.pathname.slice(1).replaceAll("/", "_")}`;
    return Response.json({
      status_url: `${ticket}/status`,
      response_url: ticket,
      cancel_url: `${ticket}/cancel`,
    });
  }
  const prompt = prompts[Number.parseInt(id!, 10)]!;
  if (what === "cancel") return Response.json({ status: "CANCELLATION_REQUESTED" });
  if (what === "status") {
    const waits = prompt.includes("slow");
    return Response.json(
      waits ? { status: "IN_QUEUE", queue_position: 3 } : { status: "COMPLETED" },
    );
  }
  if (prompt.includes("forbidden") && !refused.has(prompt)) {
    refused.add(prompt);
    const detail = [{ type: "content_policy_violation", msg: "Not allowed" }];
    return Response.json({ detail }, { status: 422 });
  }
  const file = (ending: Ending) => ({ url: `${FILES}/made.${ending}` });
  if (id!.includes("video")) return Response.json({ video: file("mp4") });
  if (id!.includes("sound")) return Response.json({ audio_file: file("wav") });
  return Response.json({ images: [file("png")] });
};
