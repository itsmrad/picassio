import {
  applyOps,
  type CaptionLanguage,
  clipEnd,
  isSourced,
  type Op,
  type ProjectDoc,
  projectDurationMs,
  type SpokenWord,
  spokenWords,
  type Track,
  type Transcripts,
  wordsOf,
} from "@picassio/core";
import type { Asset } from "../assets/service.ts";
import type { Looks, OfferItem } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import type { Impossible, Viewer } from "../films/possible.ts";
import type { Services } from "../services.ts";
import type { Translated } from "../smart/translate.ts";
import { orRefuse } from "./draft.ts";
import { clipRefs, Refs } from "./refs.ts";
import { clock, sec, type Time, toMs } from "./time.ts";
import { isBeingMade } from "./tools/waiting.ts";
import { quoted } from "./view.ts";

export interface SessionOptions {
  ownerId: string;
  projectId: string;
  /** Edits with the same group are undone together. */
  groupId: string;
  /** The job that writes the answer, so that money it set aside is given back if it dies. */
  jobId?: string;
  /** Put before each entry in the history, for programs that connect from outside. */
  actor?: string;
  /** Used by a program, whose tools have to answer within a minute. */
  isProgram?: boolean;
  /** Whose subscription pays for the thinking, such as "Claude Code". */
  subscription?: string;
  /** Lets it use the owner's files from outside the project too, when it asks for one. */
  ownLibrary?: boolean;
  /** Name of the automatic version saved before the first edit. Without it, none is saved. */
  versionName?: string;
  /** What the user wrote in this chat, to know what the words of a video may claim. */
  asked?: string;
  /** Looks at what was made, and knows nothing of this chat. */
  viewer?: Viewer;
  /** Collect the edits for review instead of making them. */
  propose?: boolean;
  /** What undo may take back, newest first. Without it, whatever is newest at that moment. */
  undoable?: number[];
  /** The undo was already done, before an interruption. */
  hasUndone?: boolean;
  /** The groups of earlier tries at the same message. */
  earlierTries?: string[];
  /** What the user agreed to pay for this work. */
  budget?: { id: string; limitUsd: number; items: OfferItem[]; createdAt: Date };
  /** How everything made for the newest plan has to look. */
  looks?: Looks;
  /** The same for the plan that is on the screen or was declined, for one that changes it. */
  looksBefore?: Looks;
  /** The groups of the answers before this one, with every try. */
  earlierAnswers?: string[];
  /** Files that earlier answers looked at, and that the person was shown. */
  seenBefore?: string[];
  /** A film is made after a plan, is not complete yet, and the user has not asked for anything else since. */
  isBuilding?: boolean;
  /** The person stopped the work, and has not said since that it may go on. */
  isStopped?: boolean;
  /** A plan is on the screen that they have not agreed to yet. */
  waitsForYes?: boolean;
}

/** Most that the tools may cost for one message without an agreed plan, besides the answer itself. */
export const MEDIA_LIMIT_USD = 1;
/** What is made for an answer is counted apart from the answer, which has a limit of its own. */
export const mediaRun = (groupId: string) => `${groupId}-media`;

/**
 * One helper's hold on a project: what it last saw, and the edits it makes. It builds edits from
 * the copy it holds, and the server refuses them if a person has changed the same things since.
 */
export class EditSession {
  doc!: ProjectDoc;
  revision = 0;
  name = "";
  /** The owner's files that this project can use, newest first. */
  library: Asset[] = [];
  readonly options: SessionOptions;
  readonly services: Services;
  /** Nothing is ordered while a plan waits for its yes, or once the money is used. */
  waitsForYes: boolean;
  isOverLimit = false;
  /** Pictures taken out of clips, by clip and time. */
  readonly moments = new Map<string, string>();
  /** How long this answer waited for files, and whether it was told to end instead. */
  waitedMs = 0;
  isToldToEnd = false;
  /** Files it asked about, and whether they were still open when it heard of them last. */
  private readonly followed = new Map<string, boolean>();
  /** Clips whose pictures it saw. */
  readonly seen: Set<string>;
  /** Edits waiting for review. Only filled when proposing. */
  proposed: Op[] = [];
  proposedLabels: string[] = [];
  /** Translated captions that are paid for, also when the edit with them clashed. */
  readonly translated = new Map<CaptionLanguage, Translated>();
  /** Films with shots that nobody has watched since they were filmed. */
  readonly filmed = new Set<string>();
  /** Clips of a video model in which something could never happen, with what that is. */
  readonly flawed = new Map<string, Impossible[]>();
  /** Every edit so far, in words for people. */
  readonly made: string[] = [];
  /** Tells the person how far a tool is while it works. */
  tell?: (text: string) => Promise<void>;
  private transcripts: Transcripts = new Map();
  private edited = false;
  private undoable: number[] | undefined;
  private outdated = false;
  private wasRead = false;
  private queue: Promise<unknown> = Promise.resolve();

  /** Ordered by this run itself. Any other order for this message came from a worker that lost its job. */
  private readonly ordered = new Set<string>();

  private constructor(services: Services, options: SessionOptions) {
    this.services = services;
    this.options = options;
    this.undoable = options.undoable && [...options.undoable];
    this.waitsForYes = !!options.waitsForYes;
    this.seen = new Set(options.seenBefore);
  }

  static async open(services: Services, options: SessionOptions) {
    const session = new EditSession(services, options);
    await session.reload();
    return session;
  }

  /** Reads the newest state. A proposal in progress keeps building on its own draft. */
  async reload() {
    const { projects } = this.services;
    const { projectId, ownerId, propose } = this.options;
    const project = await projects.get(projectId, ownerId);
    if (!propose || !this.proposed.length) {
      this.doc = project.doc;
      this.revision = project.revision;
    }
    this.name = project.name;
    await this.reloadFiles();
  }

  /** Files that were made or prepared meanwhile. The project stays as it was read. */
  async reloadFiles() {
    const { assets } = this.services;
    const { projectId, ownerId } = this.options;
    const [added, used] = await Promise.all([
      assets.list(ownerId, { projectId }),
      assets.getMany(Object.keys(this.doc.assets), ownerId),
    ]);
    const byId = new Map([...added, ...used].map((a) => [a.id, a]));
    this.library = [...byId.values()];
    this.transcripts = new Map(
      this.library.flatMap((a) => (a.transcript ? [[a.id, wordsOf(a.transcript)]] : [])),
    );
  }

  /** Reads the newest state for the model, so that it can plan again after a clash. */
  async readAgain() {
    const before = this.revision;
    await this.reload();
    // Edits asked for together with this were planned before anyone saw the change.
    if (this.revision !== before) this.outdated = true;
    this.wasRead = true;
  }

  /** What a model plans from now on is based on what it has read until now. */
  nextStep() {
    if (this.wasRead) this.outdated = false;
    this.wasRead = false;
  }

  /** After a clash, the other edits planned on the same old project would hit the wrong place. */
  refuseIfOutdated() {
    if (this.outdated) throw changedMeanwhile();
  }

  get isOutdated() {
    return this.outdated;
  }

  /** For a program that plans outside: refuses what it planned on another revision. */
  refuseIfNot(revision: number | undefined) {
    if (revision !== this.revision) throw changedMeanwhile();
  }

  /** Someone else's change came before ours, so times the model has in mind may be wrong now. */
  private noticeOthers(base: number) {
    if (this.revision > base + 1) this.outdated = true;
  }

  /** Tools may be called at the same time, but each must see what the one before it did. */
  inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  /** Waits for a tool that is still at work, because an edit being saved cannot be called back. */
  async settled() {
    await this.queue;
  }

  /** What this message may cost, besides the answer itself: what the user agreed to, or the usual limit. */
  get limitUsd() {
    return this.options.budget?.limitUsd ?? MEDIA_LIMIT_USD;
  }
  get mediaSpend() {
    const { budget, groupId } = this.options;
    const limit = budget ? { budgetId: budget.id } : { runLimitUsd: MEDIA_LIMIT_USD };
    return { runId: mediaRun(groupId), ...limit };
  }

  mediaSpent() {
    const { budget, groupId } = this.options;
    const { spending } = this.services;
    return budget ? spending.budgetTotal(budget.id) : spending.runTotal(mediaRun(groupId));
  }

  /** The chat goes on when files are ready, but only with work that a person agreed to. */
  get goesOnByItself() {
    const { budget, propose, actor, isStopped } = this.options;
    return !!budget && !propose && !actor && !isStopped && !this.waitsForYes && !this.isOverLimit;
  }

  follow(assetId: string, isOpen: boolean) {
    this.followed.set(assetId, isOpen);
  }

  /** Files that this answer leaves behind: still being made, or ready without it knowing. */
  async leftOpen(before: string[]) {
    if (!this.goesOnByItself) return [];
    await this.reloadFiles();
    const mine = new Set([
      ...before,
      ...this.startedMedia.map((a) => a.id),
      ...this.mediaOfEarlierTries.filter(isBeingMade).map((a) => a.id),
      ...this.followed.keys(),
    ]);
    const left = this.library.filter(({ id, status }) => {
      const isKnown = this.followed.get(id) === false || !!this.doc.assets[id];
      // An upload can be left unfinished for ever.
      return mine.has(id) && !isKnown && status !== "uploading";
    });
    return left.map((a) => a.id);
  }

  /** What was started for this message, also before an interruption. */
  get startedMedia() {
    return this.mediaOf([this.options.groupId]);
  }

  addOrdered(asset: Asset) {
    this.ordered.add(asset.id);
    this.library.unshift(asset);
  }

  /** The same order from another run of this answer, which a model that starts again would repeat. */
  async orderedAlready({ name, prompt }: { name?: string; prompt: string }) {
    // The other run may have ordered it a moment ago.
    await this.reloadFiles();
    return this.startedMedia.find((a) => {
      const { request } = (a.generation ?? {}) as { request?: { prompt?: string } };
      const isSame = a.name === name && request?.prompt === prompt;
      return isSame && a.status !== "failed" && !this.ordered.has(a.id);
    });
  }

  /** What earlier tries at this message made or are still making. It is paid for. */
  get mediaOfEarlierTries() {
    return this.mediaOf(this.options.earlierTries ?? []).filter((a) => a.status !== "failed");
  }

  /** Made or still being made for this chat, but not on the timeline. It is paid for. */
  get mediaNotPlaced() {
    const { groupId, earlierAnswers = [] } = this.options;
    return this.mediaOf([groupId, ...earlierAnswers]).filter(
      (a) => a.kind !== "image" && a.status !== "failed" && !this.doc.assets[a.id],
    );
  }

  private mediaOf(groupIds: string[]) {
    const runs = groupIds.map(mediaRun);
    return this.library.filter((a) =>
      runs.includes((a.generation?.context as { runId?: string } | undefined)?.runId ?? ""),
    );
  }

  /** Exports started for this message, also before an interruption. */
  startedExports() {
    return this.exportsOf([this.options.groupId]);
  }

  /** What earlier tries at this message exported or are still exporting. */
  async exportsOfEarlierTries() {
    const exports = await this.exportsOf(this.options.earlierTries ?? []);
    return exports.filter((job) => !["failed", "cancelled"].includes(job.status));
  }

  private async exportsOf(groupIds: string[]) {
    if (!groupIds.length) return [];
    const { ownerId, projectId } = this.options;
    const exports = await this.services.jobs.list(ownerId, projectId, "export");
    return exports.filter((job) => groupIds.includes(job.payload.runId as string));
  }

  get durationMs() {
    return projectDurationMs(this.doc);
  }
  get clips() {
    return clipRefs(this.doc);
  }
  get tracks() {
    return new Refs(
      "track",
      this.doc.tracks.map((t) => t.id),
    );
  }
  get assets() {
    return new Refs(
      "file",
      this.library.map((a) => a.id),
      this.library.map((a) => [a.id, a.name]),
    );
  }

  /** A file of the project, or else one of the owner's library if this helper may use that. */
  async file(ref: string): Promise<Asset> {
    try {
      const id = this.assets.find(ref);
      return this.library.find((a) => a.id === id)!;
    } catch (error) {
      if (!this.options.ownLibrary || !(error instanceof AppError)) throw error;
      const found = await this.inLibrary(ref.trim());
      if (found) return found;
      const more = "Call list_files for the user's other files.";
      throw new AppError(422, "unknown_ref", `${error.message} ${more}`);
    }
  }

  private async inLibrary(ref: string): Promise<Asset | undefined> {
    const { assets } = this.services;
    const { ownerId } = this.options;
    const [byId] = await assets.getMany([ref], ownerId);
    const named = byId ? [byId] : await assets.list(ownerId, { search: ref });
    const usable = named.filter((a) => (byId || a.name === ref) && isUsable(a));
    if (usable.length < 2) return usable[0];
    throw new AppError(
      422,
      "unknown_ref",
      `${usable.length} files have the name "${ref}". Use the id from list_files.`,
    );
  }

  clip(ref: string) {
    const id = this.clips.find(ref);
    for (const track of this.doc.tracks) {
      const clip = track.clips.find((c) => c.id === id);
      if (clip) return { clip, track };
    }
    throw new AppError(404, "not_found", `No clip "${ref}".`);
  }

  track(ref: string) {
    // People and models also use the name shown in the editor, or what the track is for.
    const named = this.doc.tracks.filter(
      (t) => t.role === ref.toLowerCase() || t.name.toLowerCase() === ref.toLowerCase(),
    );
    const id = named.length === 1 ? named[0]!.id : this.tracks.find(ref);
    return this.doc.tracks.find((t) => t.id === id)!;
  }

  /** What a name means in a mix: "music" is all music, on however many tracks it lies. */
  tracksCalled(ref: string): Track[] {
    const all = this.doc.tracks.filter((t) => t.role === ref.toLowerCase());
    return all.length ? all : [this.track(ref)];
  }

  /** Words on the timeline as it is now. */
  words(): SpokenWord[] {
    return spokenWords(this.doc, this.transcripts);
  }

  /** Words of a voice that was made for this video, but which no clip of it plays. */
  unheard(doc = this.doc): string {
    const clips = doc.tracks
      .filter((t) => t.role === "voice")
      .flatMap((t) => t.clips.filter(isSourced));
    const parts = [...new Set(clips.map((c) => c.assetId))].flatMap((id) => {
      const { generation } = this.library.find((a) => a.id === id) ?? {};
      if ((generation?.request as { kind?: string } | undefined)?.kind !== "voice") return [];
      const played = clips
        .filter((c) => c.assetId === id)
        .map((c) => [c.inMs, c.inMs + c.durationMs * c.speed] as const);
      const missing = (this.transcripts.get(id) ?? []).filter((word) => {
        const middle = (word.startMs + word.endMs) / 2;
        return !played.some(([from, to]) => middle >= from && middle < to);
      });
      return missing.length ? [missing.map((word) => word.text).join(" ")] : [];
    });
    return parts.map((text) => quoted(text, 200)).join(", ");
  }

  /** Like `words`, but says why there are none. */
  needWords(): SpokenWord[] {
    const words = this.words();
    if (words.length) return words;
    const waiting = this.doc.tracks.some((t) =>
      t.clips.some((c) => isSourced(c) && this.doc.assets[c.assetId]?.hasAudio),
    );
    throw new AppError(
      422,
      "no_transcript",
      waiting
        ? "The clips on the timeline have no transcript yet, so what is said is not known. Call transcribe with their file first, or cut by time instead."
        : "Nothing is said in this project: no clip on the timeline has sound.",
    );
  }

  /** Makes one edit, or adds it to the proposal. Returns how the length changed, if it did. */
  async edit(label: string, ops: Op[]): Promise<string> {
    if (!ops.length) return "Nothing changed: it was already like that.";
    const before = { durationMs: this.durationMs, unheard: this.unheard() };
    const { projects } = this.services;
    const { projectId, ownerId, groupId, actor } = this.options;
    if (this.options.propose) {
      const draft = this.tryOut(ops);
      if (draft === this.doc) return "Nothing changed: it was already like that.";
      this.doc = draft;
      this.proposed.push(...ops);
      this.proposedLabels.push(label);
      return this.lengthChange(before, label);
    }
    if (!this.edited) {
      // Refuse a bad edit before saving a version for it.
      this.tryOut(ops);
      await this.keepVersion();
    }
    const base = this.revision;
    try {
      const result = await projects.commit({
        projectId,
        ownerId,
        ops,
        label: (actor ? `${actor}: ${label}` : label).slice(0, 200),
        author: "agent",
        groupId,
        baseRevision: base,
      });
      this.doc = result.doc;
      this.revision = result.revision;
    } catch (error) {
      if (error instanceof AppError && error.code === "changed_meanwhile") {
        await this.reload();
        this.outdated = true;
        throw changedMeanwhile();
      }
      throw error;
    }
    if (this.revision === base) return "Nothing changed: it was already like that.";
    this.noticeOthers(base);
    const change = this.lengthChange(before, label);
    return this.outdated ? `${change} ${OTHERS_CHANGED}` : change;
  }

  private tryOut(ops: Op[]) {
    return orRefuse(() => applyOps(this.doc, ops));
  }

  /** Saves the project as it was before this answer, once, so that all of it can be taken back. */
  private async keepVersion() {
    if (this.edited) return;
    const { projectId, ownerId, groupId, versionName } = this.options;
    const { projects } = this.services;
    if (versionName && !(await projects.editsInGroup(projectId, ownerId, groupId)).length) {
      await projects.saveVersion(projectId, ownerId, versionName.slice(0, 200), true);
    }
    this.edited = true;
  }

  private async ownEdits() {
    const { projectId, ownerId, groupId } = this.options;
    const done = await this.services.projects.editsInGroup(projectId, ownerId, groupId);
    return done.filter((r) => r.kind === "edit");
  }

  /**
   * Takes back what this session did itself, or else the newest change from before it. A program
   * from outside takes back only its own edits. Returns how many things keep a value that somebody
   * gave them later.
   */
  async undo(): Promise<number> {
    const { projects } = this.services;
    const { projectId, ownerId, groupId, hasUndone, actor } = this.options;
    if (hasUndone) {
      throw new AppError(
        409,
        "already_undone",
        "You already undid it for this message, before you were interrupted. Do not undo again.",
      );
    }
    this.undoable ??= await projects.undoable(projectId, ownerId, actor);
    const revision = (await this.ownEdits()).at(-1)?.revision ?? this.undoable.shift();
    if (!revision) {
      const text = actor
        ? "You have no edit left to undo here. The user can undo their own changes in the editor."
        : "There is nothing to undo.";
      throw new AppError(409, "nothing_to_undo", text);
    }
    // An edit after an undo ends the chance to redo, so the version is the only way back.
    await this.keepVersion();
    const base = this.revision;
    let kept = 0;
    try {
      const undone = await projects.undo(projectId, ownerId, { revision, by: groupId, actor });
      this.revision = undone.revision;
      kept = undone.kept ?? 0;
    } catch (error) {
      // The next one on the list is an older change, which nobody asked to undo.
      this.undoable = [];
      if (!(error instanceof AppError) || error.code !== "nothing_to_undo") throw error;
      throw new AppError(
        409,
        "already_undone",
        "The user has already undone this change. Do not undo anything else. Tell them.",
      );
    }
    this.noticeOthers(base);
    await this.reload();
    return kept;
  }

  private lengthChange(before: { durationMs: number; unheard: string }, label: string) {
    const now = this.durationMs;
    const isSame = now === before.durationMs;
    this.made.push(isSame ? label : `${label}, now ${clock(now)} long`);
    const length = isSame
      ? `Length is still ${sec(now)}s.`
      : `Length was ${sec(before.durationMs)}s, now ${sec(now)}s.`;
    const unheard = this.unheard();
    const lost = unheard && unheard !== before.unheard;
    return lost ? `${length} These words of the voice are not heard now: ${unheard}.` : length;
  }

  /** A time on the timeline, refused when it is past the end. */
  at(time: Time) {
    const ms = this.unrounded(toMs(time, this.durationMs));
    if (ms > this.durationMs) {
      throw new AppError(
        422,
        "past_end",
        `${sec(ms)}s is past the end. The video is ${sec(this.durationMs)}s long.`,
      );
    }
    return ms;
  }

  /** Tools show times rounded to 10 ms. One that fits the edge of a clip means exactly that edge. */
  private unrounded(ms: number) {
    const isMeant = (edge: number) => Math.abs(edge - ms) <= 5;
    // The main track first, because a sliver left of a picture is seen as a flash.
    const tracks = [...this.doc.tracks].sort(
      (a, b) => Number(b.role === "main") - Number(a.role === "main"),
    );
    for (const track of tracks) {
      if (track.role === "captions") continue;
      for (const clip of track.clips) {
        const edge = [clip.startMs, clipEnd(clip)].find(isMeant);
        if (edge !== undefined) return edge;
      }
    }
    return isMeant(this.durationMs) ? this.durationMs : ms;
  }

  /** Clips named one by one, or every clip of a track, or "all" that can be heard or seen. */
  pick(refs: string[]) {
    const chosen = refs.flatMap((ref) => {
      if (ref === "all") return this.doc.tracks.flatMap((t) => t.clips.map((c) => c.id));
      if (ref.startsWith("track:")) {
        return this.tracksCalled(ref.slice(6)).flatMap((t) => t.clips.map((c) => c.id));
      }
      return [this.clips.find(ref)];
    });
    const all = new Map(
      this.doc.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, { clip, track }])),
    );
    return [...new Set(chosen)].map((id) => all.get(id)!);
  }
}

/** Whether any project of its owner can use it now. */
export const isUsable = (asset: Asset) =>
  asset.status === "ready" && !asset.deletedAt && asset.source !== "reference";

const OTHERS_CHANGED =
  "The user or another answer also changed the project just now. Call read_project before the next edit, because times may have moved.";

const changedMeanwhile = () =>
  new AppError(
    409,
    "changed_meanwhile",
    "The user or another answer changed the project just now, so this edit was not made. Call read_project, then plan the edits again with the new times.",
  );
