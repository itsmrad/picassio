import { EncodedPacketSink, type Input, type InputVideoTrack } from "mediabunny";
import { RATE } from "./samples.ts";

/** Full HD in either direction. Larger pictures play too slowly without a copy. */
const MOST_PIXELS = 1920 * 1088;
const FASTEST = 60.5;
/** Looking at every frame of a file in pieces can take long. The copy is then the quicker way. */
const LOOK_MS = 3000;

/**
 * Whether a person's own file shows and sounds the same as the copy the server makes of it, moment
 * for moment. When in doubt it does not, because the export goes by what the copy shows.
 */
export async function playsAsIs(input: Input): Promise<boolean> {
  if (!["MP4", "QuickTime File Format"].includes((await input.getFormat()).name)) return false;
  const [videos, sounds] = await Promise.all([input.getVideoTracks(), input.getAudioTracks()]);
  // The server and the browser could choose another one.
  if (videos.length > 1 || sounds.length > 1) return false;
  const [video] = videos;
  const [sound] = sounds;
  const pictureAt = video ? await video.getFirstTimestamp() : Number.POSITIVE_INFINITY;
  const soundAt = sound ? await sound.getFirstTimestamp() : Number.POSITIVE_INFINITY;
  // A copy begins with the first picture or sound. AAC has a little silence before that.
  if (Math.min(pictureAt, soundAt) > 0.001 || pictureAt < -0.001 || soundAt < -0.1) return false;
  if (sound) {
    if ((await sound.getCodecParameterString()) !== "mp4a.40.2") return false;
    if ((await sound.getSampleRate()) !== RATE || (await sound.getNumberOfChannels()) > 2) {
      return false;
    }
  }
  return !video || ((await hasPlainPictures(video)) && (await isSteady(video)));
}

async function hasPlainPictures(video: InputVideoTrack) {
  // H.264 with 8 bits: the only kind that every browser decodes to the same pictures.
  if (!/^avc[13]\.(42|4d|64)/i.test((await video.getCodecParameterString()) ?? "")) return false;
  const [width, height] = [await video.getCodedWidth(), await video.getCodedHeight()];
  if (width * height > MOST_PIXELS || (await video.getRotation()) !== 0) return false;
  if (width !== (await video.getDisplayWidth()) || height !== (await video.getDisplayHeight())) {
    return false;
  }
  return !(await video.hasHighDynamicRange()) && !(await video.canBeTransparent());
}

/** Phones and screen recorders vary their frame rate. The copy and the export do not. */
async function isSteady(video: InputVideoTrack) {
  const until = performance.now() + LOOK_MS;
  const times: number[] = [];
  const packets = new EncodedPacketSink(video).packets(undefined, undefined, {
    metadataOnly: true,
  });
  for await (const { timestamp } of packets) {
    times.push(timestamp);
    if (performance.now() > until) return false;
  }
  times.sort((a, b) => a - b);
  const [first = 0] = times;
  const step = (times.at(-1)! - first) / (times.length - 1);
  if (!(step <= 1 && step >= 1 / FASTEST)) return false;
  return times.every((time, i) => Math.abs(time - first - i * step) <= 0.001);
}
