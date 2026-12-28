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
  if ((await video.hasHighDynamicRange()) || (await video.canBeTransparent())) return false;
  const header = (await video.getDecoderConfig())?.description;
  return (
    !!header && !isInterlaced(header) && (await hasPlainColours(video, Math.min(width, height)))
  );
}

/** The copy has the colours of ordinary HD video, whatever the original has. */
async function hasPlainColours(video: InputVideoTrack, shortSide: number) {
  const { primaries, transfer, matrix, fullRange } = await video.getColorSpace();
  if (fullRange || [primaries, transfer, matrix].some((name) => name && name !== "bt709")) {
    return false;
  }
  // Without a name, small pictures count as having the colours of old television.
  return !!matrix || shortSide >= 720;
}

/**
 * Whether pictures can come in two halves, which every browser joins in its own way. Reads the start
 * of the first H.264 "sequence parameter set", up to `frame_mbs_only_flag`. When it cannot, it says yes.
 */
function isInterlaced(description: AllowSharedBufferSource): boolean {
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  // After 8 bytes of lengths and counts, and one that says what follows.
  const set = [...bytes.subarray(9, 9 + 64)];
  // A 3 after two zeros is only there so that no start code appears by accident.
  const data = set.filter((byte, i) => !(byte === 3 && !set[i - 1] && !set[i - 2] && i > 1));
  let at = 24;
  const bit = () => ((data[at >> 3] ?? 0) >> (7 - (at++ & 7))) & 1;
  const number = () => {
    let zeros = 0;
    while (!bit()) if (++zeros > 31) return Number.NaN;
    let value = 1;
    for (let i = 0; i < zeros; i++) value = value * 2 + bit();
    return value - 1;
  };
  number(); // The number of this set.
  if (data[0] === 100) {
    // One colour value for four pixels, and 8 bits each.
    if (number() !== 1 || number() || number()) return true;
    bit();
    // Tables of its own.
    if (bit()) return true;
  }
  number(); // Digits of a frame's number.
  const order = number();
  // Order 1 has a list of its own, and nobody writes it.
  if (order === 0) number();
  else if (order !== 2) return true;
  number(); // Frames to refer to.
  bit();
  number(); // Width.
  number(); // Height.
  return !bit();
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
