import {
  type OnFault,
  type Picture,
  type SourceFile,
  type Stream,
  UnplayableError,
} from "./media.ts";

/**
 * For browsers that cannot hand us single frames: video elements that play by themselves. Cuts may
 * show the picture before for a moment, and a picture may be one frame off while playing.
 */

/** Further off than this, jump. Closer, play a little faster or slower until it fits again. */
const JUMP_MS = 300;

function element(url: string, ms: number) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  // A little into the frame, because browsers round.
  video.currentTime = (ms + 2) / 1000;
  // WebKit draws nothing from a video that is not in the page.
  video.ariaHidden = "true";
  video.style.cssText = "position:fixed;width:2px;height:2px;z-index:-1;pointer-events:none";
  document.body.append(video);
  return video;
}

const pictureOf = (video: HTMLVideoElement): Picture | null =>
  video.readyState >= 2 && video.videoWidth
    ? { image: video, width: video.videoWidth, height: video.videoHeight }
    : null;

const NEWS = ["seeked", "loadeddata", "canplay", "error"];
const LOOK_MS = 50;

const isSettled = (video: HTMLVideoElement) =>
  !!video.error || (!video.seeking && video.readyState >= 2);

/** Resolves once the element shows the place it was sent to. Never, when it is released before. */
function settled(video: HTMLVideoElement): Promise<void> {
  if (isSettled(video)) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (!isSettled(video) && video.isConnected) return;
      clearInterval(timer);
      for (const name of NEWS) video.removeEventListener(name, check);
      if (isSettled(video)) resolve();
    };
    // Firefox can say "seeked" before it has the picture. "canplay" follows only if more can be played.
    const timer = setInterval(check, LOOK_MS);
    for (const name of NEWS) video.addEventListener(name, check);
  });
}

function release(video: HTMLVideoElement) {
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.remove();
}

export async function openInElement(url: string, onFault: OnFault): Promise<SourceFile> {
  const video = element(url, 0);
  await settled(video);
  const { error } = video;
  release(video);
  if (error) throw new UnplayableError(error.message);
  return new ElementFile(url, onFault);
}

class ElementFile implements SourceFile {
  private readonly url: string;
  private readonly onFault: OnFault;
  private still: HTMLVideoElement | null = null;
  private stillMs = -1;
  /** Playing and listening have elements and copies of their own. */
  readonly busy = false;

  constructor(url: string, onFault: OnFault) {
    this.url = url;
    this.onFault = onFault;
  }

  held = (ms: number) => (this.still && this.stillMs === ms ? pictureOf(this.still) : null);

  async load(ms: number) {
    if (this.stillMs === ms) return;
    if (this.still?.error) this.close();
    this.still ??= element(this.url, ms);
    this.stillMs = -1;
    this.still.currentTime = (ms + 2) / 1000;
    await settled(this.still);
    this.onFault(this.still.error);
    if (this.still.error) throw this.still.error;
    this.stillMs = ms;
  }

  stream = (ms: number, speed: number): Stream => {
    const stream = new ElementStream(this.url, ms, speed);
    stream.video.addEventListener("error", () => this.onFault(stream.video.error));
    return stream;
  };

  async *sound(ms: number) {
    // shortcut: unpacks the whole file into memory, read it in parts if long files must play in old browsers.
    const bytes = await (await fetch(this.url)).arrayBuffer();
    const all = await new OfflineAudioContext(2, 1, 48_000)
      .decodeAudioData(bytes)
      .catch(() => null);
    if (!all) return;
    const { sampleRate, numberOfChannels: channels } = all;
    for (let at = Math.floor((ms / 1000) * sampleRate); at < all.length; at += sampleRate) {
      const length = Math.min(sampleRate, all.length - at);
      const buffer = new AudioBuffer({ length, sampleRate, numberOfChannels: channels });
      for (let c = 0; c < channels; c++) {
        buffer.copyToChannel(all.getChannelData(c).subarray(at, at + length), c);
      }
      yield { atMs: (at / sampleRate) * 1000, buffer };
    }
  }

  close() {
    if (this.still) release(this.still);
    this.still = null;
  }
}

class ElementStream implements Stream {
  readonly video: HTMLVideoElement;
  private readonly speed: number;

  constructor(url: string, ms: number, speed: number) {
    this.video = element(url, ms);
    this.speed = speed;
  }

  at(ms: number) {
    const { video, speed } = this;
    if (video.paused) void video.play().catch(() => {});
    if (!video.seeking && video.readyState >= 1) {
      const behind = ms - video.currentTime * 1000;
      if (Math.abs(behind) > JUMP_MS * speed) video.currentTime = ms / 1000;
      const catchUp = 1 + Math.min(0.3, Math.max(-0.3, behind / 300));
      video.playbackRate = Math.min(16, Math.max(0.0625, speed * catchUp));
    }
    return { picture: pictureOf(video), late: video.seeking };
  }

  ready = () => settled(this.video);
  close = () => release(this.video);
}
