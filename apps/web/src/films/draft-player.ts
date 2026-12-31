import type { HyperframesPlayer } from "@hyperframes/player";
import { fileUrl } from "../dock/assets.ts";
import type { Shot } from "./use-films.ts";

const LONGEST_LOAD_MS = 25_000;
/** A frame in another process shows a moment that was asked for a little later. */
const SEEK_SHOWS_MS = 120;
const TOO_OLD = "Update your browser to watch a draft.";
const CANNOT = "This shot could not be shown. Close the draft and open it again.";

interface Loaded {
  player: HyperframesPlayer;
  voice?: HTMLAudioElement;
  voiceAtS: number;
  /** Null when it can be shown, or else why not. */
  problem: Promise<string | null>;
}

/**
 * Plays shots before they are filmed. A model wrote their pages, so each is in a frame without an origin:
 * `sandbox-origin="opaque"` must stay, because the player would otherwise give the page ours. The page
 * before stays in sight until the next one is drawn. The voice is a file of ours, and plays here.
 */
export class DraftPlayer {
  private readonly box: HTMLElement;
  private readonly onEnd: () => void;
  private readonly loaded = new Map<string, Loaded>();
  private shown: { shotId: string; page: Loaded } | undefined;
  private turn = 0;

  constructor(box: HTMLElement, onEnd: () => void) {
    this.box = box;
    this.onEnd = onEnd;
  }

  /** Shows a shot at a moment, or where it was when the same shot has changed. */
  async show(shot: Shot, open: () => Promise<string>, atS: number, isPlaying: () => boolean) {
    const turn = ++this.turn;
    const before = this.shown;
    if (before) this.pause();
    const page = this.load(shot, open);
    // The guard of the page needs it, and the page stays empty without.
    const problem = "trustedTypes" in window ? await page.problem : TOO_OLD;
    if (turn !== this.turn) return null;
    if (problem) {
      this.drop(keyOf(shot));
      return problem;
    }
    page.player.seek(before?.shotId === shot.id ? before.page.player.currentTime : atS);
    await new Promise((resolve) => setTimeout(resolve, SEEK_SHOWS_MS));
    if (turn !== this.turn) return null;
    this.shown = { shotId: shot.id, page };
    page.player.style.opacity = "1";
    for (const [key, other] of this.loaded) if (other !== page) this.drop(key);
    if (isPlaying()) this.play();
    return null;
  }

  /** Gets the next shot ready, so that it follows without a wait. */
  prepare(shot: Shot, open: () => Promise<string>) {
    this.load(shot, open);
  }

  play() {
    if (!this.shown) return;
    const { player, voice, voiceAtS } = this.shown.page;
    if (player.currentTime >= player.duration - 0.05) player.seek(0);
    const spokenS = player.currentTime - voiceAtS;
    player.play();
    if (!voice) return;
    voice.currentTime = Math.max(0, spokenS);
    this.speaking = window.setTimeout(
      () => void voice.play().catch(() => {}),
      Math.max(0, -spokenS) * 1000,
    );
  }
  private speaking = 0;

  pause() {
    clearTimeout(this.speaking);
    this.shown?.page.player.pause();
    this.shown?.page.voice?.pause();
  }

  close() {
    this.turn++;
    this.pause();
    for (const key of [...this.loaded.keys()]) this.drop(key);
  }

  private drop(key: string) {
    const page = this.loaded.get(key);
    page?.voice?.pause();
    page?.player.remove();
    this.loaded.delete(key);
  }

  private load(shot: Shot, open: () => Promise<string>): Loaded {
    const known = this.loaded.get(keyOf(shot));
    if (known) return known;
    const player = document.createElement("hyperframes-player") as HyperframesPlayer;
    const settings = { "sandbox-origin": "opaque", "src-carries-runtime": "", muted: "" };
    for (const [name, value] of Object.entries(settings)) player.setAttribute(name, value);
    player.style.cssText = "position:absolute;inset:0;width:100%;height:100%;opacity:0";
    this.box.append(player);
    const drawn = new Promise<string | null>((resolve) => {
      player.addEventListener("painted", () => resolve(null));
      player.addEventListener("error", () => resolve(CANNOT));
      setTimeout(() => resolve(CANNOT), LONGEST_LOAD_MS);
    });
    player.addEventListener("ended", () => this.shown?.page.player === player && this.onEnd());
    const problem = Promise.all([open(), import("@hyperframes/player")]).then(
      ([address]) => {
        player.setAttribute("src", address);
        return drawn;
      },
      (error: Error) => error.message,
    );
    const page = {
      ...{ player, problem, voiceAtS: shot.voiceAtMs / 1000 },
      ...(shot.voice && { voice: new Audio(fileUrl(shot.voice, "original")) }),
    };
    this.loaded.set(keyOf(shot), page);
    return page;
  }
}

const keyOf = ({ id, hash }: Shot) => `${id}/${hash}`;
