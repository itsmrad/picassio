import type { Picture, SourceFile, Stream } from "./media.ts";

/**
 * For browsers that cannot hand us single frames: video elements that play by themselves. Cuts may
 * show the picture before for a moment, and a picture may be one frame off while playing.
 */

/** Further off than this is visible, so jump. Closer than this, jumping would be worse. */
const DRIFT_MS = 80;

function element(url: string, ms: number) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  // A little into the frame, because browsers round.
  video.currentTime = (ms + 2) / 1000;
  return video;
}

const pictureOf = (video: HTMLVideoElement): Picture | null =>
  video.readyState >= 2 && video.videoWidth
    ? { image: video, width: video.videoWidth, height: video.videoHeight }
    : null;

/** Resolves once the element shows the place it was sent to. */
function settled(video: HTMLVideoElement): Promise<void> {
  if (!video.seeking && video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (!video.error && (video.seeking || video.readyState < 2)) return;
      for (const name of ["seeked", "loadeddata", "error"]) video.removeEventListener(name, check);
      resolve();
    };
    for (const name of ["seeked", "loadeddata", "error"]) video.addEventListener(name, check);
  });
}

function release(video: HTMLVideoElement) {
  video.pause();
  video.removeAttribute("src");
  video.load();
}

export class ElementFile implements SourceFile {
  private readonly url: string;
  private still: HTMLVideoElement | null = null;
  private stillMs = -1;

  constructor(url: string) {
    this.url = url;
  }

  held = (ms: number) => (this.still && this.stillMs === ms ? pictureOf(this.still) : null);

  async load(ms: number) {
    if (this.stillMs === ms) return;
    this.still ??= element(this.url, ms);
    this.stillMs = -1;
    this.still.currentTime = (ms + 2) / 1000;
    await settled(this.still);
    this.stillMs = ms;
  }

  stream = (ms: number): Stream => new ElementStream(this.url, ms);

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
  }
}

class ElementStream implements Stream {
  private readonly video: HTMLVideoElement;
  private last: { ms: number; at: number } | null = null;

  constructor(url: string, ms: number) {
    this.video = element(url, ms);
  }

  at(ms: number) {
    const { video, last } = this;
    const now = performance.now();
    if (last && now > last.at) {
      const speed = (ms - last.ms) / (now - last.at);
      if (video.paused && speed > 0) void video.play().catch(() => {});
      const rate = Math.min(16, Math.max(0.1, Math.round(speed * 20) / 20));
      if (Math.abs(video.playbackRate - rate) > 0.1) video.playbackRate = rate;
      const off = Math.abs(video.currentTime * 1000 - ms);
      if (off > DRIFT_MS * Math.max(1, rate) && !video.seeking) video.currentTime = ms / 1000;
    }
    if (!last || now - last.at > 200) this.last = { ms, at: now };
    return { picture: pictureOf(video), late: video.seeking };
  }

  ready = () => settled(this.video);
  close = () => release(this.video);
}
