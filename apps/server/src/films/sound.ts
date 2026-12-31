import { type Clip, clipEnd, isSourced, type ProjectDoc } from "@picassio/core";
import { clipGain } from "@picassio/render";
import { span } from "../agent/time.ts";
import { type Fault, middle, type Repair, runs, type Shot } from "./faults.ts";

/** What code can say about the sound of a finished film, from measurements of its files. */

/** `RATE` and the window give exactly one measurement in each `STEP_MS`. */
export const STEP_MS = 50;
const RATE = 20_480;
/** Prints how loud, how noisy, and how high a sound is, moment by moment, and its sides and peaks at the end. */
export const MEASURE = [
  "aformat=sample_fmts=s16",
  "astats=measure_perchannel=RMS_level:measure_overall=Peak_level+Flat_factor+Peak_count+Number_of_samples",
  `aformat=channel_layouts=mono:sample_rates=${RATE}`,
  "aspectralstats=win_size=2048:overlap=0.5:measure=crest+centroid",
  "astats=metadata=1:reset=1:length=0.05:measure_perchannel=RMS_level:measure_overall=none",
  "ametadata=print:file=-",
].join(",");

interface Moment {
  db: number;
  /** How far tones stand out. Noise has none. */
  crest: number;
  /** The middle of its frequencies, in octaves. */
  height: number;
}
export interface Recording {
  moments: Moment[];
  isClipped: boolean;
  isOneSided: boolean;
}

const NOTHING: Moment = { db: -120, crest: 1000, height: 0 };
/** This share of its samples at the very top, many in a row, is heard as crackling. */
const CLIPPED = { share: 0.002, flat: 10, peakDb: -6 };
const ONE_SIDE_DB = 20;

/** Reads what FFmpeg prints for `MEASURE`. */
export function recordingIn(printed: string, log: string): Recording {
  const moments = printed
    .split(/^frame:.*$/m)
    .slice(1)
    .map((part): Moment => {
      const number = (name: string) => Number(part.match(new RegExp(`${name}=(\\S+)`))?.[1]);
      const db = number("RMS_level");
      return Number.isFinite(db)
        ? { db, crest: number("crest"), height: Math.log2(Math.max(1, number("centroid"))) }
        : NOTHING;
    });
  const whole = log.split("\n").filter((line) => line.includes("Parsed_astats_1 "));
  const all = (name: string) =>
    whole
      .filter((line) => line.includes(`${name}: `))
      .map((line) => Number(line.split(": ").at(-1)!.replace("-inf", "-120")));
  const [left = 0, right = left] = all("RMS level dB");
  const [peakDb = -120] = all("Peak level dB");
  const [flat = 0] = all("Flat factor");
  const [peaks = 0] = all("Peak count");
  const [samples = 1] = all("Number of samples");
  return {
    moments,
    isClipped: peakDb > CLIPPED.peakDb && flat > CLIPPED.flat && peaks / samples > CLIPPED.share,
    isOneSided: Math.abs(left - right) > ONE_SIDE_DB,
  };
}

/** A clip that is heard, moment by moment from its start. `raw` is the file, `db` what the film plays of it. */
interface Played {
  clip: Extract<Clip, { type: "audio" | "video" }>;
  role: "voice" | "music" | "effect";
  /** Its first moment, counted from the start of the film. */
  first: number;
  moments: (Moment & { raw: number })[];
  recording: Recording;
  /** The same file goes on where this clip ends, or came before it. */
  goesOn: boolean;
  cameBefore: boolean;
  /** The file has no more sound than this. */
  isWhole: boolean;
}

function playedIn(doc: ProjectDoc, shots: Shot[], files: Map<string, Recording>): Played[] {
  const voices = new Set(shots.flatMap(({ made }) => made.voice ?? []));
  return doc.tracks.flatMap((track) =>
    track.muted
      ? []
      : track.clips.flatMap((clip): Played[] => {
          const recording = isSourced(clip) && files.get(clip.assetId);
          if (!isSourced(clip) || clip.muted || !recording) return [];
          const same = track.clips.filter((c) => isSourced(c) && c.assetId === clip.assetId);
          const sourceEnd = clip.inMs + clip.durationMs * clip.speed;
          return [
            {
              ...{ clip, recording, first: Math.round(clip.startMs / STEP_MS) },
              role: voices.has(clip.assetId)
                ? "voice"
                : track.role === "music"
                  ? "music"
                  : "effect",
              moments: Array.from({ length: Math.round(clip.durationMs / STEP_MS) }, (_, i) => {
                const at = Math.floor((clip.inMs + (i + 0.5) * STEP_MS * clip.speed) / STEP_MS);
                const { db: raw, ...rest } = recording.moments[at] ?? NOTHING;
                const gain = clipGain(doc, clip, clip.startMs + (i + 0.5) * STEP_MS);
                return { ...rest, raw, db: raw + 20 * Math.log10(gain + 1e-6) };
              }),
              goesOn: same.some((c) => c !== clip && Math.abs(c.startMs - clipEnd(clip)) < STEP_MS),
              cameBefore: same.some(
                (c) => c !== clip && Math.abs(clipEnd(c) - clip.startMs) < STEP_MS,
              ),
              isWhole: recording.moments.length * STEP_MS - sourceEnd < 2 * STEP_MS,
            },
          ];
        }),
  );
}

const mean = (all: number[]) =>
  10 * Math.log10(all.reduce((sum, db) => sum + 10 ** (db / 10), 1e-12) / Math.max(1, all.length));
const most = (all: number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length * 0.9)]!;
/** The range in which most values lie. */
const spread = (all: number[]) => {
  const sorted = all.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length * 0.9)]! - sorted[Math.floor(sorted.length * 0.1)]!;
};

const SILENT_DB = -55;
const HOLE_MS = 1500;
/** Voice over all else: what is asked for, and what is still let through. */
const [WANTED_DB, LEAST_DB] = [12, 7];
/** A line this much quieter than the others is a mistake. */
const QUIETER_DB = 8;
/** Where somebody really speaks, not the quiet around it. */
const SPEAKS_DB = -45;

/**
 * Rain, wind, and hiss have no tones and stay where they are for longer than a second. Measured: nine
 * tenths of rain, night, and traffic have a crest under 22. In music and voices, tones come between.
 */
const NOISE = { steps: 24, crest: 26, octaves: 0.45 };
/** Between its words, a voice is silent. Measured: at least 31 dB under its mean, or with tones that end. */
const HISS = { db: 28, crest: 12 };
/** Noise this far under the rest is not noticed, and is made a little quieter than that. */
const [NOISE_DB, NOISE_WANTED_DB] = [20, 24];
/**
 * A hum has no beats, notes, or pauses: within four seconds, its loudness and height hardly change.
 * Measured: 1.8 to 2.6 dB for what people call a hum, and at least 4.9 dB for all other music.
 */
const HUM = { steps: 80, db: 3.5, octaves: 0.6 };
/** This share of the film has to sound of something. */
const ENOUGH = 0.2;
/** Further under the voice than this, nobody notices a hum. */
const HUM_DB = 30;
/** Effects may be this much louder than music at most, and no louder than a voice. */
const OVER_MUSIC_DB = 6;
/** Loudness is heard over 0.4 seconds, so a tap that is over sooner counts for less. */
const HIT_STEPS = 8;
const [FADE_MS, SHORT_FADE_MS] = [800, 300];

/** The parts of a sound in which `is` holds for each window of `steps`. */
function windows(
  moments: Played["moments"],
  steps: number,
  is: (some: Played["moments"]) => boolean,
) {
  const inside = moments.map(() => false);
  for (let i = 0; i + steps <= moments.length; i += 4)
    if (is(moments.slice(i, i + steps))) inside.fill(true, i, i + steps);
  return inside;
}
const isSteady = (some: Played["moments"], octaves: number) =>
  spread(some.map(({ height }) => height)) < octaves;
const noiseIn = ({ moments }: Played) =>
  windows(
    moments,
    NOISE.steps,
    (some) => most(some.map(({ crest }) => crest)) < NOISE.crest && isSteady(some, NOISE.octaves),
  );
function hasHiss({ moments }: Played) {
  const quiet = moments.toSorted((a, b) => a.raw - b.raw).slice(0, Math.ceil(moments.length / 10));
  return (
    quiet.length > 0 &&
    quiet.at(-1)!.raw > mean(moments.map(({ raw }) => raw)) - HISS.db &&
    middle(quiet.map(({ crest }) => crest)) < HISS.crest
  );
}
/** Most of it, because a hum can swell and a good piece can hold a note. */
function isHum({ moments }: Played) {
  const all = [];
  for (let i = 0; i + HUM.steps <= moments.length; i += 10) {
    const some = moments.slice(i, i + HUM.steps);
    all.push(spread(some.map(({ raw }) => raw)) < HUM.db && isSteady(some, HUM.octaves));
  }
  return all.length > 0 && all.filter(Boolean).length > all.length / 2;
}

/** The sound of a film as it lies on the timeline, from the measurements of its files. */
export function soundFaults(
  doc: ProjectDoc,
  shots: Shot[],
  files: Map<string, Recording>,
  durationMs: number,
): Fault[] {
  // Captions count as speech in the mix. In a film without any, music would be down all the time.
  const isDown =
    doc.audio.ducking.enabled &&
    doc.tracks.some(({ role, clips }) => role === "captions" && clips.length) &&
    playedIn(doc, shots, files).some(({ role }) => role === "music") &&
    playedIn(doc, shots, files).every(
      ({ role, clip }) => role !== "voice" && clip.type === "audio",
    );
  const mixed = isDown
    ? { ...doc, audio: { ...doc.audio, ducking: { ...doc.audio.ducking, enabled: false } } }
    : doc;
  const own = new Set(
    doc.tracks.flatMap(({ clips }) => clips.filter((c) => c.type === "video").map(({ id }) => id)),
  );
  const faults = faultsIn(mixed, shots, files, durationMs).map((fault) =>
    // The sound of a video is the user's own, so code leaves it alone.
    fault.repair?.clipIds.some((id) => own.has(id)) ? { ...fault, repair: undefined } : fault,
  );
  if (isDown)
    faults.unshift({
      ...{ atMs: 0, isSure: true },
      what: "The music is turned down as if somebody spoke, and nobody does.",
      fix: "Turn that off with sound.",
      repair: { clipIds: [], steadyMusic: true },
    });
  return faults;
}

function faultsIn(
  doc: ProjectDoc,
  shots: Shot[],
  files: Map<string, Recording>,
  durationMs: number,
): Fault[] {
  const played = playedIn(doc, shots, files);
  const steps = Math.floor(durationMs / STEP_MS);
  const sum = (some: Played[]) => {
    const power = new Float64Array(steps);
    for (const { first, moments } of some)
      for (const [i, { db }] of moments.entries())
        if (first + i < steps) power[first + i]! += 10 ** (db / 10);
    return Array.from(power, (p) => 10 * Math.log10(p + 1e-12));
  };
  const all = sum(played);
  const faults: Fault[] = [];
  const add = (atMs: number, what: string, fix: string, more: Partial<Fault> = {}) =>
    faults.push({ atMs, what, fix, isSure: true, ...more });
  if (all.every((db) => db < SILENT_DB)) {
    const fix = "Unless the user wants it silent, add music and effects as the guide says.";
    add(0, "The film has no sound at all.", fix, { isSure: false });
    return faults;
  }
  for (const [from, to] of runs(all.map((db) => db < SILENT_DB)))
    if ((to - from) * STEP_MS >= HOLE_MS)
      add(
        from * STEP_MS,
        `Nothing is heard from ${span(from * STEP_MS, to * STEP_MS)}s.`,
        "Put music or an effect there, unless the quiet is meant.",
        { isSure: false },
      );

  const others = played.filter(({ role }) => role !== "voice");
  const voice = sum(played.filter(({ role }) => role === "voice"));
  const spoken = shots
    .filter(({ made }) => made.voice)
    .map((shot) => {
      const [from, to] = [Math.round(shot.startMs / STEP_MS), Math.round(shot.endMs / STEP_MS)];
      const at = voice.map((_, i) => i).filter((i) => i >= from && i < to && voice[i]! > SPEAKS_DB);
      return {
        ...{ shot, from, to, isHeard: at.length > 0 },
        voice: mean(at.map((i) => voice[i]!)),
        at,
      };
    });
  const heard = spoken.filter(({ isHeard }) => isHeard);
  const usual = middle(heard.map((s) => s.voice));

  // Files that are bad in themselves, each told once.
  const bad = new Set<Played>();
  const once = (is: (p: Played) => boolean) => {
    const found = new Map<string, Played[]>();
    for (const p of played)
      if (!bad.has(p) && is(p))
        found.set(p.clip.assetId, [...(found.get(p.clip.assetId) ?? []), p]);
    return [...found.values()].map((some) => {
      const [{ clip, role }] = some as [Played];
      return { some, name: JSON.stringify(clip.name ?? role), role, atMs: clip.startMs };
    });
  };
  const without = (some: Played[], role: Played["role"]) =>
    role === "voice"
      ? {}
      : { repair: { clipIds: some.map(({ clip }) => clip.id), remove: true } as Repair };
  const instead = {
    voice: "Make that voice again.",
    music: "Take it out and add other music with library_sound.",
    effect: "Take it out, or use another effect.",
  };
  for (const { some, name, role, atMs } of once(({ recording }) => recording.isClipped)) {
    add(
      atMs,
      `${name} crackles, because it was recorded too loud.`,
      instead[role],
      without(some, role),
    );
    for (const p of some) if (role !== "voice") bad.add(p);
  }
  for (const { some, name, role, atMs } of once(({ recording }) => recording.isOneSided)) {
    add(atMs, `${name} is heard on one side only.`, instead[role], without(some, role));
    for (const p of some) if (role !== "voice") bad.add(p);
  }
  for (const { name, atMs } of once((p) => p.role === "voice" && hasHiss(p)))
    add(atMs, `Hiss is heard between the words of ${name}.`, instead.voice);
  const noise = new Map(played.map((p) => [p, noiseIn(p)]));
  // A piece of music may have a second of cymbals.
  const isNoise = (p: Played) => {
    const loud = noise.get(p)!;
    return p.role === "music" ? loud.filter(Boolean).length > loud.length / 2 : loud.includes(true);
  };
  const hums = (p: Played) => p.role !== "voice" && !isNoise(p) && isHum(p);
  const isQuiet = (p: Played, by: number) =>
    heard.length > 0 && mean(p.moments.map(({ db }) => db)) < usual - by;
  for (const { some, name, role, atMs } of once((p) => hums(p) && !isQuiet(p, HUM_DB))) {
    const what = `${name} is one long hum, without a beat or a melody.`;
    add(atMs, what, instead[role], without(some, role));
    for (const p of some) bad.add(p);
  }
  // How loud the film is without all that. A few short effects are not enough to go by.
  const clean = sum(others.filter((p) => !bad.has(p) && !isNoise(p))).filter(
    (db) => db > SILENT_DB,
  );
  const isEnough = clean.length > steps * ENOUGH;
  const level = heard.length ? usual : isEnough ? mean(clean) : undefined;
  for (const { some, name, role, atMs } of once(isNoise)) {
    const loud = Math.max(
      ...some.map((p) => middle(p.moments.filter((_, i) => noise.get(p)![i]).map(({ db }) => db))),
    );
    if (level !== undefined && loud < level - NOISE_DB) continue;
    const changeDb = level === undefined ? 0 : Math.floor(level - NOISE_WANTED_DB - loud);
    const what = `${name} is heard as noise${level === undefined ? ", and there is nothing else to hear" : ""}.`;
    if (role === "voice") add(atMs, what, instead.voice);
    else if (level === undefined) add(atMs, what, instead[role], without(some, role));
    else
      add(atMs, what, `Make it ${-changeDb} dB quieter with change_clips, or take it out.`, {
        repair: { clipIds: some.map(({ clip }) => clip.id), changeDb },
      });
    for (const p of some) if (role !== "voice") bad.add(p);
  }

  for (const { shot, isHeard } of spoken)
    if (!isHeard && shot.isWhole && played.some(({ clip }) => clip.assetId === shot.made.voice))
      add(shot.startMs, `The voice of shot ${shot.id} is silent.`, instead.voice, {
        shot: shot.id,
      });
  if (heard.length)
    for (const { id, line, made, startMs } of shots)
      if (line && !made.voice)
        add(
          startMs,
          `Nobody speaks the line of shot ${id}, and the others are spoken.`,
          "Make its voice, give it to film_write, and film that shot again.",
          { shot: id },
        );

  const loudest = ({ moments }: Played) =>
    Math.max(
      ...moments.map((_, i) =>
        mean(Array.from({ length: HIT_STEPS }, (_, k) => moments[i + k]?.db ?? NOTHING.db)),
      ),
    );
  const music = sum(played.filter((p) => p.role === "music" && !bad.has(p))).filter(
    (db) => db > SILENT_DB,
  );
  const limit = heard.length ? usual : music.length ? mean(music) + OVER_MUSIC_DB : undefined;
  for (const p of others) {
    if (p.role !== "effect" || p.clip.type === "video" || bad.has(p) || limit === undefined)
      continue;
    const over = loudest(p) - limit;
    if (over <= 0.5) continue;
    const changeDb = -Math.ceil(over + 4);
    add(
      p.clip.startMs,
      `The effect ${JSON.stringify(p.clip.name ?? "")} is louder than the ${heard.length ? "voice" : "music"}.`,
      `Make it ${-changeDb} dB quieter with change_clips.`,
      { repair: { clipIds: [p.clip.id], changeDb } },
    );
    bad.add(p);
  }

  // What is told above is not told a second time.
  const rest = sum(others.filter((p) => !bad.has(p)));
  for (const { shot, from, to, voice, at } of heard) {
    const { id, startMs } = shot;
    const under = mean(at.map((i) => rest[i]!));
    const low = Math.round(usual - voice);
    if (voice < usual - QUIETER_DB) {
      const own = played.filter(({ clip }) => clip.assetId === shot.made.voice);
      add(
        startMs,
        `The voice in shot ${id} is ${low} dB quieter than in the others.`,
        `Raise the volume of that voice clip by ${low} dB with change_clips.`,
        { repair: { clipIds: own.map(({ clip }) => clip.id), changeDb: low } },
      );
    } else if (under > SILENT_DB && voice - under < LEAST_DB) {
      const there = others.filter(
        (p) =>
          !bad.has(p) &&
          p.first < to &&
          p.first + p.moments.length > from &&
          mean(p.moments.slice(Math.max(0, from - p.first), to - p.first).map(({ db }) => db)) >
            voice - WANTED_DB - 6,
      );
      const changeDb = -Math.ceil(WANTED_DB - (voice - under));
      add(
        startMs,
        `Music or effects are ${voice > under ? `only ${Math.round(voice - under)} dB under` : "louder than"} the voice in shot ${id}, so its words are hard to hear.`,
        `Make them ${-changeDb} dB quieter with sound or change_clips.`,
        there.length ? { repair: { clipIds: there.map(({ clip }) => clip.id), changeDb } } : {},
      );
    }
  }

  // Sound that breaks off, or rain that is suddenly there.
  const floor = (level ?? mean(all)) - 25;
  const gone = new Set(faults.flatMap(({ repair }) => (repair?.remove ? repair.clipIds : [])));
  for (const p of others) {
    const { clip, moments } = p;
    if (gone.has(clip.id)) continue;
    const isLong = moments.length * STEP_MS > 1000;
    const nearEnd = mean(moments.slice(-6, -2).map(({ db }) => db));
    const nearStart = mean(moments.slice(1, 5).map(({ db }) => db));
    const fadeMs = Math.min(FADE_MS, Math.floor(clip.durationMs / 3));
    const breaksOff =
      isLong &&
      !p.goesOn &&
      (!p.isWhole || isNoise(p)) &&
      clip.fadeOutMs < SHORT_FADE_MS &&
      nearEnd > floor;
    const jumpsIn =
      isLong && isNoise(p) && !p.cameBefore && clip.fadeInMs < SHORT_FADE_MS && nearStart > floor;
    if (!breaksOff && !jumpsIn) continue;
    add(
      breaksOff ? clipEnd(clip) : clip.startMs,
      `${JSON.stringify(clip.name ?? p.role)} ${breaksOff ? "breaks off" : "is suddenly there"}, without a fade.`,
      `Give it a fade of ${fadeMs / 1000}s with change_clips.`,
      {
        repair: {
          clipIds: [clip.id],
          ...(breaksOff ? { fadeOutMs: fadeMs } : {}),
          ...(jumpsIn ? { fadeInMs: fadeMs } : {}),
        },
      },
    );
  }
  return faults.sort((a, b) => a.atMs - b.atMs);
}
