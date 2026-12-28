import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Ffmpeg, METER, readMeter } from "../media/ffmpeg.ts";
import { lengthMs, type Pcm, toWav } from "./pcm.ts";

/** Speech in a video, the same as for a cleaned voice. */
const LOUDNESS_LUFS = -16;
/** The meter needs this much sound, so a shorter line is played to it several times. */
const METER_MS = 3000;

/** What a studio does to a voice, in this order. */
const TREATMENT = [
  "aresample=48000",
  // No voice is that low: it is rumble, and it takes room from the rest.
  "highpass=f=80",
  // Brings loud and soft words nearer to each other: speech this loud comes out 2 to 4 dB lower.
  "acompressor=threshold=-17dB:ratio=3:knee=6:attack=15:release=100",
  // Takes up to 6 dB off a sharp "s", only while it sounds. Few of our voices have one.
  "adynamicequalizer=dfrequency=6500:dqfactor=0.8:tfrequency=6500:tqfactor=0.7:tftype=bell:mode=cutabove:threshold=0.02:ratio=0.3:range=3:attack=2:release=40",
].join(",");
/** Works at four times the rate, because peaks can lie between two samples. */
const LIMIT =
  "aresample=192000,alimiter=limit=0.841:level=0:attack=5:release=50:latency=1,aresample=48000";

/**
 * A spoken line as a studio would hand it in: without rumble and sharp sounds, evened out, and as loud as
 * every other line. A `speed` of 1.2 is a fifth faster, at the same pitch. Otherwise its length stays, so
 * the times of the words do too.
 */
export async function finishVoice(ffmpeg: Ffmpeg, sound: Pcm, speed: number, signal: AbortSignal) {
  const work = await mkdtemp(join(tmpdir(), "picassio-voice-"));
  try {
    const [raw, treated, done] = ["raw", "treated", "done"].map((n) => join(work, `${n}.wav`));
    await writeFile(raw!, toWav(sound));
    const filters = speed === 1 ? TREATMENT : `${TREATMENT},atempo=${speed}`;
    // In numbers that cannot clip, because the loudness comes last.
    await ffmpeg.run(["-i", raw!, "-af", filters, "-c:a", "pcm_f32le", treated!], { signal });
    const again = Math.max(0, Math.ceil((METER_MS * speed) / lengthMs(sound)) - 1);
    const listen = ["-stream_loop", String(again), "-i", treated!, "-af", METER, "-f", "null", "-"];
    const { lufs } = readMeter((await ffmpeg.run(listen, { signal })).log);
    const gain = Number.isFinite(lufs) ? LOUDNESS_LUFS - lufs : 0;
    const level = `volume=${gain.toFixed(2)}dB,${LIMIT}`;
    const plain = ["-c:a", "pcm_s16le", "-fflags", "+bitexact"];
    await ffmpeg.run(["-i", treated!, "-af", level, ...plain, done!], { signal });
    return await readFile(done!);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
