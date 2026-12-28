import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { callProvider, cutShort, ProviderError } from "../ai/http.ts";
import { MODAL_AT_ONCE, modalCost, modalSeconds } from "./catalog.ts";
import { PATIENCE } from "./fal.ts";
import type { Maker } from "./maker.ts";

/** The most that a clip of ten seconds comes to is far below this. */
const LONGEST_CLIP = 100e6;

/** Calls the person's own app at Modal. Its address and its token are one line: the key. */
export function callModal(key: string, path: string, init: RequestInit = {}) {
  const at = URL.parse(key);
  // The token goes to Modal only.
  if (at?.protocol !== "https:" || !/\.modal\.run$/.test(at.host) || !at.password) {
    const message =
      "The key for Modal must look like https://wk-…:ws-…@name--picassio-video.modal.run. Check it in Settings.";
    throw new ProviderError("bad_key", message);
  }
  const headers = {
    "modal-key": at.username,
    "modal-secret": at.password,
    "content-type": "application/json",
  };
  return callProvider("modal", `https://${at.host}${path}`, { ...init, headers, key: at.password });
}

/**
 * More clips than machines wait here and not at Modal, because here a stop costs nothing.
 * shortcut: counts the clips of this process only, until there is more than one that makes media.
 */
const lines = new Map<string, { working: number; waiting: symbol[] }>();
async function takeTurn(host: string, isSent: boolean, signal: AbortSignal) {
  const line = lines.get(host) ?? { working: 0, waiting: [] };
  lines.set(host, line);
  const me = Symbol();
  if (!isSent) line.waiting.push(me);
  try {
    while (!isSent && (line.working >= MODAL_AT_ONCE || line.waiting[0] !== me)) {
      await sleep(PATIENCE.firstWaitMs, undefined, { signal });
    }
    line.working++;
  } finally {
    line.waiting = line.waiting.filter((other) => other !== me);
  }
  return () => {
    line.working--;
    if (!line.working && !line.waiting.length) lines.delete(host);
  };
}

export const modalMaker: Maker = {
  async make(making) {
    const { key, sent, signal, progress } = making;
    progress(0.01, "Waiting for its turn");
    const done = await takeTurn(URL.parse(key)?.host ?? "", !!sent?.id, signal);
    try {
      return await makeClip(making);
    } finally {
      done();
    }
  },
};

const makeClip: Maker["make"] = async (making) => {
  const { key, request, seconds, references, sent, save, signal, progress } = making;
  let id = sent?.id;
  if (!id) {
    progress(0.02, "Sending");
    const [picture] = await references();
    const clip = {
      prompt: request.prompt,
      seconds: request.durationMs! / 1000,
      shape: request.aspect,
      sound: request.params.sound !== false,
      seed: Math.floor(Math.random() * 2 ** 32),
      picture: picture && (await readFile(picture.path, "base64")),
    };
    signal.throwIfAborted();
    const body = JSON.stringify(clip);
    // If the server stops before the answer is saved, Modal may still have the clip.
    const at = new Date().toISOString();
    await save({ at });
    const response = await callModal(key, "/clips", { method: "POST", body });
    ({ id } = (await cutShort(response).json()) as { id?: string });
    if (!id || !/^[\w-]{1,100}$/.test(id)) {
      throw new ProviderError("unavailable", "Modal did not say where the clip is.", true);
    }
    await save({ at, id, status: id });
  }

  const started = Date.now();
  try {
    for (let unknown = 0; ; ) {
      const response = await callModal(key, `/clips/${id}`, { signal }).catch((error) => {
        signal.throwIfAborted();
        const { reason, message, answered } = error as ProviderError;
        if (answered === GONE) {
          // Over, so "try again" makes another one. How long it worked is not known.
          const usd = modalCost(modalSeconds(request));
          throw new ProviderError(reason, message, true, answered, usd);
        }
        // It goes on working while it cannot be reached. One 404 can be a hiccup.
        const away = reason === "unavailable" || reason === "rate_limit";
        if (!away && !(reason === "invalid" && ++unknown < 5)) {
          throw new ProviderError(reason, message, true);
        }
      });
      if (response?.status === 200) {
        const source = new Uint8Array(await cutShort(response, LONGEST_CLIP).arrayBuffer());
        const worked = Number(response.headers.get("x-seconds")) || modalSeconds(request);
        return { mime: "video/mp4", source, costUsd: modalCost(worked) };
      }
      if (Date.now() - started > PATIENCE.longestMs) {
        const message = "Modal is taking very long. Try again to look once more.";
        throw new ProviderError("unavailable", message, true);
      }
      const share = (Date.now() - started) / (seconds * 1000);
      progress(0.05 + 0.85 * (1 - Math.exp(-1.5 * share)), "Making it");
      await sleep(PATIENCE.firstWaitMs * 3, undefined, { signal });
    }
  } catch (error) {
    // It may have worked on it, so it stays counted. This only stops it from costing more.
    if (signal.reason === "cancelled") {
      await callModal(key, `/clips/${id}`, { method: "DELETE" }).catch(() => {});
    }
    throw error;
  }
};
/** The app's own answer for a clip that could not be made. */
const GONE = 410;
