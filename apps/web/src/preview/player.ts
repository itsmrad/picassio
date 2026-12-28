import {
  type Clip,
  ColorAdjust,
  clipAt,
  type ProjectDoc,
  projectDurationMs,
  sourceTimeMs,
} from "@picassio/core";
import { drawFrame, type FrameMedia, loadFonts, picturesAt, projectFonts } from "@picassio/render";
import { playback } from "../editor/playback.ts";
import type { Editor } from "../editor/store.ts";
import { view } from "../timeline/view.ts";
import { Files } from "./files.ts";
import type { Picture, SourceFile, Stream } from "./media.ts";
import { options, status } from "./options.ts";
import { Mixer, type Timing } from "./sound.ts";

type PictureClip = Parameters<FrameMedia["picture"]>[0];
type Wanted = ReturnType<typeof picturesAt>[number];

/** Clips are opened this long before they show, so that a cut does not wait. */
const OPEN_AHEAD_MS = 1500;
/**
 * A new round of a loop is prepared this long before the old one ends. Longer than a second, because
 * a tab in the background looks only once a second.
 */
const LOOP_AHEAD_S = 1.5;
/** From drawing a picture until it is on the screen. */
const SCREEN_MS = 1000 / 60;
/** Do not wait longer than this for slow files. Play, and let them come in later. */
const PATIENCE_MS = 5000;
/** A font that did not load is asked for again after this, then after twice as long, and so on. */
const FONT_RETRY_MS = 3500;
/** Longer waits than this are not worth it. An edit or a new connection still asks again. */
const LONGEST_FONT_RETRY_MS = 60_000;

/** The frame that shows at a time. Times are rounded to milliseconds, so allow for that. */
export const frameAt = (ms: number, fps: number) => Math.floor(((ms + 0.6) * fps) / 1000);

/** The last moment with a picture, or 0. */
export function lastFrameMs(doc: ProjectDoc): number {
  const { fps } = doc.canvas;
  const frames = Math.ceil(((projectDurationMs(doc) - 0.5) * fps) / 1000);
  return (Math.max(0, frames - 1) * 1000) / fps;
}

/** One uninterrupted piece of playing: from a start, to the end or to where a loop starts again. */
class Round {
  readonly timing: Timing;
  /** Infinity: plays to the end of the project, wherever that is by then. */
  readonly endMs: number;
  readonly mixer: Mixer | null;
  private readonly files: Files;
  private readonly streams = new Map<string, { file: SourceFile; stream: Stream }>();
  private closed = false;

  constructor(context: AudioContext | null, files: Files, timing: Timing, endMs: number) {
    this.timing = timing;
    this.endMs = endMs;
    this.files = files;
    this.mixer = context && new Mixer(context, timing, (id) => files.media.ready(id));
  }

  /** Opens what shows now or soon, and closes what is over. */
  prepare(doc: ProjectDoc, nowMs: number) {
    const showing = new Map(picturesAt(doc, nowMs).map((w) => [w.clip.id, w]));
    const until = Math.min(this.endMs, nowMs + OPEN_AHEAD_MS * Math.max(1, this.timing.rate));
    for (const track of doc.tracks) {
      if (track.hidden || track.kind === "audio") continue;
      for (const clip of track.clips) {
        if (clip.startMs > until) break;
        if (clip.startMs <= nowMs || !isPicture(clip)) continue;
        const { fps } = doc.canvas;
        const firstMs = (Math.ceil(((clip.startMs - 0.6) * fps) / 1000) * 1000) / fps;
        const sourceMs = clip.type === "video" ? sourceTimeMs(clip, firstMs) : 0;
        if (!showing.has(clip.id)) showing.set(clip.id, { clip, sourceMs });
      }
    }
    for (const { clip, sourceMs } of showing.values()) {
      if (clip.type === "image") this.files.stills.ready(clip.assetId)?.catch(() => {});
      else this.streamOf(clip, sourceMs);
    }
    for (const [id, { stream }] of this.streams) {
      if (showing.has(id)) continue;
      stream.close();
      this.streams.delete(id);
    }
  }

  private streamOf(clip: PictureClip, sourceMs: number): Stream | null {
    const { media } = this.files;
    const before = this.streams.get(clip.id);
    // The parts of a copy are deleted some time after it is whole. Then the copy goes on.
    const isGone = before?.stream.failed && media.get(clip.assetId) !== before.file;
    if (before && !isGone) return before.stream;
    if (this.closed) return null;
    media.ready(clip.assetId)?.catch(() => {});
    const file = media.get(clip.assetId);
    if (!file) return null;
    before?.stream.close();
    const speed = clip.type === "video" ? clip.speed * this.timing.rate : 1;
    const stream = file.stream(Math.max(0, sourceMs), speed);
    this.streams.set(clip.id, { file, stream });
    return stream;
  }

  picture = (clip: PictureClip, sourceMs: number) => {
    if (clip.type === "image") return { picture: this.files.stills.get(clip.assetId), late: false };
    return this.streamOf(clip, sourceMs)?.at(sourceMs) ?? { picture: null, late: true };
  };

  /** Resolves when the first picture and the first sound are here. */
  async ready(doc: ProjectDoc) {
    const { startMs } = this.timing;
    const pictures = picturesAt(doc, startMs).map(async ({ clip, sourceMs }) => {
      if (clip.type === "image") return this.files.stills.ready(clip.assetId);
      await this.files.media.ready(clip.assetId);
      await this.streamOf(clip, sourceMs)?.ready(sourceMs);
    });
    await Promise.allSettled([...pictures, this.mixer?.ready()]);
  }

  close() {
    this.closed = true;
    this.mixer?.stop();
    for (const { stream } of this.streams.values()) stream.close();
    this.streams.clear();
  }
}

const isPicture = (clip: Clip): clip is PictureClip =>
  clip.type === "video" || clip.type === "image";

export interface PlayerStats {
  drawn: number;
  /** Frames that were never shown because the screen or the machine was too slow. */
  skipped: number;
  /** Frames drawn with an older picture, because the right one was not decoded yet. */
  late: number;
}

/**
 * Draws the project on a canvas. While it plays, the audio clock decides the time and the picture
 * follows. While it stands still, it draws exactly the frame that was asked for.
 */
export class Player {
  readonly stats: PlayerStats = { drawn: 0, skipped: 0, late: 0 };
  private readonly editor: Editor;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly files = new Files(() => this.redraw());
  private readonly stops: Array<() => void> = [];
  private audio: AudioContext | null = null;
  /** The audio clock minus the page's clock, in seconds. */
  private audioAhead = Number.NEGATIVE_INFINITY;
  private resting = 0;
  private fontRetry = 0;
  /** Waits for its first picture and sound. */
  private opening: Round | null = null;
  private round: Round | null = null;
  private nextRound: Round | null = null;
  /** Goes up with every start and stop, so a start that was still waiting gives up. */
  private turn = 0;
  private animation = 0;
  private timer = 0;
  private shownFrame = -1;
  private filmed: { doc: ProjectDoc; picking: string; alone: ProjectDoc } | null = null;
  private alone: { doc: ProjectDoc; solo: string | null; heard: ProjectDoc } | null = null;
  /** The time this player set itself. Any other change of the time is somebody seeking. */
  private ownMs = -1;
  private stale = false;
  private settling = false;
  private closed = false;

  constructor(editor: Editor, canvas: HTMLCanvasElement) {
    this.editor = editor;
    this.canvas = canvas;
    this.context = canvas.getContext("2d", { alpha: false })!;
    let { doc } = editor.getState();
    this.loadFonts(doc);
    this.stops.push(
      editor.subscribe((s) => {
        if (s.doc === doc) return;
        doc = s.doc;
        this.loadFonts(doc);
        this.sound();
        this.redraw();
      }),
      playback.subscribe(
        (s) => [s.playing, s.rate] as const,
        () => this.follow(),
        {
          equalityFn: (a, b) => a[0] === b[0] && a[1] === b[1],
        },
      ),
      playback.subscribe(
        (s) => s.timeMs,
        (ms) => {
          if (ms === this.ownMs) return;
          if (playback.getState().playing) this.follow();
          else this.redraw();
        },
      ),
      view.subscribe(
        (s) => s.peekMs,
        () => this.redraw(),
      ),
      options.subscribe(
        (s) => [s.loop, s.range],
        () => {
          this.nextRound?.close();
          this.nextRound = null;
          if (this.round && this.round.endMs !== Number.POSITIVE_INFINITY) this.follow();
        },
        { equalityFn: (a, b) => a[0] === b[0] && a[1] === b[1] },
      ),
      options.subscribe(
        (s) => s.picking,
        () => this.redraw(),
      ),
      options.subscribe(
        (s) => s.solo,
        () => this.sound(),
      ),
    );
    const online = () => this.loadFonts(this.doc);
    window.addEventListener("online", online);
    this.stops.push(() => window.removeEventListener("online", online));
    onScreen = this;
    // Another layout brings another player, which goes on with what was playing.
    if (playback.getState().playing) this.follow();
    else this.redraw();
  }

  private get doc(): ProjectDoc {
    const { doc } = this.editor.getState();
    const { picking } = options.getState();
    if (!picking) return doc;
    if (this.filmed?.doc !== doc || this.filmed.picking !== picking) {
      this.filmed = { doc, picking, alone: asFilmed(doc, picking) };
    }
    return this.filmed.alone;
  }

  /** The colour on the screen at a place, as fractions of the picture. */
  colorAt(x: number, y: number): string {
    const { width, height } = this.canvas;
    // The middle of a few pixels, because film has specks. A copy, so that the canvas stays fast.
    const size = 7;
    const copy = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true })!;
    const from = (at: number, length: number) =>
      Math.min(Math.max(0, length - size), Math.max(0, Math.round(at * length - size / 2)));
    copy.drawImage(this.canvas, -from(x, width), -from(y, height));
    const { data } = copy.getImageData(0, 0, size, size);
    const middle = (channel: number) =>
      data.filter((_, i) => i % 4 === channel).sort()[(size * size) >> 1]!;
    return `#${[0, 1, 2].map((c) => middle(c).toString(16).padStart(2, "0")).join("")}`;
  }

  /** The project with every track but one silent while someone listens to just that one. */
  private get heard(): ProjectDoc {
    const { doc } = this;
    const { solo } = options.getState();
    if (!doc.tracks.some((t) => t.id === solo)) return doc;
    if (this.alone?.doc !== doc || this.alone.solo !== solo) {
      const tracks = doc.tracks.map((t) => ({ ...t, muted: t.id !== solo }));
      this.alone = { doc, solo, heard: { ...doc, tracks } };
    }
    return this.alone.heard;
  }

  private loadFonts(doc: ProjectDoc, retryMs = FONT_RETRY_MS) {
    clearTimeout(this.fontRetry);
    // One by one, so that no text waits for the large font of another.
    const loads = Array.from(projectFonts(doc), (need) =>
      loadFonts([need]).finally(() => this.redraw()),
    );
    Promise.all(loads).catch(() => {
      if (this.closed || doc !== this.doc) return;
      if (!navigator.onLine || retryMs > LONGEST_FONT_RETRY_MS) return;
      // An earlier round that was still loading may have set one.
      clearTimeout(this.fontRetry);
      this.fontRetry = window.setTimeout(() => this.loadFonts(doc, retryMs * 2), retryMs);
    });
  }

  /** Size of the canvas in screen pixels. */
  resize(width: number, height: number) {
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.shownFrame = -1;
    this.redraw();
  }

  /** Call with every change to the files of the project. What is made by now is opened. */
  know(assets: Parameters<Files["know"]>[0]) {
    this.files.know(assets);
    this.files.media.leaveParts();
    this.sound();
    this.redraw();
  }

  // Standing still --------------------------------------------------------------------------------

  /** Draws the current moment again, now if everything for it is in memory. */
  redraw() {
    if (this.closed || this.round) return;
    this.stale = true;
    if (!this.settling) void this.settle();
  }

  private stillOf = (clip: PictureClip, sourceMs: number): Picture | null =>
    clip.type === "image"
      ? this.files.stills.get(clip.assetId)
      : (this.files.media.get(clip.assetId)?.held(sourceMs) ?? null);

  private async settle() {
    this.settling = true;
    while (this.stale && !this.closed && !this.round) {
      this.stale = false;
      const { doc } = this;
      const { frame, ms } = this.frameOn(view.getState().peekMs ?? playback.getState().timeMs);
      const wanted = picturesAt(doc, ms);
      if (wanted.some((w) => !this.stillOf(w.clip, w.sourceMs))) {
        const slow = setTimeout(() => status.setState({ waiting: true }), 300);
        const loads = await this.loadStills(wanted);
        clearTimeout(slow);
        if (this.closed || this.round) break;
        status.setState({ waiting: false });
        const isMissing = wanted.some((w) => !this.stillOf(w.clip, w.sourceMs));
        if (isMissing || loads.some((l) => l.status === "rejected")) this.tryAgain();
      }
      // While someone scrubs, a newer moment may be waiting. Show this one anyway: it is on the way.
      this.draw(doc, ms, frame, this.stillOf);
      await new Promise(requestAnimationFrame);
    }
    this.settling = false;
  }

  private frameOn(wantedMs: number): { frame: number; ms: number } {
    const { doc } = this;
    const { fps } = doc.canvas;
    const frame = Math.max(0, frameAt(Math.min(wantedMs, lastFrameMs(doc)), fps));
    return { frame, ms: (frame * 1000) / fps };
  }

  /** The picture at the playhead as a PNG, at the size of the project. */
  async snapshot(): Promise<Blob | null> {
    const still = await this.stillAt(this.doc, playback.getState().timeMs);
    return still?.convertToBlob({ type: "image/png" }) ?? null;
  }

  /** One moment of this project, or of a project made from it, such as its cover. */
  async stillAt(doc: ProjectDoc, atMs: number): Promise<OffscreenCanvas | null> {
    if (projectDurationMs(this.doc) === 0) return null;
    const { ms } = this.frameOn(atMs);
    await loadFonts(projectFonts(doc));
    const pictures = picturesAt(doc, ms);
    const failed = (await this.loadStills(pictures)).find((l) => l.status === "rejected");
    if (failed) throw failed.reason;
    if (pictures.some((w) => !this.stillOf(w.clip, w.sourceMs))) {
      throw new NotHereYet();
    }
    const canvas = new OffscreenCanvas(doc.canvas.width, doc.canvas.height);
    drawFrame(canvas.getContext("2d")!, doc, ms, { picture: this.stillOf });
    return canvas;
  }

  /**
   * While one file loads, the copy of another can take over from its original, and has no picture
   * yet. Then this loads them again.
   */
  private async loadStills(wanted: Wanted[]) {
    const { stills, media } = this.files;
    const load = async ({ clip, sourceMs }: Wanted) => {
      if (clip.type === "image") return stills.ready(clip.assetId);
      const file = await media.ready(clip.assetId);
      await file?.load(sourceMs);
      return file;
    };
    for (;;) {
      const loads = await Promise.allSettled(wanted.map(load));
      const replaced = wanted.some(({ clip }, i) => {
        const now = (clip.type === "image" ? stills : media).get(clip.assetId);
        const load = loads[i]!;
        return load.status === "fulfilled" && load.value && now && load.value !== now;
      });
      if (!replaced || this.closed) return loads;
    }
  }

  /** A file is not there yet. It may still be on its way from an upload. */
  private tryAgain() {
    clearTimeout(this.resting);
    this.resting = window.setTimeout(() => this.redraw(), 3500);
  }

  private draw(doc: ProjectDoc, ms: number, frame: number, picture: FrameMedia["picture"]) {
    const missing = new Set<string>();
    drawFrame(this.context, doc, ms, {
      picture: (clip, sourceMs) => {
        const found = picture(clip, sourceMs);
        if (found) return found;
        missing.add(clip.assetId);
        return this.files.standIn(clip.assetId, sourceMs);
      },
    });
    const problem = this.problemAt(doc, ms, missing);
    if (problem !== status.getState().problem) status.setState({ problem });
    this.shownFrame = frame;
    this.canvas.dataset.frame = String(frame);
  }

  /** What to tell people when something at this moment cannot be shown or heard. */
  private problemAt(doc: ProjectDoc, ms: number, missing: Set<string>): string | null {
    const used = [
      ...picturesAt(doc, ms).map((w) => w.clip),
      ...doc.tracks.flatMap((t) => (t.muted ? [] : (clipAt(t, ms) ?? []))),
    ];
    for (const clip of used) {
      const problem =
        "assetId" in clip && this.files.problemOf(clip.assetId, missing.has(clip.assetId));
      if (problem) return problem;
    }
    return null;
  }

  // Playing ---------------------------------------------------------------------------------------

  /** Does what the playback state says, from the time it says. */
  private follow() {
    this.halt();
    const { playing, rate, timeMs } = playback.getState();
    if (!playing) {
      // Stand on the frame that shows, not somewhere inside it.
      const { fps } = this.doc.canvas;
      if (timeMs === this.ownMs && !Number.isInteger(timeMs)) {
        this.setTime(Math.round((frameAt(timeMs, fps) * 1000) / fps));
      }
      const { turn } = this;
      // After the last sound has faded. A device that is not used costs battery.
      setTimeout(() => turn === this.turn && void this.audio?.suspend().catch(() => {}), 200);
      this.redraw();
      return;
    }
    if (projectDurationMs(this.doc) === 0) return playback.getState().pause();
    if (rate > 0) void this.start(timeMs, rate);
    else this.rewind(timeMs, rate);
  }

  private halt() {
    this.turn++;
    cancelAnimationFrame(this.animation);
    clearInterval(this.timer);
    this.opening?.close();
    this.round?.close();
    this.nextRound?.close();
    this.opening = null;
    this.round = null;
    this.nextRound = null;
    status.setState({ waiting: false });
  }

  /** Where playing from a moment begins, and where it ends when it loops. */
  private limits(fromMs: number): { startMs: number; endMs: number; again: number } {
    const { loop, range } = options.getState();
    const duration = projectDurationMs(this.doc);
    if (!loop) {
      const startMs = fromMs >= lastFrameMs(this.doc) ? 0 : fromMs;
      return { startMs, endMs: Number.POSITIVE_INFINITY, again: 0 };
    }
    const again = Math.min(range?.startMs ?? 0, lastFrameMs(this.doc));
    const endMs = Math.max(again + 100, Math.min(range?.endMs ?? duration, duration));
    const inside = fromMs >= again && fromMs < endMs - 1;
    return { startMs: inside ? fromMs : again, endMs, again };
  }

  private async start(fromMs: number, rate: number) {
    const { turn, doc } = this;
    const { startMs, endMs } = this.limits(fromMs);
    const audio = await this.openAudio();
    if (turn !== this.turn) return;
    const round = new Round(audio, this.files, { startMs, startAt: null, rate }, endMs);
    this.opening = round;
    round.prepare(doc, startMs);
    round.mixer?.update(this.heard, startMs, endMs);
    const slow = setTimeout(() => status.setState({ waiting: true }), 300);
    await Promise.race([round.ready(doc), sleep(PATIENCE_MS)]);
    clearTimeout(slow);
    if (turn !== this.turn) return;
    status.setState({ waiting: false });
    round.timing.startAt = this.now() + 0.05;
    this.opening = null;
    this.round = round;
    // The sound device may have started, or stopped, while the files were opened.
    if (this.changeClock()) return;
    this.sound();
    this.timer = window.setInterval(() => this.sound(), 250);
    this.animation = requestAnimationFrame(this.tick);
  }

  /** Without a working sound device the normal clock takes over, and there is no sound. */
  private async openAudio(): Promise<AudioContext | null> {
    if (!this.audio) {
      this.audio = new AudioContext({ sampleRate: 48_000, latencyHint: "interactive" });
      this.audio.onstatechange = () => this.changeClock();
    }
    if (this.audio.state !== "running") {
      await Promise.race([this.audio.resume().catch(() => {}), sleep(500)]);
    }
    return this.audio.state === "running" ? this.audio : null;
  }

  /**
   * Headphones were unplugged, or a call came in: starts again on the clock that runs now. Does
   * nothing when the round already plays on the right clock.
   */
  private changeClock(): boolean {
    const { round, audio } = this;
    if (!round || (round.mixer !== null) === (audio?.state === "running")) return false;
    this.follow();
    return true;
  }

  /** Seconds on the clock that sound is planned on. */
  private now = () =>
    this.audio?.state === "running" ? this.audio.currentTime : performance.now() / 1000;

  /**
   * What is heard at a moment of the page's clock, in seconds of the audio clock. The browser
   * reports this with a few milliseconds of noise, which would make frames uneven, so it is evened out.
   */
  private heardAt(pageMs: number): number {
    const { audio } = this;
    if (audio?.state !== "running") return pageMs / 1000;
    const { contextTime = 0, performanceTime = 0 } = audio.getOutputTimestamp();
    const nowMs = performance.now();
    let ahead = contextTime - performanceTime / 1000;
    const waiting = audio.currentTime - (nowMs / 1000 + ahead);
    if (!performanceTime || waiting < -0.05 || waiting > 1) {
      ahead = audio.currentTime - (audio.outputLatency || audio.baseLatency || 0) - nowMs / 1000;
    }
    const off = ahead - this.audioAhead;
    this.audioAhead = Math.abs(off) > 0.04 ? ahead : this.audioAhead + off * 0.05;
    return pageMs / 1000 + this.audioAhead;
  }

  private timeOf = ({ timing }: Round, at: number) =>
    timing.startMs + Math.max(0, at - timing.startAt!) * 1000 * timing.rate;

  /** Goes to the next round of a loop when that is what is heard. */
  private moveOn(heard: number) {
    if (!this.nextRound || heard < this.nextRound.timing.startAt!) return;
    this.round!.close();
    this.round = this.nextRound;
    this.nextRound = null;
    this.shownFrame = -1;
  }

  private tick = (pageMs: number) => {
    // A hidden tab comes here from a timer, while an older request still waits for the screen.
    cancelAnimationFrame(this.animation);
    this.animation = requestAnimationFrame(this.tick);
    const { doc } = this;
    const heard = this.heardAt(pageMs + SCREEN_MS);
    this.moveOn(heard);
    const round = this.round!;
    const { fps } = doc.canvas;
    const ms = this.timeOf(round, heard);
    if (round.endMs === Number.POSITIVE_INFINITY && ms >= projectDurationMs(doc)) {
      this.setTime(projectDurationMs(doc));
      return playback.getState().pause();
    }
    const nowMs = Math.min(ms, round.endMs - 1);
    this.setTime(nowMs);
    round.prepare(doc, nowMs);
    const frame = frameAt(Math.min(nowMs, lastFrameMs(doc)), fps);
    if (frame === this.shownFrame) return;
    const gone = Math.round(frame - this.shownFrame - Math.max(1, (round.timing.rate * fps) / 60));
    if (this.shownFrame >= 0 && gone > 0) this.stats.skipped += gone;
    let late = false;
    this.draw(doc, (frame * 1000) / fps, frame, (clip, sourceMs) => {
      const shown = round.picture(clip, sourceMs);
      late ||= shown.late;
      return shown.picture;
    });
    this.stats.drawn++;
    if (late) {
      this.stats.late++;
      // Look again at the next chance, not only when the next frame is due.
      this.shownFrame = frame - 1;
    }
  };

  /** Keeps sound planned ahead. Runs on a timer, because a hidden tab draws nothing but still plays. */
  private sound() {
    if (!this.round) return;
    this.moveOn(this.heardAt(performance.now()));
    const { round, doc, heard } = this;
    const now = this.now();
    round.mixer?.update(heard, this.timeOf(round, now), round.endMs);
    this.nextRound?.mixer?.update(heard, this.nextRound.timing.startMs, this.nextRound.endMs);
    if (round.endMs === Number.POSITIVE_INFINITY) {
      if (document.hidden && this.timeOf(round, now) >= projectDurationMs(doc)) {
        this.tick(performance.now());
      }
      return;
    }
    const { startMs, rate, startAt } = round.timing;
    const endAt = startAt! + (round.endMs - startMs) / 1000 / rate;
    if (this.nextRound || endAt - now > LOOP_AHEAD_S) return;
    const { again, endMs } = this.limits(-1);
    const mixing = round.mixer ? this.audio : null;
    // This may come too late for the start. Then it joins where the loop would be by now.
    const late = now < endAt ? 0 : now + 0.05 - endAt;
    const from = again + ((late * 1000 * rate) % (endMs - again));
    const timing = { startMs: from, startAt: endAt + late, rate };
    this.nextRound = new Round(mixing, this.files, timing, endMs);
    this.nextRound.prepare(doc, from);
    this.nextRound.mixer?.update(heard, from, endMs);
  }

  private setTime(timeMs: number) {
    this.ownMs = timeMs;
    playback.setState({ timeMs });
  }

  /** Backwards: no sound, and as many pictures as can be read in time. */
  private rewind(fromMs: number, rate: number) {
    const startedAt = performance.now();
    const step = () => {
      const ms = fromMs + (performance.now() - startedAt) * rate;
      this.setTime(Math.max(0, ms));
      this.redraw();
      if (ms <= 0) return playback.getState().pause();
      this.animation = requestAnimationFrame(step);
    };
    this.animation = requestAnimationFrame(step);
  }

  close() {
    this.closed = true;
    if (onScreen === this) onScreen = null;
    this.halt();
    clearTimeout(this.resting);
    clearTimeout(this.fontRetry);
    for (const stop of this.stops) stop();
    status.setState({ waiting: false, problem: null });
    this.files.close();
    void this.audio?.close();
  }
}

let onScreen: Player | null = null;

/**
 * The picture at the playhead as a PNG at the size of the project, without handles or guides.
 * `null` when the project is empty. Fails when a file for it cannot be opened.
 */
export const currentFrame = async (): Promise<Blob | null> => onScreen?.snapshot() ?? null;

/** A file is still being uploaded or prepared. */
export class NotHereYet extends Error {}

/** The same for another moment, and for a project made from the open one. */
export const stillAt = async (doc: ProjectDoc, atMs: number) =>
  (await onScreen?.stillAt(doc, atMs)) ?? null;

export const colorAt = (x: number, y: number) => onScreen?.colorAt(x, y) ?? null;

/** The project with nothing but one clip, without what was done to its colours. */
function asFilmed(doc: ProjectDoc, clipId: string): ProjectDoc {
  const tracks = doc.tracks.flatMap((track) => {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip?.type !== "video" && clip?.type !== "image") return [];
    const { opacity: _, ...keyframes } = clip.transform.keyframes;
    const transform = { ...clip.transform, opacity: 1, keyframes };
    const color = ColorAdjust.parse({});
    const plain = { ...clip, transform, color, removeColor: null, transitionIn: null };
    return [{ ...track, hidden: false, clips: [plain] }];
  });
  return { ...doc, tracks };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
