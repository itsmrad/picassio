import type { Page } from "@playwright/test";
import { BITS } from "./media.ts";

/** Watches and listens to the preview the way a person would: from its pixels and its sound. */

export interface Seen {
  /** Clock of the page, in milliseconds. */
  at: number;
  /** Frame of the project that the player says it drew. */
  frame: number;
  /** Frame number read from the picture itself. */
  number: number;
}
export interface Recording {
  seen: Seen[];
  /** When each beep was heard, on the same clock. */
  beeps: number[];
}
/** The loudest sample in every 2 ms, in seconds of the audio clock. */
export interface Level {
  at: number;
  peak: number;
}
export const levels = (page: Page): Promise<Level[]> =>
  page.evaluate(() => (window as unknown as { levels: Level[] }).levels);

const LISTENER = `registerProcessor("beeps", class extends AudioWorkletProcessor {
      quiet = 1e9;
      peak = 0;
      count = 0;
      process([[channel]]) {
        if (!channel) { this.quiet += 128; return true; }
        for (let i = 0; i < channel.length; i++) {
          this.peak = Math.max(this.peak, Math.abs(channel[i]));
          if (++this.count === 96) {
            this.port.postMessage({ at: currentTime + i / sampleRate, peak: this.peak });
            this.peak = this.count = 0;
          }
          if (Math.abs(channel[i]) < 0.05) this.quiet++;
          else {
            if (this.quiet > sampleRate * 0.2) this.port.postMessage(currentTime + i / sampleRate);
            this.quiet = 0;
          }
        }
        return true;
      }
    });`;

/**
 * The share of frames that may be skipped while playing. WebKit draws without a graphics card here,
 * and on the slower processors of CI it skips up to a third. What it does show is still right.
 */
export const maySkip = (browserName: string, usual: number) =>
  browserName === "webkit" ? 0.5 : usual;

/** Call before the page opens. */
export async function listenIn(page: Page) {
  // Only the listener below comes from a blob. The rest of the page's policy stays as it is.
  await page.route("**/project/*", async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const policy = response.headers()["content-security-policy"]!;
    const headers = {
      ...response.headers(),
      "content-security-policy": policy.replace("script-src", "script-src blob:"),
    };
    await route.fulfill({ response, headers });
  });
  await page.addInitScript((listener) => {
    const page = window as unknown as { heard: number[]; levels: Level[]; audio: AudioContext };
    page.heard = [];
    page.levels = [];
    const taps = new WeakMap<BaseAudioContext, Promise<AudioNode>>();
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode, ...rest: number[]) {
      const { context } = this;
      if (to === context.destination) {
        page.audio = context as AudioContext;
        let tap = taps.get(context);
        if (!tap) {
          const url = URL.createObjectURL(new Blob([listener], { type: "text/javascript" }));
          tap = context.audioWorklet.addModule(url).then(() => {
            const node = new AudioWorkletNode(context, "beeps", { numberOfOutputs: 0 });
            node.port.onmessage = ({ data }) =>
              typeof data === "number" ? page.heard.push(data) : page.levels.push(data);
            return node;
          });
          taps.set(context, tap);
        }
        void tap.then((node) => connect.call(this, node as never));
      }
      return connect.call(this, to as never, ...(rest as []));
    } as typeof connect;
  }, LISTENER);
}

/** The number that the test video shows, read from the squares along its bottom edge. */
export const readNumber = (page: Page) =>
  page.evaluate((bits) => {
    const canvas = document.querySelector<HTMLCanvasElement>("[data-testid=picture]")!;
    const size = canvas.width / bits;
    const row = canvas.getContext("2d")!.getImageData(0, canvas.height - size / 2, canvas.width, 1);
    let number = 0;
    for (let bit = 0; bit < bits; bit++) {
      if (row.data[4 * Math.floor((bit + 0.5) * size)]! > 127) number |= 1 << bit;
    }
    return { number, frame: Number(canvas.dataset.frame) };
  }, BITS);

export const record = (page: Page, ms: number): Promise<Recording> =>
  page.evaluate(
    ([ms, bits]) => {
      const { heard, audio } = window as unknown as { heard?: number[]; audio?: AudioContext };
      const canvas = document.querySelector<HTMLCanvasElement>("[data-testid=picture]")!;
      const context = canvas.getContext("2d")!;
      const seen: Seen[] = [];
      const offsets: number[] = [];
      const until = performance.now() + ms!;
      interface Seen {
        at: number;
        frame: number;
        number: number;
      }
      return new Promise<{ seen: Seen[]; beeps: number[] }>((resolve) => {
        const look = () => {
          const at = performance.now();
          const { contextTime = 0, performanceTime = 0 } =
            (
              audio ?? (window as unknown as { audio?: AudioContext }).audio
            )?.getOutputTimestamp() ?? {};
          if (contextTime) offsets.push(performanceTime - contextTime * 1000);
          const frame = Number(canvas.dataset.frame);
          if (frame !== seen.at(-1)?.frame) {
            const size = canvas.width / bits!;
            const { data } = context.getImageData(0, canvas.height - size / 2, canvas.width, 1);
            let number = 0;
            for (let bit = 0; bit < bits!; bit++) {
              if (data[4 * Math.floor((bit + 0.5) * size)]! > 127) number |= 1 << bit;
            }
            seen.push({ at, frame, number });
          }
          if (at < until) return requestAnimationFrame(look);
          offsets.sort((a, b) => a - b);
          const offset = offsets[offsets.length >> 1] ?? 0;
          resolve({ seen, beeps: (heard ?? []).map((s) => s * 1000 + offset) });
        };
        requestAnimationFrame(look);
      });
    },
    [ms, BITS],
  );
