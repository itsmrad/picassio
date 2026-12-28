/** Reads the parts of a file that are needed, so a zip of many gigabytes never fills the memory. */

const END_BYTES = 22;
/** The end of a zip may be followed by a comment of up to 64 KB. */
const MAX_TAIL = END_BYTES + 65_535;
/** The real number does not fit here and is in the newer, wider fields. */
const ELSEWHERE = 0xffff_ffff;

const bytesOf = async (blob: Blob, from: number, to: number) =>
  new DataView(await blob.slice(from, to).arrayBuffer());
const wide = (view: DataView, at: number) => Number(view.getBigUint64(at, true));

/** Gives the file. Unpacking stops soon after `maxBytes`, so a longer answer is not whole. */
export type Open = (maxBytes: number) => Promise<Blob>;

/** The files in a zip, by path. Nothing is unpacked before it is asked for. */
export const openZip = (zip: Blob): Promise<Map<string, Open>> => orDamaged(listFiles(zip));

/** Wrong numbers in a zip point outside it, and wrong content cannot be unpacked. */
const orDamaged = <T>(reading: Promise<T>): Promise<T> =>
  reading.catch((error) => {
    if (error instanceof RangeError || error instanceof TypeError)
      throw new Error("The zip is damaged.");
    throw error;
  });

async function listFiles(zip: Blob) {
  const files = new Map<string, Open>();
  const { at: listAt, size } = await findList(zip);
  const list = await bytesOf(zip, listAt, listAt + size);
  for (let at = 0; at + 46 <= list.byteLength; ) {
    if (list.getUint32(at, true) !== 0x02014b50) throw new Error("The zip is damaged.");
    const method = list.getUint16(at + 10, true);
    const nameBytes = list.getUint16(at + 28, true);
    const extraBytes = list.getUint16(at + 30, true);
    const extraAt = at + 46 + nameBytes;
    const path = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameBytes));
    let packed = list.getUint32(at + 20, true);
    let start = list.getUint32(at + 42, true);
    for (let e = extraAt; e + 4 <= extraAt + extraBytes; e += 4 + list.getUint16(e + 2, true)) {
      if (list.getUint16(e, true) !== 1) continue;
      // Holds only the numbers that did not fit, in this order.
      let next = e + 4;
      if (list.getUint32(at + 24, true) === ELSEWHERE) next += 8;
      if (packed === ELSEWHERE) {
        packed = wide(list, next);
        next += 8;
      }
      if (start === ELSEWHERE) start = wide(list, next);
    }
    if (!path.endsWith("/")) {
      files.set(path, (maxBytes) => orDamaged(unpack(zip, start, packed, method, maxBytes)));
    }
    at = extraAt + extraBytes + list.getUint16(at + 32, true);
  }
  return files;
}

async function findList(zip: Blob) {
  const tailAt = Math.max(0, zip.size - MAX_TAIL);
  const tail = await bytesOf(zip, tailAt, zip.size);
  let end = tail.byteLength - END_BYTES;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is not a zip, or a part of it is missing.");
  const pointer = end - 20;
  if (pointer >= 0 && tail.getUint32(pointer, true) === 0x07064b50) {
    const at = wide(tail, pointer + 8);
    const newer = await bytesOf(zip, at, at + 56);
    return { size: wide(newer, 40), at: wide(newer, 48) };
  }
  return { size: tail.getUint32(end + 12, true), at: tail.getUint32(end + 16, true) };
}

async function unpack(
  zip: Blob,
  start: number,
  packed: number,
  method: number,
  maxBytes: number,
): Promise<Blob> {
  const header = await bytesOf(zip, start, start + 30);
  const from = start + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const content = zip.slice(from, from + packed);
  if (method === 0) return content;
  if (method !== 8) throw new Error("This zip is packed in a way we can't read. Unzip it first.");
  let bytes = 0;
  const limit = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      bytes += chunk.byteLength;
      if (bytes > maxBytes) controller.terminate();
    },
  });
  const unpacked = content.stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(unpacked.pipeThrough(limit)).blob();
}
